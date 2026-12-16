import { isFailure } from "@tokamaq/sdk";
import { useClient } from "@tokamaq/sdk/client";
import { createSignal, onCleanup } from "solid-js";
import { api } from "./api";
import { holdSend } from "./hold";
import { error } from "./state";
import type { ComposerProps } from "../ui/composer";

async function encode(file: File) {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw new Error();
    // Leave room in the Runner's 1 MiB message for the action envelope.
    for (let edge = 2560; edge >= 640; edge /= 2) {
      const scale = Math.min(1, edge / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL(edge === 2560 ? "image/png" : "image/jpeg", 0.9).split(",")[1];
      if (data && data.length <= 900000) return data;
    }
    throw new Error();
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

export function useImages(props: ComposerProps) {
  const client = useClient();
  const [saving, setSaving] = createSignal(false);
  let mounted = true;
  onCleanup(() => { mounted = false; });
  onCleanup(holdSend((composer) => composer === props && saving()));
  return async (event: ClipboardEvent | DragEvent) => {
    const transfer = "clipboardData" in event ? event.clipboardData : event.dataTransfer;
    const images = Array.from(transfer?.files ?? []).filter((file) => /^image\/(png|jpeg|webp)$/.test(file.type));
    if (!images.length) return;
    event.preventDefault();
    if (saving() || props.sending) return;
    const thread = props.threadId;
    setSaving(true);
    error.set(undefined);
    try {
      for (const image of images) {
        const path = await client.action(api.images.save, { data: await encode(image) });
        if (!mounted || thread !== props.threadId) return;
        if (isFailure(path)) throw new Error();
        props.onDraft([props.draft, "Local image: " + path].filter(Boolean).join("\n") + "\n");
      }
    } catch {
      if (mounted && thread === props.threadId) error.set("Couldn’t attach this image. Try a PNG or JPEG in a local chat.");
    } finally {
      if (mounted) setSaving(false);
    }
  };
}
