"use client";

import { useCallback, useState } from "react";
import type { SceneItem } from "@/lib/scene-elements";
import { pulsedPictureOf, type PulsedPicture as Pulsed } from "@/lib/realtime/events";
import type { ScenePulseEvent } from "@/components/play/use-play-scene";
import { AttachmentPreviewDialog } from "@/components/uploads/attachment-preview";

/**
 * The picture the storyteller has put up full size from a pill's tack, as
 * the tables that follow them hold it: the preview.open pulse names the
 * link, since an element may be in the scene more than once, and
 * preview.close takes it down. From the pin in the storyteller's full-size
 * preview, the pulse carries one of the element's other pictures as the
 * players see it (pulsedPictureOf), which is shown in place of the pill's;
 * `picture` is that one, or null for the pill's own. An action this build does not know is left
 * alone, so an older table keeps working when a newer storyteller's page
 * sends something new. `open` is for a table that also opens a picture of
 * its own choosing, and `close` for the viewer closing it for themselves;
 * either way one picture is up at a time, and a fresh open swaps it.
 */
export function usePulsedPicture() {
  const [up, setUp] = useState<{ idSceneElement: number; picture: Pulsed | null } | null>(null);
  const onPulse = useCallback((event: ScenePulseEvent) => {
    if (event.custom.action === "preview.open") {
      setUp({ idSceneElement: event.idSceneElement, picture: pulsedPictureOf(event.custom) });
    } else if (event.custom.action === "preview.close") setUp(null);
  }, []);
  const open = useCallback(
    (idSceneElement: number | null) =>
      setUp(idSceneElement === null ? null : { idSceneElement, picture: null }),
    [],
  );
  const close = useCallback(() => setUp(null), []);
  return {
    idSceneElement: up?.idSceneElement ?? null,
    picture: up?.picture ?? null,
    onPulse,
    open,
    close,
  };
}

type Props = {
  /** What the table holds; the picture shown is one of these. */
  items: SceneItem[];
  /** The link whose picture is up, or null for none. */
  idSceneElement: number | null;
  /** The picture the pulse carried in place of the pill's own, or null for the pill's. */
  picture?: Pulsed | null;
  /** The viewer closed the picture for themselves. */
  onClose: () => void;
};

/**
 * The picture itself, open over the whole table in the same preview a
 * thumbnail opens (AttachmentPreviewDialog), until it is taken down or
 * closed. A link the table does not hold, or one without a picture, shows
 * nothing. Keyed by the item, so a change of picture is a fresh dialog
 * rather than one whose image swaps under it. No tags: the picture's tags
 * are the attachment's, not the element's, as the pill's preview says.
 */
export function PulsedPicture({ items, idSceneElement, picture = null, onClose }: Props) {
  const shown =
    idSceneElement === null
      ? null
      : (items.find(
          (item) => item.idSceneElement === idSceneElement && (picture || item.imageUrl),
        ) ?? null);
  const url = picture?.url ?? shown?.imageUrl;
  if (!shown || !url) return null;
  return (
    <AttachmentPreviewDialog
      key={`${shown.key}:${url}`}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      url={url}
      label={shown.label}
      tags={[]}
      isCover={false}
      showTags={false}
      fogCovered={picture ? picture.fogCovered : shown.fogCovered === true}
    />
  );
}
