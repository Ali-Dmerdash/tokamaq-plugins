import { test } from "node:test";
import assert from "node:assert/strict";
import { environment } from "./environment.mjs";

test("only approved snapshots are probed, without creating compute or forwarding provider errors", async () => {
  const reports = [];
  const drivers = new Map([
    ["base", { check: async () => true }],
    [
      "private",
      {
        check: async () => {
          throw Error("secret");
        },
      },
    ],
  ]);
  let config = { revision: 1, snapshot: "base" };
  const sync = environment(drivers, async (request) => {
    if ("ready" in request) reports.push(request);
    return config;
  });
  assert.equal((await sync()).driver, drivers.get("base"));
  await sync();
  assert.equal(reports.length, 1);
  config = { revision: 2, snapshot: "unapproved" };
  assert.equal((await sync()).driver, undefined);
  config = { revision: 3, snapshot: "private" };
  await sync();
  assert.deepEqual(
    reports.map((r) => r.ready),
    [true, false, false],
  );
  assert.ok(!JSON.stringify(reports).includes("secret"));
});
