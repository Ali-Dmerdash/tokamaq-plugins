import { expect, test } from "bun:test";
import { listModels } from "../src/server/models";

const row = (model: string, efforts: string[], extra: Record<string, unknown> = {}) => ({
  model,
  displayName: model,
  hidden: false,
  isDefault: false,
  supportedReasoningEfforts: efforts.map((reasoningEffort) => ({ reasoningEffort, description: "" })),
  ...extra,
});

test("each model offers the levels Codex lists for it and starts on the level Codex names", async () => {
  const pages = [
    {
      data: [
        row("gpt-mini", ["low", "medium"], { defaultReasoningEffort: "medium" }),
        row("gpt-hidden", ["low"], { hidden: true, defaultReasoningEffort: "low" }),
      ],
      nextCursor: "next",
    },
    {
      data: [
        row("gpt-main", ["low", "medium", "high", "xhigh"], { isDefault: true, defaultReasoningEffort: "high" }),
        // A default Codex does not list among the model's levels is not offered as one.
        row("gpt-odd", ["low"], { defaultReasoningEffort: "medium" }),
        row("gpt-plain", []),
      ],
      nextCursor: null,
    },
  ];
  const app = { call: async () => pages.shift() } as unknown as Parameters<typeof listModels>[0];
  const { models, speeds } = await listModels(app, Date.now() + 60_000);
  expect(models).toEqual([
    { id: "gpt-main", name: "gpt-main", efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "high" },
    { id: "gpt-mini", name: "gpt-mini", efforts: ["low", "medium"], defaultEffort: "medium" },
    { id: "gpt-odd", name: "gpt-odd", efforts: ["low"] },
    { id: "gpt-plain", name: "gpt-plain", efforts: [] },
  ]);
  expect(speeds).toEqual([]);
});
