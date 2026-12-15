//! One-off conversion for a stopped, private copy of a v1 workspace.
//! This program never chooses the user's app directory or contacts a server.
use anyhow::{Context, Result, bail, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use tokamaq_db::{DataSpace, Database, Document, Storage, Table, Transaction, json_object};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Binding {
    workspace: String,
    member: String,
    device: String,
    grants: Vec<PathBuf>,
}

impl Binding {
    fn check(&self, user: &Value, device: &Value) -> Result<()> {
        ensure!(
            user == &self.member && device == &self.device,
            "checkout identity is absent or belongs to a different member/device; explicitly detach or reauthorize it first"
        );
        Ok(())
    }

    fn path(&self, value: &Value) -> Result<()> {
        let path = Path::new(value.as_str().context("missing checkout path")?);
        ensure!(path.is_absolute(), "expected an absolute checkout path");
        let actual = path
            .canonicalize()
            .context("missing checkout; reattach before migration")?;
        ensure!(
            actual.is_dir() && self.grants.iter().any(|grant| actual.starts_with(grant)),
            "checkout outside the approved folders"
        );
        Ok(())
    }

    fn store(&self, stage: &Path, plugin: &str) -> PathBuf {
        let key = format!("{}\0{}\0{}", self.workspace, self.member, plugin);
        stage
            .join("runner-db")
            .join(format!("{:x}", Sha256::digest(key)))
            .join("store")
    }
}

fn table(plugin: &str, name: &str) -> Result<Table> {
    Ok(DataSpace::plugin(plugin)?.table(&Table::new(name)?)?)
}

async fn records(tx: &mut Transaction, plugin: &str, name: &str) -> Result<Vec<Document>> {
    Ok(tx.query(&table(plugin, name)?).collect().await?)
}

fn key<'a>(value: &'a Value, owner: &str, table: &str) -> Result<&'a str> {
    let raw = value.as_str().context("missing record link")?;
    let logical = raw.strip_prefix(&format!("{owner}/")).unwrap_or(raw);
    let Some((kind, key)) = logical.split_once(':') else {
        bail!("invalid record link")
    };
    ensure!(
        kind == table && !key.is_empty(),
        "unexpected record link target"
    );
    Ok(key)
}

fn thread<'a>(value: &'a Value, threads: &BTreeSet<String>) -> Result<&'a str> {
    let id = key(value, "chat", "threads")?;
    ensure!(threads.contains(id), "orphaned thread link");
    Ok(id)
}

async fn put_local(tx: &mut Transaction, doc: &Document) -> Result<()> {
    if let Some(old) = tx.get(&doc.id).await? {
        ensure!(
            old.fields == doc.fields,
            "existing binding differs from the source; resolve before activation"
        );
    } else {
        tx.insert_keyed(&doc.id, doc.fields.clone()).await?;
    }
    Ok(())
}

async fn validate_owners(tx: &mut Transaction) -> Result<()> {
    // Login material stays in the server store. Read only to check links,
    // and never put user data, account IDs or credentials in the report.
    for (plugin, name, field, owner, target) in [
        (
            "agent-proxy",
            "accounts",
            "subscription",
            "agent-proxy",
            "subscriptions",
        ),
        (
            "agent-proxy",
            "logins",
            "account",
            "agent-proxy",
            "accounts",
        ),
        (
            "ai-profiles",
            "threadProfiles",
            "profile",
            "ai-profiles",
            "profiles",
        ),
        (
            "ai-profiles",
            "lastProfiles",
            "profile",
            "ai-profiles",
            "profiles",
        ),
        ("ai-profiles", "profiles", "set", "agent-proxy", "sets"),
    ] {
        let space = DataSpace::plugin(owner)?;
        for doc in records(tx, plugin, name).await? {
            let row = doc.into_json();
            if field == "set" && row.get(field).is_none() {
                continue; // Older profiles create their set lazily.
            }
            let id = space.id(row[field].as_str().context("missing owner link")?)?;
            ensure!(
                id.table() == &table(owner, target)?,
                "incorrect ownership target"
            );
            let linked = tx
                .get(&id)
                .await?
                .context("missing ownership target")?
                .into_json();
            ensure!(
                row["owner"].is_string() && row["owner"] == linked["owner"],
                "account or profile owner mismatch"
            );
        }
    }
    Ok(())
}

async fn move_checkout(
    tx: &mut Transaction,
    chat: &mut Transaction,
    policy: &Binding,
    mut doc: Document,
) -> Result<()> {
    let row = doc.clone().into_json();
    let Some(path) = row["folder"].get("path") else {
        ensure!(
            row.get("folderOrigin").is_none() && row["folder"]["kind"] != "chosen",
            "root without a verified path"
        );
        return Ok(());
    };
    policy.check(&row["createdBy"], &row["folderDevice"])?;
    policy.path(path)?;
    let kind = row["folder"]["kind"]
        .as_str()
        .context("missing checkout kind")?;
    ensure!(matches!(kind, "chosen" | "own"), "unexpected checkout kind");
    let space = DataSpace::plugin("chat")?;
    let mut local = json!({
        "userId": policy.member, "deviceId": policy.device,
        "threadId": space.present_id(&doc.id)?, "kind":kind,
        "path":path, "updatedAt":row["updatedAt"],
    });
    let marker = if let Some(origin) = row.get("folderOrigin") {
        policy.path(origin)?;
        local["origin"] = origin.clone();
        Some("worktree")
    } else {
        (kind == "chosen").then_some("chosen")
    };
    let id = space.id(&format!("checkouts:{}", doc.id.key()))?;
    put_local(
        chat,
        &Document {
            id,
            creation_time: doc.creation_time,
            fields: json_object(&local)?,
        },
    )
    .await?;
    doc.fields.remove("folderOrigin");
    doc.fields.insert(
        "folder",
        tokamaq_db::Value::Object(json_object(&json!({"kind":"own"}))?),
    );
    if let Some(marker) = marker {
        doc.fields
            .insert("localFolder", tokamaq_db::Value::String(marker.to_owned()));
    }
    tx.replace(&doc.id, doc.fields).await?;
    Ok(())
}

async fn rewrite(
    tx: &mut Transaction,
    chat: &mut Transaction,
    code: &mut Transaction,
    policy: &Binding,
) -> Result<BTreeMap<String, usize>> {
    let mut counts = BTreeMap::new();
    let rows = records(tx, "chat", "threads").await?;
    let threads: BTreeSet<String> = rows.iter().map(|d| d.id.key().to_owned()).collect();
    counts.insert("chat.threads".into(), threads.len());
    for doc in rows {
        if let Some(parent) = doc.clone().into_json().get("parentThreadId") {
            thread(parent, &threads)?;
        }
        move_checkout(tx, chat, policy, doc).await?;
    }
    let mut messages = BTreeMap::new();
    for mut doc in records(tx, "chat", "messages").await? {
        let row = doc.clone().into_json();
        ensure!(
            !matches!(row["status"].as_str(), Some("queued" | "streaming")),
            "drain queued or streaming messages first"
        );
        messages.insert(
            doc.id.key().to_owned(),
            thread(&row["threadId"], &threads)?.to_owned(),
        );
        if doc.fields.remove("replyToken").is_some() {
            tx.replace(&doc.id, doc.fields).await?;
        }
    }
    counts.insert("chat.messages".into(), messages.len());
    let mut turns = BTreeMap::new();
    for mut doc in records(tx, "ai", "turns").await? {
        let row = doc.clone().into_json();
        ensure!(
            matches!(
                row["state"].as_str(),
                Some("done" | "failed" | "interrupted" | "stopped")
            ),
            "finish or interrupt all turns first"
        );
        let expected = thread(&row["threadId"], &threads)?;
        turns.insert(doc.id.key().to_owned(), expected.to_owned());
        for field in ["messageId", "replyId"] {
            if field == "replyId" && row.get(field).is_none() {
                continue;
            }
            let message = key(&row[field], "chat", "messages")?;
            ensure!(
                messages.get(message).map(String::as_str) == Some(expected),
                "turn has a missing or cross-thread message"
            );
        }
        for field in [
            "sessionId",
            "sessionHome",
            "replyToken",
            "mcpTicketHash",
            "questionToken",
        ] {
            doc.fields.remove(field);
        }
        tx.replace(&doc.id, doc.fields).await?;
    }
    for doc in records(tx, "ai", "steps").await? {
        let row = doc.into_json();
        ensure!(
            turns.contains_key(key(&row["turnId"], "ai", "turns")?),
            "orphaned step"
        );
    }
    for mut doc in records(tx, "ai", "tasks").await? {
        let row = doc.clone().into_json();
        ensure!(
            matches!(row["state"].as_str(), Some("done" | "failed" | "stopped")),
            "drain delegated tasks first"
        );
        for (turn_id, thread_id) in [
            ("parentTurnId", "parentThreadId"),
            ("childTurnId", "childThreadId"),
        ] {
            if turn_id == "childTurnId" && row.get(turn_id).is_none() {
                if let Some(child) = row.get(thread_id) {
                    thread(child, &threads)?;
                }
                continue;
            }
            let turn = key(&row[turn_id], "ai", "turns")?;
            ensure!(
                turns.get(turn).map(String::as_str) == Some(thread(&row[thread_id], &threads)?),
                "task turn does not belong to this thread"
            );
        }
        doc.fields.remove("folder");
        tx.replace(&doc.id, doc.fields).await?;
    }
    for name in ["projects", "threadRepos", "worktrees"] {
        let rows = records(tx, "code", name).await?;
        counts.insert(format!("moved.code.{name}"), rows.len());
        for doc in rows {
            let row = doc.clone().into_json();
            policy.check(&row["userId"], &row["deviceId"])?;
            if name == "projects" {
                for repo in row["repos"].as_array().context("bad project repos")? {
                    policy.path(repo)?;
                }
            } else {
                thread(&row["threadId"], &threads)?;
                policy.path(&row["path"])?;
            }
            if name == "worktrees" {
                ensure!(
                    row["state"] == "ready"
                        && row["pendingCleanup"] != true
                        && row["recovery"].is_null(),
                    "finish worktree recovery or cleanup first"
                );
                for field in [
                    "repoRoot",
                    "gitCommonDir",
                    "gitDir",
                    "dataRoot",
                    "reservedPath",
                ] {
                    policy.path(&row[field])?;
                }
            }
            put_local(code, &doc).await?;
            tx.delete(&doc.id).await?;
        }
    }
    for (plugin, name) in [
        ("mcp", "sessions"),
        ("mcp", "oauthReturns"),
        ("agent-proxy", "signIns"),
        ("agent-proxy", "turnKeys"),
    ] {
        // Never reuse per-turn grants, callbacks or in-flight sign-in material.
        let rows = records(tx, plugin, name).await?;
        counts.insert(format!("retired.{plugin}.{name}"), rows.len());
        for doc in rows {
            tx.delete(&doc.id).await?;
        }
    }
    for (plugin, name) in [
        ("ai", "turns"),
        ("ai", "tasks"),
        ("ai", "steps"),
        ("ai", "output"),
        ("ai", "progress"),
        ("agent-proxy", "subscriptions"),
        ("agent-proxy", "accounts"),
        ("agent-proxy", "logins"),
        ("agent-proxy", "sets"),
        ("ai", "choices"),
        ("ai", "deviceModels"),
        ("basic-auth", "accounts"),
        ("ai-profiles", "profiles"),
        ("ai-profiles", "lastProfiles"),
        ("ai-profiles", "threadProfiles"),
        ("mcp", "rules"),
        ("mcp", "threadOverrides"),
        ("mcp", "calls"),
        ("tokamaq.host", "grants"),
        ("tokamaq.host", "storage_files"),
    ] {
        counts.insert(
            format!("{plugin}.{name}"),
            tx.count_table(&table(plugin, name)?).await?,
        );
    }
    validate_owners(tx).await?;
    for mapping in records(tx, "ai-profiles", "threadProfiles").await? {
        let row = mapping.into_json();
        thread(&row["thread"], &threads)?;
    }
    let mut local_keys = BTreeSet::new();
    for doc in records(chat, "chat", "checkouts").await? {
        let row = doc.into_json();
        let id = key(&row["threadId"], "chat", "threads")?;
        ensure!(
            local_keys.insert((
                row["userId"].as_str().context("missing user")?.to_owned(),
                row["deviceId"]
                    .as_str()
                    .context("missing device")?
                    .to_owned(),
                id.to_owned()
            )),
            "conflicting local checkouts"
        );
    }
    for name in ["projects", "threadRepos", "worktrees"] {
        counts.insert(
            format!("local.code.{name}"),
            code.count_table(&table("code", name)?).await?,
        );
    }
    counts.insert(
        "local.chat.checkouts".into(),
        chat.count_table(&table("chat", "checkouts")?).await?,
    );
    Ok(counts)
}

async fn open(path: PathBuf) -> Result<Database> {
    std::fs::create_dir_all(&path)?;
    Ok(Database::open(Storage::Disk(path)).await?)
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<()> {
    let stage = std::env::current_dir()?;
    let verify = match std::env::args().nth(1).as_deref() {
        Some("verify") => true,
        Some("convert") => false,
        _ => bail!("expected convert or verify"),
    };
    ensure!(
        stage.join(".converting").is_file() && stage.join("store").is_dir(),
        "expected a private staged copy"
    );
    let mut binding: Binding = serde_json::from_reader(std::io::stdin().lock())?;
    for value in [&binding.workspace, &binding.member, &binding.device] {
        ensure!(
            !value.is_empty() && !value.contains('\0'),
            "missing workspace, member or device"
        );
    }
    for grant in &mut binding.grants {
        ensure!(grant.is_absolute() && grant.is_dir(), "bad folder grant");
        *grant = grant.canonicalize()?;
        ensure!(
            grant.parent().is_some(),
            "a filesystem root is not a folder grant"
        );
    }
    let mut db = open(stage.join("store")).await?;
    let mut chat = open(binding.store(&stage, "chat")).await?;
    let mut code = open(binding.store(&stage, "code")).await?;
    let mut server_tx = db.begin().await?;
    let mut chat_tx = chat.begin().await?;
    let mut code_tx = code.begin().await?;
    let result = rewrite(&mut server_tx, &mut chat_tx, &mut code_tx, &binding).await;
    // Stores are separate. A failed stage is never exposed. Keyed inserts make
    // re-running an interrupted local move safe without blindly overwriting.
    if verify || result.is_err() {
        chat_tx.rollback().await?;
        code_tx.rollback().await?;
        server_tx.rollback().await?;
    } else {
        chat_tx.commit().await?;
        code_tx.commit().await?;
        server_tx.commit().await?;
    }
    db.close().await?;
    chat.close().await?;
    code.close().await?;
    println!("{}", serde_json::to_string(&result?)?);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn seed(tx: &mut Transaction, plugin: &str, id: &str, row: Value) -> Result<()> {
        tx.insert_keyed(&DataSpace::plugin(plugin)?.id(id)?, json_object(&row)?)
            .await?;
        Ok(())
    }

    #[tokio::test]
    async fn copied_history_keeps_ids_and_checkout_moves_only_after_authorization() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let root = temp.path().canonicalize()?;
        let mut policy = Binding {
            workspace: "local".into(),
            member: "me".into(),
            device: "mac".into(),
            grants: vec![],
        };
        let mut db = open(root.join("store")).await?;
        let mut chat = open(policy.store(&root, "chat")).await?;
        let mut code = open(policy.store(&root, "code")).await?;
        let mut tx = db.begin().await?;
        seed(
            &mut tx,
            "chat",
            "threads:a",
            json!({
                "title":"Test", "createdBy":"me", "folderDevice":"mac", "updatedAt":10,
                "folder":{"kind":"chosen","path":root}
            }),
        )
        .await?;
        seed(
            &mut tx,
            "chat",
            "messages:b",
            json!({"threadId":"chat/threads:a", "status":"complete",
                "parts":[{"type":"text","text":"Earlier reply"}],"replyToken":"private"
            }),
        )
        .await?;
        seed(
            &mut tx,
            "code",
            "projects:p",
            json!({"userId":"me","deviceId":"mac","repos":[root]}),
        )
        .await?;
        tx.commit().await?;
        let mut server = db.begin().await?;
        let mut c = chat.begin().await?;
        let mut w = code.begin().await?;
        assert!(rewrite(&mut server, &mut c, &mut w, &policy).await.is_err());
        policy.grants.push(root.clone());
        policy.device = "other".into();
        assert!(rewrite(&mut server, &mut c, &mut w, &policy).await.is_err());
        policy.device = "mac".into();
        policy.member = "other".into();
        assert!(rewrite(&mut server, &mut c, &mut w, &policy).await.is_err());
        policy.member = "me".into();
        let stats = rewrite(&mut server, &mut c, &mut w, &policy).await?;
        assert_eq!(stats["moved.code.projects"], 1);
        // Power loss after the first local store committed, before the
        // workspace dropped any private fields. The rerun must not duplicate.
        c.commit().await?;
        w.rollback().await?;
        server.rollback().await?;
        for _ in 0..2 {
            let mut s = db.begin().await?;
            let mut c = chat.begin().await?;
            let mut w = code.begin().await?;
            let stats = rewrite(&mut s, &mut c, &mut w, &policy).await?;
            assert_eq!(stats["local.chat.checkouts"], 1);
            let thread = records(&mut s, "chat", "threads")
                .await?
                .remove(0)
                .into_json();
            assert_eq!(thread["folder"], json!({"kind":"own"}));
            assert_eq!(thread["localFolder"], "chosen");
            let reply = records(&mut s, "chat", "messages").await?.remove(0);
            assert_eq!(reply.id.key(), "b");
            assert!(!reply.fields.contains_key("replyToken"));
            assert_eq!(reply.into_json()["parts"][0]["text"], "Earlier reply");
            assert_eq!(
                records(&mut c, "chat", "checkouts")
                    .await?
                    .remove(0)
                    .into_json()["path"],
                json!(root)
            );
            assert_eq!(records(&mut s, "code", "projects").await?.len(), 0);
            assert_eq!(
                records(&mut w, "code", "projects")
                    .await?
                    .remove(0)
                    .id
                    .key(),
                "p"
            );
            c.commit().await?;
            w.commit().await?;
            s.commit().await?;
        }
        code.close().await?;
        chat.close().await?;
        db.close().await?;
        Ok(())
    }

    #[tokio::test]
    async fn private_profiles_cannot_adopt_another_members_set() -> Result<()> {
        let mut db = Database::open(Storage::Memory).await?;
        let mut tx = db.begin().await?;
        seed(&mut tx, "ai-profiles", "profiles:p", json!({"owner":"me"})).await?;
        validate_owners(&mut tx).await?;
        seed(&mut tx, "agent-proxy", "sets:s", json!({"owner":"other"})).await?;
        seed(
            &mut tx,
            "ai-profiles",
            "profiles:q",
            json!({"owner":"me","set":"sets:s"}),
        )
        .await?;
        assert!(
            validate_owners(&mut tx)
                .await
                .unwrap_err()
                .to_string()
                .contains("owner mismatch")
        );
        tx.rollback().await?;
        db.close().await?;
        Ok(())
    }

    #[tokio::test]
    async fn invalid_history_and_running_turns_are_not_upgrades() -> Result<()> {
        let policy = Binding {
            workspace: "local".into(),
            member: "me".into(),
            device: "mac".into(),
            grants: vec![],
        };
        let mut db = Database::open(Storage::Memory).await?;
        let mut s = db.begin().await?;
        let mut c = db.begin().await?;
        let mut w = db.begin().await?;
        seed(
            &mut s,
            "chat",
            "messages:b",
            json!({"threadId":"chat/threads:a","status":"complete"}),
        )
        .await?;
        assert!(
            rewrite(&mut s, &mut c, &mut w, &policy)
                .await
                .unwrap_err()
                .to_string()
                .contains("orphaned")
        );
        seed(&mut s, "chat", "threads:a", json!({"title":"Test"})).await?;
        seed(&mut s, "ai", "turns:t", json!({"state":"running"})).await?;
        assert!(
            rewrite(&mut s, &mut c, &mut w, &policy)
                .await
                .unwrap_err()
                .to_string()
                .contains("interrupt")
        );
        s.rollback().await?;
        c.rollback().await?;
        w.rollback().await?;
        db.close().await?;
        Ok(())
    }
}
