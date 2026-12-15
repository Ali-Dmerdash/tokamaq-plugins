import { LOCAL_USER, v, type AuthContext, type Infer } from "@tokamaq/sdk";

/** A thread's folder: one the person chose, or ("No folder") an empty one of its own. */
export const folder = v.union(
  v.object({ kind: v.literal("chosen"), path: v.string() }),
  v.object({ kind: v.literal("own"), path: v.optional(v.string()) }),
);
export type Folder = Infer<typeof folder>;

export const isFullPath = (path: string) => /^(?:\/|~(?:\/|$)|[A-Za-z]:[\\/]|\\\\[^\\]+\\[^\\]+)/.test(path);

/**
 * A stored path belongs to the device that recorded it. A thread from before
 * devices were recorded keeps belonging to its creator on every device, as it did then.
 */
export function ownsFolder(
  thread: { createdBy?: string; folder?: Folder; folderDevice?: string; linkedDevices?: string[] }, auth: AuthContext,
) {
  if ((thread.createdBy ?? LOCAL_USER) !== auth.user.id) return false;
  return thread.folderDevice === undefined || thread.folderDevice === auth.device.id ||
    !!thread.linkedDevices?.includes(auth.device.id);
}
