import {
  LOCAL_USER,
  createServer,
  type DatabaseReader,
  type ModelForPlacement,
  type Id,
} from "@tokamaq/sdk";
import schema from "./schema";

export const { query, mutation, internalMutation } = createServer(schema);

export const DEFAULT_TITLE = "New thread";
export type Model = ModelForPlacement<typeof schema, "server">;

/** Who started the thread, including threads saved before chat stored a creator. */
export function threadCreatorId(thread: { createdBy?: string }): string {
  return thread.createdBy ?? LOCAL_USER;
}

export async function thread(db: DatabaseReader<Model>, id: Id<"threads">) {
  const value = await db.get(id);
  if (!value) throw new Error("Thread no longer exists");
  return value;
}

export function nonempty(text: string) {
  const value = text.trim();
  if (!value) throw new Error("Text must not be empty");
  return value;
}
