import { createApi } from "@tokamaq/sdk";

// The actual Chat handler runs in another plugin. Its called references are
// the only part of that plugin used by AI's publication transaction tests.
const chat = createApi<{ threads: { get: object }; replies: { write: object } }>(
  "chat", ["threads:get", "replies:write"],
);
export const api = { getThread: chat.threads.get, writeReply: chat.replies.write };
