"use client";

import { useState } from "react";
import { Badge, Box, Button, chakra, HStack, Image, Link, Spacer, Text } from "@chakra-ui/react";
import { FileText, Link as LinkIcon, Music } from "lucide-react";
import type { PictureState } from "@/lib/annotations";
import { isAudio, isPdf, type Attachment } from "@/lib/attachments";
import { AnnotationControls } from "@/components/annotations/annotation-controls";
import { AttachmentCoverButton } from "./attachment-cover-button";
import { AttachmentFileNamePopover } from "./attachment-file-name-popover";
import { AttachmentPreview } from "./attachment-preview";
import { AttachmentRemoveButton } from "./attachment-remove-button";
import { AttachmentResourceBoxes, type ResourceState } from "./attachment-resource-boxes";
import { AttachmentTagsPopover } from "./attachment-tags-popover";

type Props = {
  row: Attachment;
  /** How the row is named to a screen reader and in each button's label. */
  label: string;
  /** What fills the frame when the row has no url yet. */
  placeholder: string;
  /** False on a create form, where there is no object to be the cover of. */
  canTag: boolean;
  onRetry: () => void;
  onRemove: () => void;
  onCoverChange: (isCover: boolean) => Promise<boolean>;
  onTagsChange: (tags: string[]) => Promise<boolean>;
  /**
   * Renames a finished upload, resolving false on a refusal: its name on the
   * band then opens a popover to change it (AttachmentFileNamePopover).
   * Absent, or for a typed link, the name only shows.
   */
  onFileNameChange?: (fileName: string) => Promise<boolean>;
  /**
   * Makes the file one of the story's resources, or not, and says whether
   * the players see it, resolving false on a refusal: the card then carries
   * the two boxes (AttachmentResourceBoxes). Absent, it has none.
   */
  onResourceChange?: (resource: ResourceState) => Promise<boolean>;
  /** The trashcan only takes the picture off this holder, named; see AttachmentRemoveButton. */
  removeDetachesFrom?: string;
  /**
   * The card offers the picture's annotation controls (AnnotationControls),
   * for a finished file the app uploaded, and is told as it is annotated or
   * no longer is. Absent, there are none.
   */
  onAnnotatedChange?: (annotated: boolean) => void;
  /** The picture read back by its annotation controls; see AnnotationControls. */
  onPictureChange?: (picture: PictureState) => void;
};

/** The address without its scheme: the band is narrow, and https:// says nothing. */
function shortAddress(url: string): string {
  return url.replace(/^https?:\/\//, "");
}

/**
 * One attachment in the field's grid: the picture as large as the frame
 * allows, whole rather than cropped, under a band carrying its address, then
 * the row's controls. The field owns the row and every handler; this only
 * draws it.
 *
 * A PDF is drawn as its first page (previewUrl), and pressing it opens the
 * PDF in a new tab rather than the picture's preview; it is never a cover,
 * and has no drawing on it, so it has neither button. An audio file is drawn
 * as a music mark in the same place, opening the file in a new tab, where
 * the browser plays it; it is never a cover and never drawn on, so it has
 * neither button. Every finished file carries the story resource boxes,
 * where the card is given their handler.
 */
export function AttachmentCard({
  row,
  label,
  placeholder,
  canTag,
  onRetry,
  onRemove,
  onCoverChange,
  onTagsChange,
  onFileNameChange,
  onResourceChange,
  removeDetachesFrom,
  onAnnotatedChange,
  onPictureChange,
}: Props) {
  const isReady = row.status === "READY";
  const pdf = isPdf(row);
  const audio = isAudio(row);
  const canAnnotate =
    onAnnotatedChange !== undefined && isReady && row.isUploaded && !pdf && !audio;
  const canCover = isReady && canTag && !pdf && !audio;
  // The address of a finished upload whose name may be changed: as with
  // tags, only once a holder has claimed it, since a create form's row has
  // no story to say who may.
  const renameUrl =
    onFileNameChange && canTag && isReady && row.isUploaded && row.url ? row.url : null;
  // The Cover button's own refusal, shown on the card it was pressed on. The
  // popover reports its refusals inside itself.
  const [coverError, setCoverError] = useState<string | null>(null);

  async function toggleCover() {
    setCoverError(null);
    if (!(await onCoverChange(!row.isCover))) {
      setCoverError("The cover could not be changed. Please try again.");
    }
  }

  return (
    <Box
      role="listitem"
      borderWidth="1px"
      rounded="md"
      overflow="hidden"
      display="flex"
      flexDirection="column"
    >
      <Box position="relative" h="40" bg="bg.muted">
        {pdf && row.url ? (
          // A PDF is read in the browser's own viewer, in a new tab; its
          // frame shows its first page, or says what it is without one.
          <chakra.a
            href={row.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${label}`}
            display="block"
            w="full"
            h="full"
          >
            {row.previewUrl ? (
              <Image src={row.previewUrl} alt="" w="full" h="full" objectFit="contain" />
            ) : (
              <Box
                h="full"
                display="flex"
                alignItems="center"
                justifyContent="center"
                color="fg.muted"
              >
                <FileText size={40} aria-hidden />
              </Box>
            )}
            <Badge position="absolute" bottom="2" right="2" variant="solid" colorPalette="gray">
              PDF
            </Badge>
          </chakra.a>
        ) : audio && row.url ? (
          // An audio file has no picture to show: its frame says what it is,
          // and pressing it opens the file in a new tab to listen to.
          <chakra.a
            href={row.url}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${label}`}
            h="full"
            display="flex"
            alignItems="center"
            justifyContent="center"
            color="fg.muted"
          >
            <Music size={40} aria-hidden />
          </chakra.a>
        ) : row.url ? (
          // Shown whole at the largest size that fits (contain, not cover: a
          // map or a handout is no use with its edges cut off), and pressing
          // it opens the picture full size; an annotated one as the players
          // see it (shownUrl), saying so when they see none of it.
          <AttachmentPreview
            url={row.shownUrl ?? row.url}
            label={label}
            tags={row.tags}
            isCover={row.isCover}
            fogCovered={row.fogCovered === true}
            fogActive={row.fogActive === true}
            // Editable where the card's own tags button and name are.
            editTags={canTag ? { canCover, onTagsChange, onCoverChange } : undefined}
            editFileName={
              renameUrl !== null && onFileNameChange
                ? { fileName: row.fileName, onFileNameChange }
                : undefined
            }
            // The card is only ever drawn for the attachment's storyteller.
            info={{ createdAt: row.createdAt, byteSize: row.byteSize }}
          />
        ) : (
          <Box h="full" display="flex" alignItems="center" justifyContent="center">
            <Text fontSize="xs" color="fg.muted">
              {placeholder}
            </Text>
          </Box>
        )}
        {/* blackAlpha and white rather than theme tokens: the band sits over
            an arbitrary picture, so it has to read the same over light and
            dark ones in every theme. */}
        <HStack
          position="absolute"
          top="0"
          insetX="0"
          gap="1.5"
          px="2"
          py="1"
          bg="blackAlpha.700"
          color="white"
          fontSize="xs"
        >
          {renameUrl !== null && onFileNameChange ? (
            // An upload's name opens its rename popover, so the file is
            // opened from the link icon in front of it instead.
            <>
              <Link
                href={renameUrl}
                target="_blank"
                rel="noreferrer"
                color="white"
                flexShrink={0}
                aria-label={`Open ${label} in a new tab`}
              >
                <LinkIcon size={12} />
              </Link>
              <AttachmentFileNamePopover
                shown={row.fileName ?? shortAddress(renameUrl)}
                fileName={row.fileName}
                label={label}
                onFileNameChange={onFileNameChange}
              />
            </>
          ) : (
            <>
              <LinkIcon size={12} />
              {row.url ? (
                <Link
                  href={row.url}
                  target="_blank"
                  rel="noreferrer"
                  color="white"
                  truncate
                  minW="0"
                  title={row.url}
                >
                  {/* An upload's address is a Blob key nobody chose; the name
                      of the file it came from is what the storyteller knows
                      it by. */}
                  {row.fileName ?? shortAddress(row.url)}
                </Link>
              ) : (
                <Text truncate minW="0">
                  {row.fileName ?? label}
                </Text>
              )}
            </>
          )}
        </HStack>
      </Box>

      {row.status === "ERROR" && (
        <Text fontSize="xs" color="fg.error" px="2" pt="2">
          That file could not be uploaded.
        </Text>
      )}
      {coverError && (
        <Text fontSize="xs" color="fg.error" px="2" pt="2">
          {coverError}
        </Text>
      )}

      <HStack gap="1" p="2">
        {canTag && (
          <AttachmentTagsPopover
            label={label}
            tags={row.tags}
            isCover={row.isCover}
            canCover={canCover}
            onTagsChange={onTagsChange}
            onCoverChange={onCoverChange}
          />
        )}
        {canCover && (
          <AttachmentCoverButton
            label={label}
            isCover={row.isCover}
            onToggle={() => void toggleCover()}
          />
        )}
        {row.status === "ERROR" && (
          <Button size="xs" type="button" aria-label={`Retry ${label}`} onClick={onRetry}>
            Retry
          </Button>
        )}
        {canAnnotate && (
          <AnnotationControls
            idAttachment={row.idAttachment}
            label={label}
            isAnnotated={row.drawing?.isActive === true}
            onAnnotatedChange={onAnnotatedChange}
            onPictureChange={onPictureChange}
          />
        )}
        <Spacer />
        <AttachmentRemoveButton
          label={label}
          isUploaded={row.isUploaded}
          isCover={row.isCover}
          onRemove={onRemove}
          detachesFrom={removeDetachesFrom}
          hasDrawing={Boolean(row.drawing)}
        />
      </HStack>
      {/* As with tags, only once a holder has claimed the file, since a
          create form's row has no story to list it in. */}
      {onResourceChange && canTag && isReady && (
        <AttachmentResourceBoxes
          label={label}
          storyResource={row.storyResource === true}
          sharedWithPlayers={row.sharedWithPlayers === true}
          onChange={onResourceChange}
        />
      )}
    </Box>
  );
}
