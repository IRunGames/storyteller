"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Box,
  Button,
  Center,
  chakra,
  Grid,
  HStack,
  Popover,
  Portal,
  Stack,
  Text,
} from "@chakra-ui/react";
import { Image as ImageIcon, Upload } from "lucide-react";
import { ATTACH_HOLDER_NOUNS, isAudio, type Attachment } from "@/lib/attachments";
import type { PictureState } from "@/lib/annotations";
import { attachmentLabel } from "@/lib/run";
import {
  sa_attachToHolder,
  sa_detachFromHolder,
  sa_listAttachments,
} from "@/components/uploads/actions";
import { toaster } from "@/components/ui/toaster";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { AnnotationControls } from "@/components/annotations/annotation-controls";
import { FogCoveredNote } from "@/components/annotations/fog-covered-note";
import { AttachmentCoverButton } from "@/components/uploads/attachment-cover-button";
import { AttachmentPreview } from "@/components/uploads/attachment-preview";
import { AttachmentRemoveButton } from "@/components/uploads/attachment-remove-button";
import { AttachmentTagsPopover } from "@/components/uploads/attachment-tags-popover";
import {
  AttachmentListField,
  type AttachmentRowsView,
} from "@/components/uploads/attachment-list-field";
import { useLatest } from "@/hooks/use-latest";
import type { PillPicture } from "@/components/table-shell/pill-picture-preview";
import type { PillPictureSource } from "@/lib/scene-elements";
import { RunElementImagePicker } from "./run-element-image-popover";

/**
 * Whose pictures: an element's link to a scene, its pictures for that scene
 * alone, or the element itself, its pictures in every scene.
 */
export type PicturesHolder = { kind: "SCENE_ELEMENT" | "ELEMENT"; idExternal: number };

/**
 * The holder's attachments, null until read, read as the caller mounts
 * (sa_listAttachments) and again on `reload`. Each reading hands over the
 * cover it found, or null, and the rows: the scene part's thumbnail, which
 * opens the popover, and the pill behind it, which counts them.
 */
export function useRunPictures(
  holder: PicturesHolder,
  onRead: (cover: Attachment | null, rows: Attachment[]) => void,
) {
  const [attachments, setAttachments] = useState<Attachment[] | null>(null);
  const [loads, setLoads] = useState(0);
  const read = useLatest(onRead);

  useEffect(() => {
    let live = true;
    sa_listAttachments(holder.kind, holder.idExternal)
      .then((rows) => {
        if (!live) return;
        setAttachments(rows);
        read.current(coverOf(rows), rows);
      })
      .catch(() => live && setAttachments([]));
    return () => {
      live = false;
    };
  }, [holder.kind, holder.idExternal, loads, read]);

  return { attachments, reload: () => setLoads((count) => count + 1) };
}

type Props = {
  idStory: number;
  /** The scene the table is on, whose pictures the picker lists under Scene; null for none. */
  idStoryScene: number | null;
  holder: PicturesHolder;
  /** What the element is called, to name its pictures' controls. */
  name: string;
  /** The scene is complete: the pictures are shown and nothing can be pressed. */
  locked: boolean;
  /**
   * The cover changed from here, or was annotated or no longer: the row as
   * it now stands, or null for none.
   */
  onCoverChange: (cover: Attachment | null) => void;
  /** How many finished pictures the holder has, as first read and on each change. */
  onCountChange?: (count: number) => void;
};

/**
 * The small picture at the end of a part's first line in the element panel
 * that opens its pictures: the cover, or a placeholder for none, small
 * enough to sit beside the status. The popover under it, no taller than the
 * room there and scrolling past that, holds the pictures (RunPictures);
 * it is drawn only while open, so each opening reads them afresh. The scene
 * part's opens the link's, the story part's the element's own.
 */
export function RunPicturesButton({
  label,
  url,
  fogCovered,
  coverTestId,
  children,
}: {
  /** The button's name and the popover's. */
  label: string;
  /** The cover as shown, or null for none. */
  url: string | null;
  /** The cover is a players' copy covered in fog, which a note over it says. */
  fogCovered: boolean;
  coverTestId?: string;
  children: ReactNode;
}) {
  return (
    <Popover.Root positioning={{ placement: "bottom-start" }} lazyMount unmountOnExit>
      <Popover.Trigger asChild>
        <chakra.button
          type="button"
          aria-label={label}
          // Positioned only to hold the note over a cover covered in fog.
          position={url && fogCovered ? "relative" : undefined}
          display="inline-flex"
          alignItems="center"
          justifyContent="center"
          boxSize="7"
          flexShrink="0"
          rounded="sm"
          overflow="hidden"
          borderWidth="1px"
          bg="bg.muted"
          color="fg.muted"
          cursor="pointer"
          _hover={{ borderColor: "border.emphasized" }}
          _focusVisible={{ outline: "2px solid", outlineColor: "colorPalette.focusRing" }}
        >
          {url ? (
            <>
              <chakra.img
                src={url}
                alt=""
                boxSize="full"
                objectFit="cover"
                data-testid={coverTestId}
              />
              {fogCovered && <FogCoveredNote />}
            </>
          ) : (
            <ImageIcon size={14} aria-hidden />
          )}
        </chakra.button>
      </Popover.Trigger>
      <Portal>
        <Popover.Positioner>
          <Popover.Content
            w="lg"
            maxH="var(--available-height)"
            overflowY="auto"
            aria-label={label}
          >
            <Popover.Arrow />
            <Popover.Body>{children}</Popover.Body>
          </Popover.Content>
        </Popover.Positioner>
      </Portal>
    </Popover.Root>
  );
}

/**
 * A holder's pictures as the element panel's Pictures popover shows them:
 * the scene part's thumbnail opens the link's, and the story part's the
 * element's own (RunPicturesButton).
 *
 * Across the top, the holder's pictures, the cover first, each under a
 * little toolbar: the star that makes it the cover or stops it being one,
 * its tags (the cover among them), its fog switch, there only once it has a
 * drawing to show or hide, the brush that opens the annotator, and the
 * trashcan, which takes the picture off the holder after asking
 * (sa_detachFromHolder); the file stays in the story's library. A typed
 * link cannot be drawn on, so it has no fog controls. Each opens full size,
 * its file name there renaming an upload.
 *
 * Under them, Add pictures: Upload opens the link input and dropzone the
 * Pictures card has, each file uploaded straight to the holder; and the
 * picker of the story's and the scene's pictures, with its Story / Scene
 * switch and search, whose Add gives the holder the picture
 * (sa_attachToHolder), leaving out those it has. A picture given here to a
 * holder with no cover, from the picker, an upload or a typed link, is made
 * its cover, the first among them; the storyteller may take it off again
 * with its star. An element's first picture the server makes its cover
 * already (coverFirstPicture).
 *
 * The rows, uploads, cover, tags and drawings are the Pictures card's field
 * (AttachmentListField), drawn here through renderRows; the field is
 * mounted afresh after a picture is given or taken off, since it reads its
 * rows as it mounts.
 */
export function RunPictures({
  idStory,
  idStoryScene,
  holder,
  name,
  locked,
  onCoverChange,
  onCountChange,
}: Props) {
  const noun = ATTACH_HOLDER_NOUNS[holder.kind];
  const [picturesKey, setPicturesKey] = useState(0);
  const [uploading, setUploading] = useState(false);
  // Where the link input and dropzone are drawn, under Add pictures.
  const [addBox, setAddBox] = useState<HTMLDivElement | null>(null);
  // The holder's attachments, as the field reports them, for the picker to leave out.
  const [heldIds, setHeldIds] = useState<ReadonlySet<number>>(new Set());
  // The cover as last seen, kept across the field's remounts, so a change
  // is told once and the first reading, which the caller has, is not.
  const seen = useRef<string | null>(null);
  // The holder's finished pictures as last seen, kept across the field's
  // remounts too, so one not among them has just been given; null until the
  // first reading, whose pictures were there already.
  const known = useRef<ReadonlySet<number> | null>(null);

  function rowsSeen(view: AttachmentRowsView) {
    const cover = coverOf(view.rows);
    const key = coverKey(cover);
    if (seen.current !== null && seen.current !== key) onCoverChange(cover);
    seen.current = key;

    const pictures = view.rows.filter(isPicture);
    const before = known.current;
    known.current = new Set(pictures.map((row) => row.idAttachment));
    if (before === null || before.size !== known.current.size) {
      onCountChange?.(known.current.size);
    }
    const [given] = before === null ? [] : pictures.filter((row) => !before.has(row.idAttachment));
    // The field shows it as the cover at once, so this is seen again with
    // one and goes no further.
    if (given && !cover && !locked) void makeCover(view, given);
  }

  async function makeCover(view: AttachmentRowsView, row: Attachment) {
    if (!(await view.setCover(row.idAttachment, true))) {
      toaster.create({ title: "The cover could not be changed. Try again.", type: "error" });
    }
  }

  async function attach(attachment: Attachment) {
    try {
      const result = await sa_attachToHolder(holder.kind, holder.idExternal, [
        attachment.idAttachment,
      ]);
      if (!result.ok) {
        toaster.create({ title: result.error, type: "error" });
        return;
      }
      setPicturesKey((key) => key + 1);
    } catch {
      toaster.create({ title: "The picture could not be added. Try again.", type: "error" });
    }
  }

  async function detach(row: Attachment) {
    try {
      const result = await sa_detachFromHolder(holder.kind, holder.idExternal, [row.idAttachment]);
      if (!result.ok) {
        toaster.create({ title: result.error, type: "error" });
        return;
      }
      setPicturesKey((key) => key + 1);
    } catch {
      toaster.create({ title: "The picture could not be removed. Try again.", type: "error" });
    }
  }

  return (
    <Stack gap="4">
      <AttachmentListField
        key={picturesKey}
        kind={holder.kind}
        idExternal={holder.idExternal}
        showAdd={uploading && !locked}
        addTarget={addBox}
        canAnnotate
        onChange={(ids) => setHeldIds(new Set(ids))}
        renderRows={(view) => (
          <PictureTiles
            view={view}
            name={name}
            noun={noun}
            locked={locked}
            onDetach={(row) => void detach(row)}
            onSeen={rowsSeen}
          />
        )}
      />
      {!locked && (
        <Stack gap="2">
          <HStack justify="space-between" gap="2">
            <Text fontSize="sm" fontWeight="medium">
              Add pictures
            </Text>
            <IconButtonWithTooltip
              label="Upload pictures"
              expanded={uploading}
              closesWhenExpanded
              outlined
              onClick={() => setUploading((open) => !open)}
            >
              <Upload />
            </IconButtonWithTooltip>
          </HStack>
          <Box ref={setAddBox} />
          <RunElementImagePicker
            idStory={idStory}
            idStoryScene={idStoryScene}
            hiddenIds={heldIds}
            onChosen={(attachment) => void attach(attachment)}
          />
        </Stack>
      )}
    </Stack>
  );
}

/**
 * The holder's pictures as tiles, the cover first and the rest as the field
 * lists them, newest first; and the rows handed over each time the cover or
 * the finished pictures change, once they are in.
 */
function PictureTiles({
  view,
  name,
  noun,
  locked,
  onDetach,
  onSeen,
}: {
  view: AttachmentRowsView;
  name: string;
  noun: string;
  locked: boolean;
  onDetach: (row: Attachment) => void;
  onSeen: (view: AttachmentRowsView) => void;
}) {
  const key = [
    coverKey(coverOf(view.rows)),
    ...view.rows.filter(isPicture).map((row) => row.idAttachment),
  ].join("/");
  const seen = useLatest({ view, onSeen });
  useEffect(() => {
    if (view.hasLoaded) seen.current.onSeen(seen.current.view);
  }, [view.hasLoaded, key, seen]);

  if (!view.hasLoaded) return <Text color="fg.muted">Loading…</Text>;
  // An Audio element's sound is among its uses, and is no picture.
  const pictures = view.rows.filter((row) => !isAudio(row));
  if (pictures.length === 0) {
    return (
      <Text fontSize="sm" color="fg.muted">
        No pictures yet.
      </Text>
    );
  }
  const rows = pictures.sort((a, b) => Number(b.isCover) - Number(a.isCover));
  return (
    <Grid
      role="list"
      aria-label={`Pictures of ${name}`}
      // The field around it lines its parts up at the start, so the grid
      // asks for the width, as the field's own does.
      w="full"
      gap="2"
      templateColumns="repeat(auto-fill, minmax(11rem, 1fr))"
    >
      {rows.map((row) => (
        <PictureTile
          key={row.idAttachment}
          row={row}
          view={view}
          noun={noun}
          locked={locked}
          onDetach={() => onDetach(row)}
        />
      ))}
    </Grid>
  );
}

/** One of the holder's pictures, with its toolbar under it. */
function PictureTile({
  row,
  view,
  noun,
  locked,
  onDetach,
}: {
  row: Attachment;
  view: AttachmentRowsView;
  noun: string;
  locked: boolean;
  onDetach: () => void;
}) {
  const label = attachmentLabel(row);
  const isReady = row.status === "READY";
  const onCoverChange = (isCover: boolean) => view.setCover(row.idAttachment, isCover);
  const onTagsChange = (tags: string[]) => view.setTags(row.idAttachment, tags);

  async function toggleCover() {
    if (!(await onCoverChange(!row.isCover))) {
      toaster.create({ title: "The cover could not be changed. Try again.", type: "error" });
    }
  }

  return (
    <Stack role="listitem" gap="1" borderWidth="1px" rounded="md" overflow="hidden">
      <Box h="24" bg="bg.muted">
        {row.url ? (
          <AttachmentPreview
            url={shown(row)!}
            label={label}
            tags={row.tags}
            isCover={row.isCover}
            fogCovered={covered(row)}
            fogActive={fogActiveOf(row)}
            editTags={
              locked || !isReady ? undefined : { canCover: true, onTagsChange, onCoverChange }
            }
            editFileName={
              locked || !isReady || !row.isUploaded
                ? undefined
                : {
                    fileName: row.fileName,
                    onFileNameChange: (fileName) => view.setFileName(row.idAttachment, fileName),
                  }
            }
            // The run page is the storyteller's alone.
            info={{ createdAt: row.createdAt, byteSize: row.byteSize }}
          />
        ) : (
          <Center h="full">
            <Text fontSize="xs" color="fg.muted">
              {row.status === "ERROR" ? "Failed" : "Uploading…"}
            </Text>
          </Center>
        )}
      </Box>
      {!locked && (
        <HStack gap="1" px="1" pb="1" justify="center" wrap="wrap">
          {isReady && (
            <>
              <AttachmentCoverButton
                label={label}
                isCover={row.isCover}
                compact
                onToggle={() => void toggleCover()}
              />
              <AttachmentTagsPopover
                label={label}
                tags={row.tags}
                isCover={row.isCover}
                canCover
                onTagsChange={onTagsChange}
                onCoverChange={onCoverChange}
              />
            </>
          )}
          {row.status === "ERROR" && (
            <Button
              size="xs"
              aria-label={`Retry ${label}`}
              onClick={() => view.retry(row.idAttachment)}
            >
              Retry
            </Button>
          )}
          {isReady && row.isUploaded && (
            <AnnotationControls
              idAttachment={row.idAttachment}
              label={label}
              isAnnotated={row.drawing?.isActive === true}
              hasDrawing={row.drawing != null}
              onAnnotatedChange={(annotated) => view.setAnnotated(row.idAttachment, annotated)}
              onPictureChange={view.setPicture}
            />
          )}
          <AttachmentRemoveButton
            label={label}
            isUploaded={row.isUploaded}
            isCover={row.isCover}
            onRemove={onDetach}
            detachesFrom={noun}
            hasDrawing={row.drawing != null}
          />
        </HStack>
      )}
    </Stack>
  );
}

/**
 * An element's own pictures, for the story part's thumbnail: mounted as
 * the popover opens. Each change of its cover is handed over as the
 * element's picture, with its annotation controls' state (pictureStateOf).
 * An element's picture is its own in every scene, so a complete scene does
 * not lock it.
 */
export function RunElementPictures({
  idStory,
  idStoryScene,
  idElement,
  name,
  onCoverChange,
  onCountChange,
}: {
  idStory: number;
  idStoryScene: number | null;
  idElement: number;
  name: string;
  onCoverChange: (imageUrl: string | null, picture: PictureState | null) => void;
  /** How many finished pictures the element has, as first read and on each change. */
  onCountChange?: (count: number) => void;
}) {
  return (
    <RunPictures
      idStory={idStory}
      idStoryScene={idStoryScene}
      holder={{ kind: "ELEMENT", idExternal: idElement }}
      name={name}
      locked={false}
      onCoverChange={(cover) =>
        onCoverChange(cover?.url ?? null, cover ? pictureStateOf(cover) : null)
      }
      onCountChange={onCountChange}
    />
  );
}

/** The cover as the element's picture's annotation controls need it. */
function pictureStateOf(row: Attachment): PictureState {
  return {
    idAttachment: row.idAttachment,
    shownUrl: shown(row),
    canAnnotate: row.isUploaded,
    hasDrawing: row.drawing != null,
    isAnnotated: row.drawing?.isActive === true,
    fogCovered: covered(row),
    fogActive: fogActiveOf(row),
  };
}

/** What of the cover its holder shows: which picture, as shown, and its fog. */
function coverKey(cover: Attachment | null): string {
  if (!cover) return "none";
  return [
    cover.idAttachment,
    shown(cover),
    cover.drawing?.isActive === true,
    covered(cover),
    fogActiveOf(cover),
  ].join("|");
}

/**
 * Whether a row is a finished picture, the only kind shown, counted or made
 * the cover. An Audio element's audio file is among its uses, but is its
 * sound, never one of its pictures.
 */
export function isPicture(row: Attachment): boolean {
  return row.status === "READY" && row.url !== null && !isAudio(row);
}

/** A picture as the storyteller is shown it: as the players see it, once annotated and rendered. */
export function shown(row: Attachment | null): string | null {
  return row ? (row.shownUrl ?? row.url) : null;
}

/** Whether a picture as it is shown (shown) is a players' copy covered in fog. */
export function covered(row: Attachment | null): boolean {
  return row?.fogCovered === true;
}

/** Whether a picture as it is shown (shown) is a players' copy with fog on it anywhere. */
export function fogActiveOf(row: Attachment | null): boolean {
  return row?.fogActive === true;
}

/** The holder's cover among its attachments, or null for none. */
export function coverOf(rows: Attachment[]): Attachment | null {
  return rows.find((row) => isPicture(row) && row.isCover) ?? null;
}

/**
 * The pictures behind a pill's picture, for its full-size preview
 * (PillPicturePreview): its link's for this scene and the element's own,
 * each marked with which. The group the pill's picture comes from leads:
 * the link's while it has a cover of its own, which is the one the pill
 * shows, else the element's. Each group has its cover first, then the
 * order the holder lists them in; each picture as the storyteller is shown
 * it.
 */
export async function readPillPictures(
  idSceneElement: number | null | undefined,
  idElement: number,
): Promise<PillPicture[]> {
  const scene =
    idSceneElement == null ? [] : await sa_listAttachments("SCENE_ELEMENT", idSceneElement);
  const element = await sa_listAttachments("ELEMENT", idElement);
  const group = (rows: Attachment[], source: PillPictureSource): PillPicture[] =>
    rows
      .filter(isPicture)
      .sort((a, b) => Number(b.isCover) - Number(a.isCover))
      .map((row) => ({
        idAttachment: row.idAttachment,
        url: shown(row)!,
        label: attachmentLabel(row),
        isCover: row.isCover,
        fogCovered: covered(row),
        fogActive: fogActiveOf(row),
        source,
      }));
  const [ownGroup, otherGroup] = coverOf(scene)
    ? [group(scene, "SCENE"), group(element, "ELEMENT")]
    : [group(element, "ELEMENT"), group(scene, "SCENE")];
  return [...ownGroup, ...otherGroup];
}
