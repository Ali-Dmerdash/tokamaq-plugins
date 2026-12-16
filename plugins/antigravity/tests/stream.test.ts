import { expect, test } from "bun:test";
import { launchArgs, parseFrame, parseModelsOutput, toUsage } from "../src/server/stream";

test("launchArgs builds headless stream-json flags with model, effort, mode, and resume", () => {
  const args = launchArgs(
    {
      access: "full",
      model: "gemini-4-neon",
      effort: "medium",
      mode: "plan",
      prompt: "Explain this diff",
      history: [],
    },
    "conv-123",
  );
  expect(args).toContain("-p");
  expect(args[args.indexOf("-p") + 1]).toBe("Explain this diff");
  expect(args).toContain("--output-format");
  expect(args[args.indexOf("--output-format") + 1]).toBe("stream-json");
  expect(args).toContain("--mode");
  expect(args[args.indexOf("--mode") + 1]).toBe("plan");
  expect(args).toContain("--dangerously-skip-permissions");
  expect(args).toContain("--model");
  expect(args[args.indexOf("--model") + 1]).toBe("gemini-4-neon");
  expect(args).toContain("--effort");
  expect(args[args.indexOf("--effort") + 1]).toBe("medium");
  expect(args).toContain("--conversation");
  expect(args[args.indexOf("--conversation") + 1]).toBe("conv-123");
});

test("parseFrame parses init, step_update, and result frames and ignores non-JSON lines", () => {
  expect(parseFrame("Loading workspace...")).toBeUndefined();
  const init = parseFrame(JSON.stringify({ event: "init", conversation_id: "c-1", init: { cwd: "/tmp" } }));
  expect(init?.event).toBe("init");

  const delta = parseFrame(JSON.stringify({
    event: "step_update",
    step_update: { step_type: "agent_response", state: "ACTIVE", text_delta: "Hello" },
  }));
  expect(delta?.event === "step_update" && delta.step_update?.text_delta).toBe("Hello");

  const result = parseFrame(JSON.stringify({
    event: "result",
    result: { conversation_id: "c-1", status: "SUCCESS", response: "Hello", usage: { input_tokens: 100, output_tokens: 20, cache_read_tokens: 50 } },
  }));
  expect(result?.event === "result" && toUsage(result.result?.usage)).toEqual({
    inputTokens: 100,
    outputTokens: 20,
    cachedInputTokens: 50,
  });
});

// What `agy models` 1.5.32 prints, stdout then stderr, captured from the CLI.
const LISTED = [
  "gemini-4-neon-high\tGemini 4 Neon (High)",
  "gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)",
  "gemini-4-neon-medium\tGemini 4 Neon (Medium)",
  "gemini-4-neon-low\tGemini 4 Neon (Low)",
  "gemini-4-carbon-medium\tGemini 4 Carbon (Medium)",
  "gemini-4-carbon-high\tGemini 4 Carbon (High)",
  "gemini-4-carbon-low\tGemini 4 Carbon (Low)",
  "gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)",
  "gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)",
  "gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)",
  "gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)",
  "gemini-pro-orchestrator-neon\tOrchestrator (Neon)",
  "gemini-pro-orchestrator\tOrchestrator (Carbon)",
  "gemini-pro-orchestrator-argon\tOrchestrator (Argon)",
  "claude-opus-5-5-low\tClaude Opus 5.5 (Low)",
  "claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)",
  "claude-opus-5-5-high\tClaude Opus 5.5 (High)",
  "claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)",
  "claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)",
  "claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)",
].join("\n");

test("the rows agy lists per level become one model each, offering exactly the listed levels", () => {
  expect(parseModelsOutput(`Fetching available models...\n${LISTED}\n`)).toEqual([
    { id: "gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low", "medium", "high", "xhigh"] },
    { id: "gemini-4-carbon", name: "Gemini 4 Carbon", efforts: ["low", "medium", "high"] },
    { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", efforts: ["low", "medium", "high", "xhigh"] },
    // Listed without a level: agy refuses `--effort` for these, so none is offered.
    { id: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)", efforts: [] },
    { id: "gemini-pro-orchestrator", name: "Orchestrator (Carbon)", efforts: [] },
    { id: "gemini-pro-orchestrator-argon", name: "Orchestrator (Argon)", efforts: [] },
    { id: "claude-opus-5-5", name: "Claude Opus 5.5", efforts: ["low", "medium", "high"] },
    { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", efforts: ["low", "medium", "high"] },
  ]);
});

test("a model agy lists once keeps its name and offers no level; nothing listed offers no model", () => {
  expect(parseModelsOutput("- gemini-4-neon (Gemini 4 Neon)\n- gemini-3-flash - Gemini 3 Flash\n")).toEqual([
    { id: "gemini-4-neon", name: "Gemini 4 Neon", efforts: [] },
    { id: "gemini-3-flash", name: "Gemini 3 Flash", efforts: [] },
  ]);
  // A row for the model itself beside its levels names it and adds no level.
  expect(parseModelsOutput("gemini-4-neon-low\tNeon (Low)\ngemini-4-neon\tGemini 4 Neon\ngemini-4-neon-low\tNeon (Low)")).toEqual([
    { id: "gemini-4-neon", name: "Gemini 4 Neon", efforts: ["low"] },
  ]);
  expect(parseModelsOutput("")).toEqual([]);
  expect(parseModelsOutput("Fetching available models...\n")).toEqual([]);
});

test("a turn names the model and its level the way agy checks them", () => {
  const run = { access: "full", prompt: "hi", history: [], mode: undefined, launchSettings: undefined } as const;
  const flags = (args: string[]) => ({
    model: args.includes("--model") ? args[args.indexOf("--model") + 1] : undefined,
    effort: args.includes("--effort") ? args[args.indexOf("--effort") + 1] : undefined,
  });
  // Every model and level the picker can offer from the listing launches as that pair.
  for (const model of parseModelsOutput(LISTED))
    for (const effort of model.efforts)
      expect(flags(launchArgs({ ...run, model: model.id, effort }))).toEqual({ model: model.id, effort });
  expect(flags(launchArgs({ ...run, model: "gemini-pro-orchestrator" }))).toEqual({
    model: "gemini-pro-orchestrator",
    effort: undefined,
  });
  // A thread that still stores a listed row from before: agy refuses `--effort` beside it.
  expect(flags(launchArgs({ ...run, model: "gemini-4-neon-low", effort: "high" }))).toEqual({
    model: "gemini-4-neon-low",
    effort: undefined,
  });
});
