"use client";

import { elementIdOf, type SceneItem } from "@/lib/scene-elements";
import { ScenePictureControls } from "@/components/annotations/scene-picture-controls";
import { PillPicturePreview } from "@/components/table-shell/pill-picture-preview";
import { useSceneItemsContext } from "@/components/table-shell/scene-items-context";
import { readPillPictures } from "./run-pictures";
import { RunPictureTack } from "./run-picture-tack";
import { withAnnotated, withPicture } from "./use-run-play-pill";
import type { PictureUp } from "@/lib/scene-elements";

type Props = {
  idStory: number;
  /** An item with a picture: its imageUrl is what is shown. */
  item: SceneItem;
  /** The link may be changed, so its pictures may be pinned for the players. */
  live: boolean;
  /** Which of the item's pictures is up on the players' table, or null. */
  up: PictureUp | null;
  /** There is a table to put a picture up on; without one the preview has no pin. */
  canPin: boolean;
  /** The pin over the preview was pressed for the picture shown. */
  onTogglePinned: (idAttachment: number | null) => void;
  /** How the picture fills its frame: whole on a pill's thumbnail, cropped to fill a card. */
  fit?: "contain" | "cover";
};

/**
 * The picture on the storyteller's pill and on its card, which opens it
 * full size with the element's other pictures to move to
 * (PillPicturePreview), the pin that puts whichever is shown up for the
 * players, and the pill's own picture's annotation controls. It fills the
 * frame it is put in.
 */
export function RunPillPreview({
  idStory,
  item,
  live,
  up,
  canPin,
  onTogglePinned,
  fit = "contain",
}: Props) {
  const { replace } = useSceneItemsContext();
  if (!item.imageUrl) return null;
  return (
    <PillPicturePreview
      url={item.imageUrl}
      fit={fit}
      label={item.label}
      fogCovered={item.fogCovered === true}
      fogActive={item.fogActive === true}
      readPictures={() => readPillPictures(item.idSceneElement, elementIdOf(item))}
      pin={
        live && canPin
          ? (idAttachment) => (
              <RunPictureTack
                label={item.label}
                pictureUp={up !== null && up.idAttachment === idAttachment}
                onToggle={() => onTogglePinned(idAttachment)}
                inPreview
              />
            )
          : undefined
      }
      actions={
        item.idSceneElement != null ? (
          <ScenePictureControls
            idStory={idStory}
            idSceneElement={item.idSceneElement}
            label={item.label}
            portalled={false}
            onAnnotatedChange={(annotated) => replace(withAnnotated(item, annotated))}
            onPictureChange={(picture) => replace(withPicture(item, picture))}
          />
        ) : undefined
      }
    />
  );
}
