import type { Run, Usage } from "plugin:ai/contracts";

export const AGY_MODES = ["default", "plan"] as const;

/**
 * The effort levels `agy` names, weakest first. `agy models` lists a model once per level it
 * supports, as `<model>-<level>` ("gemini-4-neon-high"), and `--effort` takes the same words.
 */
const LEVELS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
const VARIANT = new RegExp(`^(.+)-(${LEVELS.join("|")})$`, "i");

export type AgyFrame =
  | { readonly event: "init"; readonly conversation_id?: string; readonly init?: Record<string, unknown> }
  | {
      readonly event: "step_update";
      readonly step_update?: {
        readonly conversation_id?: string;
        readonly step_index?: number;
        readonly state?: string;
        readonly step_type?: string;
        readonly text_delta?: string;
        readonly usage?: RawUsage;
      };
    }
  | {
      readonly event: "result";
      readonly result?: {
        readonly conversation_id?: string;
        readonly status?: string;
        readonly response?: string;
        readonly error?: string;
        readonly usage?: RawUsage;
      };
    };

export type RawUsage = {
  readonly input_tokens?: number;
  readonly output_tokens?: number;
  readonly thinking_tokens?: number;
  readonly cache_read_tokens?: number;
  readonly total_tokens?: number;
};

export function parseFrame(line: string): AgyFrame | undefined {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return undefined;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && typeof parsed.event === "string") {
      return parsed as AgyFrame;
    }
  } catch {
    // Ignore non-JSON diagnostic lines.
  }
  return undefined;
}

export function toUsage(raw?: RawUsage): Usage | undefined {
  if (!raw) return undefined;
  const inputTokens = typeof raw.input_tokens === "number" ? raw.input_tokens : 0;
  const outputTokens = typeof raw.output_tokens === "number" ? raw.output_tokens : 0;
  const cachedInputTokens = typeof raw.cache_read_tokens === "number" ? raw.cache_read_tokens : undefined;
  if (!inputTokens && !outputTokens && !cachedInputTokens) return undefined;
  return { inputTokens, outputTokens, ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}) };
}

/** A listed id that already names its level: `agy` refuses `--effort` beside it. */
const fixedVariant = (id: string) => VARIANT.test(id);

export function launchArgs(
  run: Pick<Run, "access" | "model" | "effort" | "mode" | "prompt" | "history" | "launchSettings">,
  resume?: string,
): string[] {
  const promptText = resume || !run.history.length
    ? run.prompt
    : `Earlier messages in this thread (for context):\n${JSON.stringify(run.history)}\n\n${run.prompt}`;
  const modeArg = run.mode === "plan" ? "plan" : run.access === "full" ? "auto" : "accept-edits";
  return [
    ...(run.launchSettings?.args ?? []),
    "-p", promptText,
    "--output-format", "stream-json",
    "--mode", modeArg,
    ...(run.access === "full" ? ["--dangerously-skip-permissions"] : []),
    ...(run.model && run.model !== "default" ? ["--model", run.model] : []),
    ...(run.effort && !fixedVariant(run.model ?? "") ? ["--effort", run.effort] : []),
    ...(resume ? ["--conversation", resume] : []),
  ];
}

/**
 * The models `agy models` lists, one per model with the effort levels it is listed with.
 * `agy` 1.5 prints every level as its own row ("gemini-4-neon-high\tGemini 4 Neon (High)"),
 * so rows that differ only by level become one model ("gemini-4-neon", "Gemini 4 Neon")
 * offering exactly those levels; a turn then runs `--model gemini-4-neon --effort high`,
 * which `agy` checks against the same list. A model listed without a level offers none.
 * Nothing is added to what the CLI printed: an empty list means it listed no model.
 */
export function parseModelsOutput(stdout: string): { id: string; name: string; efforts: string[] }[] {
  const models = new Map<string, { id: string; name: string; efforts: string[] }>();
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || /^fetching\b/i.test(line) || /^available\b/i.test(line) || /^[-=]+$/.test(line)) continue;
    const match = line.match(/^(?:[-*•]\s+)?([a-z0-9][a-z0-9._-]{2,})(?:\t+(.+)|\s+\(([^)]+)\)|\s+[-–:]\s+(.+))?$/i);
    if (!match) continue;
    const listed = match[1]!;
    const label = (match[2] ?? match[3] ?? match[4])?.trim();
    const variant = listed.match(VARIANT);
    const id = variant ? variant[1]! : listed;
    const level = variant?.[2]!.toLowerCase();
    // A level's row is named after it ("Gemini 4 Neon (High)"); the model is the name before it.
    const name = (variant ? label?.replace(/\s*\([^)]*\)$/, "") : label) || id;
    const model = models.get(id);
    if (!model) models.set(id, { id, name, efforts: level ? [level] : [] });
    else if (level && !model.efforts.includes(level)) model.efforts.push(level);
    else if (!level) model.name = name;
  }
  for (const model of models.values())
    model.efforts.sort((a, b) => LEVELS.indexOf(a) - LEVELS.indexOf(b));
  return [...models.values()];
}
