"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { PillPictureSource } from "@/lib/scene-elements";
import {
  AttachmentPreviewButton,
  AttachmentPreviewDialog,
  type PreviewPicture,
} from "@/components/uploads/attachment-preview";
import { useLatest } from "@/hooks/use-latest";

/** One of a pill's pictures, as its full-size preview moves between them. */
export type PillPicture = {
  idAttachment: number;
  /** As the viewer is shown it: the players' copy where they see that. */
  url: string;
  /** What its thumbnail is called. */
  label: string;
  isCover: boolean;
  /** It is a players' copy that shows nothing of the picture (FogCoveredNote). */
  fogCovered: boolean;
  /** It is a players' copy with fog on it somewhere, which the preview's foot marks. */
  fogActive: boolean;
  source: PillPictureSource;
};

const SOURCE_BADGES: Record<PillPictureSource, string> = { SCENE: "SCENE", ELEMENT: "ELEMENT" };

type Props = {
  /** The pill's own picture, the cover it shows, as it shows it. */
  url: string;
  /** What is pictured: the element's name, heading the preview whichever picture it shows. */
  label: string;
  fogCovered: boolean;
  fogActive: boolean;
  /** Controls for the pill's own picture (its annotation), shown with it alone. */
  actions?: ReactNode;
  /**
   * Reads the pictures the preview moves between as it opens: the group the
   * pill's picture comes from first, its cover (the pill's picture) leading.
   * Absent where the viewer is not to move between them, as on the players'
   * table while the element's info is not shown: the preview then shows the
   * pill's picture alone, as it does while they are read.
   */
  readPictures?: () => Promise<PillPicture[]>;
  /**
   * Drawn over the picture's upper left corner for the picture shown, by
   * its id, or null for the pill's own: the run page's pin, which puts it
   * up for the players.
   */
  pin?: (idAttachment: number | null) => ReactNode;
  /**
   * How the picture fills the button that opens the preview: whole inside a
   * pill's thumbnail, or cropped to fill a portrait card.
   */
  fit?: "contain" | "cover";
};

/**
 * An element pill's picture, which opens it full size, as an attachment's
 * does in the library; with the rest of the element's pictures to move to
 * from there (AttachmentPreviewDialog's pictures): a strip of them along the
 * bottom, its own and its link's for the scene, the pill's picture first
 * with its star, and the buttons and arrow keys that step through them.
 * Where the element has pictures both for the scene and of its own, each
 * says which, on its thumbnail and in a large pill over the picture while
 * it is shown. With the pill's picture alone there is no strip. The pill's
 * picture's controls go with it, since they act on the pill's picture; the
 * others are shown as they are. Each opening starts on the pill's picture
 * and reads the pictures afresh.
 *
 * The pictures' tags are the attachments', not the element's, so the
 * preview leaves them out.
 */
export function PillPicturePreview({
  url,
  label,
  fogCovered,
  fogActive,
  actions,
  readPictures,
  pin,
  fit = "contain",
}: Props) {
  const [open, setOpen] = useState(false);
  const [pictures, setPictures] = useState<PillPicture[] | null>(null);
  // The picture shown, by its key in the strip, when it is not the pill's own.
  const [shownKey, setShownKey] = useState<string | null>(null);
  const read = useLatest(readPictures);
  const canRead = readPictures !== undefined;

  useEffect(() => {
    if (!open || !canRead) return;
    let live = true;
    read
      .current?.()
      .then((list) => live && setPictures(list))
      .catch(() => live && setPictures(null));
    return () => {
      live = false;
    };
  }, [open, canRead, read]);

  // The pill's own picture leads the list as its group's cover; without it
  // the list is not the pill's, and the picture is shown alone.
  const own = pictures?.[0]?.isCover ? pictures[0] : null;
  const list = canRead && own && pictures && pictures.length > 1 ? pictures : null;
  const ownKey = own ? keyOf(own) : null;
  const other =
    list && shownKey !== null && shownKey !== ownKey
      ? (list.find((one) => keyOf(one) === shownKey) ?? null)
      : null;
  const bothSources =
    list !== null &&
    list.some((one) => one.source === "SCENE") &&
    list.some((one) => one.source === "ELEMENT");

  function changeOpen(next: boolean) {
    setOpen(next);
    if (next) setShownKey(null);
  }

  return (
    <>
      <AttachmentPreviewButton
        url={url}
        label={label}
        fogCovered={fogCovered}
        fit={fit}
        onOpen={() => changeOpen(true)}
      />
      <AttachmentPreviewDialog
        open={open}
        onOpenChange={changeOpen}
        url={other ? other.url : url}
        label={label}
        tags={[]}
        isCover={false}
        showTags={false}
        fogCovered={other ? other.fogCovered : fogCovered}
        fogActive={other ? other.fogActive : fogActive}
        actions={other ? undefined : actions}
        corner={pin?.(other ? other.idAttachment : null)}
        pictures={
          list && ownKey
            ? {
                list: list.map((one): PreviewPicture => ({
                  key: keyOf(one),
                  url: one.url,
                  label: one.label,
                  isCover: one.isCover,
                  badge: bothSources ? SOURCE_BADGES[one.source] : undefined,
                })),
                current: other ? keyOf(other) : ownKey,
                onShow: setShownKey,
              }
            : undefined
        }
      />
    </>
  );
}

/** A picture's key in the strip: the same file may be both the link's and the element's. */
function keyOf(picture: PillPicture): string {
  return `${picture.source}:${picture.idAttachment}`;
}
