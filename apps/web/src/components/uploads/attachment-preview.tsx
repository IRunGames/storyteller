"use client";

import { useState, type ReactNode } from "react";
import {
  Badge,
  Box,
  chakra,
  CloseButton,
  Dialog,
  HStack,
  IconButton,
  Image,
  Portal,
  Tag,
  Text,
  Wrap,
} from "@chakra-ui/react";
import { ChevronLeft, ChevronRight, Star, Tag as TagIcon } from "lucide-react";
import { FogCoveredNote } from "@/components/annotations/fog-covered-note";
import { AttachmentFileNamePopover, type FileNameEdit } from "./attachment-file-name-popover";
import { AttachmentInfoPopover, type AttachmentInfo } from "./attachment-info-popover";
import { AttachmentTagsPopover } from "./attachment-tags-popover";
import { PreviewBarContext } from "./preview-bar-context";

/** One of the pictures a preview moves between (ContentProps.pictures). */
export type PreviewPicture = {
  /** Which it is among them: the same file may be there twice, as two holders' picture. */
  key: string;
  /** The picture as shown, its players' copy where that is what is seen. */
  url: string;
  /** What its thumbnail in the strip is called. */
  label: string;
  isCover: boolean;
  /**
   * Where it comes from, where the pictures come from more than one place,
   * as an element's pill has the scene's and the element's: on its
   * thumbnail, and as a large pill over the picture while it is shown.
   */
  badge?: string;
};

type ContentProps = {
  url: string;
  /** What the attachment is called: the heading at the top, the image's alt and the dialog's name. */
  label: string;
  tags: string[];
  isCover: boolean;
  /**
   * Given where the viewer may change the attachment, as its storyteller:
   * the tag icon beside the tags becomes the card's tags button, so they are
   * edited from here too. The field's own handlers, as the card's are, so
   * the tags shown here and on the card change together. Without them the
   * tags are only shown.
   */
  editTags?: {
    canCover: boolean;
    onTagsChange: (tags: string[]) => Promise<boolean>;
    onCoverChange: (isCover: boolean) => Promise<boolean>;
  };
  /**
   * Given for a finished upload where the viewer is its storyteller, as the
   * card's own rename is: the name across the top becomes the button that
   * renames it (AttachmentFileNamePopover), with the list's own handler, so
   * the name here and where the preview was opened change together. Without
   * it the name only shows.
   */
  editFileName?: FileNameEdit;
  /**
   * Given where the viewer is the attachment's storyteller: a button at the
   * end of the foot, in the dialog's lower right corner, opens when the file
   * was added and how large it is (AttachmentInfoPopover). Without it there
   * is no button: the players are not told either.
   */
  info?: AttachmentInfo;
  /**
   * False for a picture shown as something else's, as an element's pill
   * shows the attachment it points at: the attachment's tags are not that
   * thing's, so the bar along the bottom is left out.
   */
  showTags?: boolean;
  /**
   * Given where the preview stands in a list, as the run page's library
   * shows its attachments: the up and down arrow keys move to the previous
   * and next picture, and this is told which way. Absent, the keys do
   * nothing.
   */
  onStep?: (direction: -1 | 1) => void;
  /**
   * Given where the picture is one of several, as an element's cover is one
   * of its pictures: the others are moved to with the buttons over the
   * picture's sides, the left and right arrow keys, or their thumbnails in a
   * strip along the bottom, the cover first and marked with a star, the one
   * shown marked as pressed. One picture alone has nothing to move to, so
   * neither the buttons nor the strip show. The caller swaps url and the
   * rest for the picture `current` names.
   */
  pictures?: {
    list: PreviewPicture[];
    current: string;
    onShow: (key: string) => void;
  };
  /**
   * Drawn over the picture's upper left corner: the run page's pin, which
   * puts the picture shown up for the players.
   */
  corner?: ReactNode;
  /**
   * Controls for the picture, at the start of the foot, before the tags: the
   * annotation controls, where the storyteller may draw on it, which draw
   * their fog switch there as a pill saying whether fog is on
   * (PreviewBarContext), the pencil after it. Mounted only while the preview
   * is open, so controls that look the picture up do so as it opens.
   */
  actions?: ReactNode;
  /**
   * The picture is a players' copy that shows nothing of it, fogged whole
   * (PictureState.fogCovered): the thumbnail and the full-size preview both
   * say so (FogCoveredNote).
   */
  fogCovered?: boolean;
  /**
   * The picture is a players' copy with fog on it somewhere
   * (PictureState.fogActive): the full-size preview's bottom bar marks it
   * "FOG OF WAR ACTIVE" at its start, and the thumbnail says nothing of it.
   * Left to the controls where there are any, since their fog switch says
   * whether fog is on in the same place. Given by the storyteller's reads
   * only.
   */
  fogActive?: boolean;
};

type Props = ContentProps;

/**
 * An attachment's picture on its card, which opens it full size when
 * pressed: a dialog as wide and tall as the image itself, held inside the
 * viewport, with the file's name across the top and the tags along the
 * bottom (AttachmentPreviewDialog).
 *
 * A centred dialog rather than a popover anchored to the card: the card is
 * small and may sit anywhere on the page, and a popover attached to it has
 * nowhere to put a large picture without running off the screen.
 */
export function AttachmentPreview({ url, label, fogCovered, fogActive, ...rest }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <AttachmentPreviewButton
        url={url}
        label={label}
        fogCovered={fogCovered}
        onOpen={() => setOpen(true)}
      />
      <AttachmentPreviewDialog
        open={open}
        onOpenChange={setOpen}
        url={url}
        label={label}
        fogCovered={fogCovered}
        fogActive={fogActive}
        {...rest}
      />
    </>
  );
}

/**
 * The picture as the button that opens its preview, so the whole frame is
 * the target. Its own name says what pressing it does; the image keeps its
 * alt. On its own for a list that keeps one preview dialog for every row,
 * as the run page's library does, so the arrow keys can move between them.
 */
export function AttachmentPreviewButton({
  url,
  label,
  fogCovered = false,
  fit = "contain",
  onOpen,
}: {
  url: string;
  label: string;
  /** The picture is a players' copy fogged whole; see ContentProps. */
  fogCovered?: boolean;
  /** Whole inside the frame, or cropped to fill it, as a portrait card's picture is. */
  fit?: "contain" | "cover";
  onOpen: () => void;
}) {
  return (
    // A button, and said to be one, so a form round the list (the
    // attachments field's) is not submitted by a press on the picture.
    // Positioned only to hold the note over a picture covered in fog.
    <chakra.button
      type="button"
      aria-label={`Preview ${label}`}
      position={fogCovered ? "relative" : undefined}
      w="full"
      h="full"
      cursor="zoom-in"
      display="block"
      onClick={onOpen}
    >
      <Image src={url} alt={label} w="full" h="full" objectFit={fit} />
      {fogCovered && <FogCoveredNote />}
    </chakra.button>
  );
}

/**
 * The preview itself, controlled, so a list can show one dialog for
 * whichever of its pictures is being looked at and swap the picture under
 * it as the arrow keys move. The picture's name heads it, the tags foot it.
 */
export function AttachmentPreviewDialog({
  open,
  onOpenChange,
  url,
  label,
  tags,
  isCover,
  editTags,
  editFileName,
  info,
  showTags = true,
  onStep,
  pictures,
  corner,
  actions,
  fogCovered = false,
  fogActive = false,
}: ContentProps & { open: boolean; onOpenChange: (open: boolean) => void }) {
  const shownActions = open ? actions : undefined;
  const strip = pictures && pictures.list.length > 1 ? pictures : null;
  // Round from the last to the first and back.
  function side(direction: -1 | 1) {
    if (!strip) return;
    const at = strip.list.findIndex((one) => one.key === strip.current);
    const count = strip.list.length;
    strip.onShow(strip.list[(at + direction + count) % count].key);
  }
  const badge = strip?.list.find((one) => one.key === strip.current)?.badge;
  const picture = (
    <Image
      src={url}
      alt={label}
      maxW="90vw"
      // Lower with the strip under it, so the whole dialog stays on screen.
      maxH={strip ? "68vh" : "80vh"}
      objectFit="contain"
      mx="auto"
    />
  );
  const framed = fogCovered ? (
    // Framed as tight as the picture, so the note is centered on it rather
    // than on the dialog.
    <Box position="relative" w="fit-content" mx="auto">
      {picture}
      <FogCoveredNote />
    </Box>
  ) : (
    picture
  );
  return (
    <Dialog.Root
      placement="center"
      open={open}
      onOpenChange={(details) => onOpenChange(details.open)}
    >
      <Portal>
        <Dialog.Backdrop />
        <Dialog.Positioner>
          {/* w and h auto, so the dialog takes the image's own size; the max
              sizes keep a large picture on screen, scaled down whole. The
              arrow keys are read here, where focus is held while the
              dialog is open, and kept from scrolling the page behind. */}
          <Dialog.Content
            w="auto"
            h="auto"
            maxW="90vw"
            overflow="hidden"
            onKeyDown={(event) => {
              // A dialog opened from the controls (the annotator) is drawn
              // in a portal, but its keys still bubble here through React:
              // the arrows pressed there are its own.
              if (!event.currentTarget.contains(event.target as Node)) return;
              if (onStep && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                event.preventDefault();
                onStep(event.key === "ArrowDown" ? 1 : -1);
              }
              // Left and right move the caret in a box being typed in, as
              // the file name's rename.
              if (
                strip &&
                (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
                !isTyping(event.target)
              ) {
                event.preventDefault();
                side(event.key === "ArrowRight" ? 1 : -1);
              }
            }}
          >
            {/* The name across the top, with room kept on the right for the
                close button that floats over the corner. */}
            <Dialog.Header px="4" py="3" pe="12" borderBottomWidth="1px">
              {editFileName ? (
                // The title stays the name alone, for the dialog's own name;
                // what shows is the button, which a screen reader hears as
                // Rename and the name.
                <>
                  <Dialog.Title srOnly>{label}</Dialog.Title>
                  <Box minW="0" fontSize="sm" fontWeight="semibold">
                    <AttachmentFileNamePopover
                      shown={label}
                      fileName={editFileName.fileName}
                      label={label}
                      onFileNameChange={editFileName.onFileNameChange}
                      // In the dialog, which makes the page behind it inert.
                      portalled={false}
                    />
                  </Box>
                </>
              ) : (
                <Dialog.Title fontSize="sm" fontWeight="semibold" truncate>
                  {label}
                </Dialog.Title>
              )}
            </Dialog.Header>
            {strip || corner ? (
              <Box position="relative">
                {framed}
                {strip && (
                  <>
                    <SideButton side="start" label="Previous picture" onClick={() => side(-1)} />
                    <SideButton side="end" label="Next picture" onClick={() => side(1)} />
                  </>
                )}
                {corner && (
                  <Box position="absolute" top="2" insetStart="2">
                    {corner}
                  </Box>
                )}
                {/* On the cards' dark band, as the buttons over the picture are. */}
                {badge && (
                  <Badge
                    data-testid="preview-source"
                    position="absolute"
                    top="2"
                    insetEnd="2"
                    size="lg"
                    rounded="full"
                    px="3"
                    letterSpacing="wider"
                    bg="blackAlpha.700"
                    color="white"
                  >
                    {badge}
                  </Badge>
                )}
              </Box>
            ) : (
              framed
            )}
            {strip && (
              <PictureStrip list={strip.list} current={strip.current} onShow={strip.onShow} />
            )}
            {(showTags || shownActions || fogActive || info) && (
              <HStack
                data-testid="preview-foot"
                gap="2"
                px="4"
                py="3"
                borderTopWidth="1px"
                align="center"
              >
                {shownActions ? (
                  <PreviewBarContext.Provider value={true}>
                    {shownActions}
                  </PreviewBarContext.Provider>
                ) : (
                  fogActive && (
                    <Badge
                      variant="subtle"
                      colorPalette="blue"
                      rounded="full"
                      px="3"
                      flexShrink="0"
                    >
                      FOG OF WAR ACTIVE
                    </Badge>
                  )
                )}
                {showTags && (
                  <>
                    {editTags ? (
                      <AttachmentTagsPopover
                        label={label}
                        tags={tags}
                        isCover={isCover}
                        canCover={editTags.canCover}
                        onTagsChange={editTags.onTagsChange}
                        onCoverChange={editTags.onCoverChange}
                        // In the dialog, which makes the page behind it inert.
                        portalled={false}
                      />
                    ) : (
                      <Box color="fg.muted" flexShrink={0}>
                        <TagIcon size={16} />
                      </Box>
                    )}
                    {isCover || tags.length > 0 ? (
                      <Wrap gap="2" role="list" aria-label="Tags">
                        {isCover && (
                          <Tag.Root role="listitem" colorPalette="yellow" variant="solid">
                            <Tag.StartElement>
                              <Star fill="currentColor" />
                            </Tag.StartElement>
                            <Tag.Label>Cover</Tag.Label>
                          </Tag.Root>
                        )}
                        {tags.map((tag) => (
                          <Tag.Root role="listitem" key={tag}>
                            <Tag.Label>{tag}</Tag.Label>
                          </Tag.Root>
                        ))}
                      </Wrap>
                    ) : (
                      <Text fontSize="sm" color="fg.muted">
                        No tags
                      </Text>
                    )}
                  </>
                )}
                {info && (
                  // Pushed to the end of the foot whatever comes before it.
                  <Box ms="auto" flexShrink="0">
                    <AttachmentInfoPopover
                      label={label}
                      info={info}
                      // In the dialog, which makes the page behind it inert.
                      portalled={false}
                    />
                  </Box>
                )}
              </HStack>
            )}
            <Dialog.CloseTrigger asChild>
              {/* Over the picture, so it carries the cards' dark band rather
                  than a theme colour that might vanish into the image. */}
              <CloseButton
                size="sm"
                aria-label="Close preview"
                bg="blackAlpha.700"
                color="white"
                _hover={{ bg: "blackAlpha.800" }}
              />
            </Dialog.CloseTrigger>
          </Dialog.Content>
        </Dialog.Positioner>
      </Portal>
    </Dialog.Root>
  );
}

/** Whether a key is pressed in a box being typed in, where the arrows are the caret's. */
function isTyping(target: EventTarget): boolean {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.isContentEditable)
  );
}

/**
 * A button over one side of the picture, moving to the picture before or
 * after it. On the cards' dark band, as the close button is, since it sits
 * on the picture.
 */
function SideButton({
  side,
  label,
  onClick,
}: {
  side: "start" | "end";
  label: string;
  onClick: () => void;
}) {
  return (
    <IconButton
      aria-label={label}
      size="sm"
      rounded="full"
      position="absolute"
      top="50%"
      transform="translateY(-50%)"
      insetStart={side === "start" ? "2" : undefined}
      insetEnd={side === "end" ? "2" : undefined}
      bg="blackAlpha.700"
      color="white"
      _hover={{ bg: "blackAlpha.800" }}
      onClick={onClick}
    >
      {side === "start" ? <ChevronLeft /> : <ChevronRight />}
    </IconButton>
  );
}

/**
 * The pictures as thumbnails along the bottom, each pressed to show it: the
 * one shown is pressed and outlined, the cover carries a star in its corner,
 * and where they come from is along its foot when that is given. Scrolled
 * sideways when there are more than fit, centred when they fit.
 */
function PictureStrip({
  list,
  current,
  onShow,
}: {
  list: PreviewPicture[];
  current: string;
  onShow: (key: string) => void;
}) {
  return (
    <Box borderTopWidth="1px" overflowX="auto">
      <HStack role="group" aria-label="Pictures" gap="2" px="4" py="2" w="max-content" mx="auto">
        {list.map((one) => {
          const shown = one.key === current;
          return (
            <chakra.button
              key={one.key}
              type="button"
              aria-label={`Show ${one.label}`}
              aria-pressed={shown}
              position="relative"
              flexShrink="0"
              boxSize="14"
              rounded="sm"
              overflow="hidden"
              borderWidth="2px"
              borderColor={shown ? "colorPalette.solid" : "transparent"}
              opacity={shown ? 1 : 0.7}
              _hover={{ opacity: 1 }}
              onClick={() => onShow(one.key)}
            >
              <Image src={one.url} alt="" w="full" h="full" objectFit="cover" />
              {one.isCover && (
                <Box
                  data-testid="strip-cover"
                  position="absolute"
                  top="0.5"
                  insetEnd="0.5"
                  rounded="full"
                  p="0.5"
                  bg="yellow.solid"
                  color="yellow.contrast"
                >
                  <Star size={10} fill="currentColor" />
                </Box>
              )}
              {one.badge && (
                <Text
                  data-testid="strip-source"
                  position="absolute"
                  insetX="0"
                  bottom="0"
                  bg="blackAlpha.700"
                  color="white"
                  fontSize="2xs"
                  fontWeight="semibold"
                  lineHeight="short"
                  textAlign="center"
                  truncate
                >
                  {one.badge}
                </Text>
              )}
            </chakra.button>
          );
        })}
      </HStack>
    </Box>
  );
}
