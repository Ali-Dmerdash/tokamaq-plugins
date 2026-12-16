export { Sandboxes } from "./sandboxes";
import { useRouter } from "@tokamaq/runtime/router";
import { after } from "@tokamaq/sdk/client";
import * as chat from "plugin:chat/client";
import { ThreadSandboxFloating } from "./thread-sandbox";

function Launcher(props: { threadId: string }) {
  const router = useRouter();
  return (
    <ThreadSandboxFloating
      threadId={props.threadId}
      settings={() => router.navigate("/p/sandbox/settings")}
    />
  );
}

export const ThreadSandbox = after(chat.find("ScrollArea"), (props) => (
  <Launcher threadId={props.threadId} />
));
