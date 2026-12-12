export { Sandboxes } from "./sandboxes";
import { useRouter } from "@tokamaq/runtime/router";
import * as code from "plugin:code/client";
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

export const CodeThreadSandbox = after(
  code.find("ScrollArea", { in: "CodeThreadStage" }),
  (props) => <Launcher threadId={props.thread._id} />,
);
