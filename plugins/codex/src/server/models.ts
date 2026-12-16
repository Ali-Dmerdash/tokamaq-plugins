import { DISCOVERY_MS, remaining } from "./agent-start";
import type { AppServer } from "./rpc";

type Model = {
  model: string;
  displayName: string;
  hidden: boolean;
  isDefault: boolean;
  supportedReasoningEfforts: { reasoningEffort: string }[];
  defaultReasoningEffort?: string;
  serviceTiers?: { id: string }[];
};

/** The catalog's visible models, the default first, each with the levels and default level Codex names. */
export async function listModels(app: Pick<AppServer, "call">, deadline: number) {
  const models: Model[] = [];
  let cursor: string | null = null;
  const seen = new Set<string>();
  do {
    const page: { data: Model[]; nextCursor: string | null } = await app.call("model/list", {
      includeHidden: false,
      cursor,
    }, remaining(DISCOVERY_MS, deadline));
    models.push(...page.data.filter((model) => !model.hidden));
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) throw new Error("Codex returned a repeated model cursor");
    if (cursor) seen.add(cursor);
  } while (cursor);
  const tiers = new Set(models.flatMap((model) => model.serviceTiers?.map(({ id }) => id) ?? []));
  // With no catalog tiers there is no speed choice to show.
  tiers.delete("default");
  const speeds = tiers.size > 0 ? ["default", ...tiers] : [];
  return {
    speeds,
    models: models
      .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
      .map((model) => {
        const efforts = model.supportedReasoningEfforts.map(({ reasoningEffort }) => reasoningEffort);
        const fallback = model.defaultReasoningEffort;
        return {
          id: model.model,
          name: model.displayName,
          efforts,
          // Codex names the level each model uses on its own; a never-picked model starts there.
          ...(fallback !== undefined && efforts.includes(fallback) && { defaultEffort: fallback }),
        };
      }),
  };
}
