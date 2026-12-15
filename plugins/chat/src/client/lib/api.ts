import type { Doc } from "@tokamaq/sdk";
import type { Model } from "../../server/_functions";

export { api } from "../../server/_generated/api";
export type { Folder } from "../../server/folders/folder";
export interface Thread extends Omit<Doc<Model, "threads">, "folder"> {
  folder?: import("../../server/folders/folder").Folder;
  folderOrigin?: string;
  /** True only on a second device where its owner may explicitly choose a checkout. */
  canAttachLocal?: boolean;
}
/** A stored message as windows see it (without the reply token). */
export type MessageDoc = Omit<Doc<Model, "messages">, "replyToken">;
