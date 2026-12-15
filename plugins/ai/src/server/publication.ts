import { v } from "@tokamaq/sdk";
import { internalMutation } from "./_functions";
import { outputFields, reportFields } from "./schema";
import { acceptReport } from "./turns";

const row = v.union(
  v.object({ _id: v.id("output"), _creationTime: v.number(), ...outputFields }),
  v.object({ _id: v.id("progress"), _creationTime: v.number(), ...reportFields }),
);

/** Only the host delivers these records, inside the workspace transaction.
 * The host checks ordering and retries. The plugin decides who may write
 * this specific reply and which turn fields a report may change. */
export const receive = internalMutation({
  args: {
    table: v.union(v.literal("output"), v.literal("progress")),
    record: row,
    previous: v.union(row, v.null()),
    version: v.number(),
  },
  async handler(ctx, { table, record, previous, version }) {
    if (previous && (previous.turnId !== record.turnId || previous._id !== record._id))
      throw new Error("Cannot move an agent report to a different turn");
    if (record.version !== version || (table === "output") !== ("delta" in record))
      throw new Error("Mismatched agent report type");
    await acceptReport(ctx, record);
    return null;
  },
});
