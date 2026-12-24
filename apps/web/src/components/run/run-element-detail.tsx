"use client";

import { useState, type ReactNode } from "react";
import {
  Badge,
  DataList,
  Grid,
  Heading,
  HStack,
  Link,
  Portal,
  Stack,
  Text,
  Tooltip,
} from "@chakra-ui/react";
import { ExternalLink } from "lucide-react";
import type { ElementLink } from "@/lib/scene-elements";
import { isWebUrl } from "@/lib/elements";
import { ELEMENT_KIND_LABELS, isElementKind } from "@/lib/elements";
import { AUDIO_MODE_LABELS } from "@/lib/audio";
import { elementTagSchema } from "@/lib/element-schemas";
import type { PictureState } from "@/lib/annotations";
import type { ElementDetail } from "@/lib/run";
import type { StatusOption } from "@/lib/status";
import { StatusPill } from "@/components/status/status-pill";
import { sa_setElementTags } from "@/components/elements/actions";
import { toaster } from "@/components/ui/toaster";
import { TagsPopover } from "@/components/popovers/tags-popover";
import { ElementAudioField } from "@/components/uploads/element-audio-field";
import { Fold } from "@/components/stat-blocks/fold";
import { RunElementPictures, RunPicturesButton } from "./run-pictures";
import { partBadgeProps, tagList } from "./run-detail-parts";

/**
 * An element's own rows, as both info popovers at the table list them: the
 * pill's in the play space and the library's. A STORY pill the width of the
 * rows heads them (partBadgeProps), dividing them from the scene card above
 * where there is one, as that card's SCENE pill names it. Under it the
 * status is a StatusPill, as the scene's is on its card, which the
 * storyteller can move; the move is reported so the popover holding it
 * keeps up. The element's kind is a pill in the middle of that line, and at
 * its end, as at the end of the scene card's, a
 * thumbnail of the element's cover, or a placeholder for none, opens the
 * element's own pictures in a popover (RunPicturesButton,
 * RunElementPictures): its pictures, the cover first, each with its star,
 * tags, fog controls and trashcan, and the ways to add more. Each change of
 * the cover there is reported, annotated or not, so the thumbnail and the
 * pill keep up. The Tags row lists the element's tags with the tags
 * editor beside them (TagsPopover), always there so a first tag can be
 * added; a change is saved whole (sa_setElementTags) and reported the same
 * way. An Audio element has two rows more, after its title: how it plays,
 * and its audio file (ElementAudioField), which is changed from there at
 * once, as its pictures are, and reported so the pills play the new file;
 * no other kind has either. The description, the notes and the private notes
 * follow the rows, each behind a line of its own that closes it (TextFold), as the
 * stat blocks and hands under them are; one with nothing written is left out.
 *
 * The stat blocks
 * are the panel's to draw under these rows, as the pill's or the library's
 * wants.
 */
export function ElementDetailRows({
  element,
  statusOptions,
  onStatusChange,
  idStory,
  idStoryScene,
  onImageChange,
  onTagsChange,
  onPictureCountChange,
  onAudioChange,
}: {
  element: ElementDetail;
  statusOptions: StatusOption[];
  onStatusChange: (status: string) => void;
  /** The element's tags have been saved from the Tags row's editor. */
  onTagsChange: (tags: string[]) => void;
  idStory: number;
  /** The scene the table is on, whose attachments the picker's Scene lists. */
  idStoryScene: number | null;
  /**
   * The element's picture has changed, or been annotated or no longer: its
   * address, or null for none, and the picture's annotation state.
   */
  onImageChange: (imageUrl: string | null, picture: PictureState | null) => void;
  /** How many pictures the element has of its own, once its pictures are opened and on each change. */
  onPictureCountChange?: (count: number) => void;
  /** An Audio element's file has changed in its row: the address it now plays, or null for none. */
  onAudioChange?: (url: string | null) => void;
}) {
  // The editor's handler: saved before it is shown, so a refusal needs
  // nothing put back; false tells the editor to say so.
  async function changeTags(tags: string[]): Promise<boolean> {
    try {
      const result = await sa_setElementTags(idStory, element.idElement, tags);
      if (result.ok) {
        onTagsChange(result.tags);
        return true;
      }
      toaster.create({ title: result.error, type: "error" });
      return false;
    } catch {
      return false;
    }
  }

  const rows: [string, ReactNode][] = [
    // First, the initial name: it is what the players know the element as,
    // and what its pill in the play space shows by default.
    ["Initial name", element.initialName],
    ["Name", always(element.name)],
    ["Title", element.title],
    ...audioRows(element, idStory, onAudioChange),
    [
      "Tags",
      <HStack key="tags" gap="1" minW="0">
        <Text as="span" color={element.tags.length > 0 ? undefined : "fg.subtle"}>
          {tagList(element.tags) ?? "No tags"}
        </Text>
        <TagsPopover
          label={element.name}
          tags={element.tags}
          tagSchema={elementTagSchema}
          onTagsChange={changeTags}
        />
      </HStack>,
    ],
    ["Link", linkCell(element)],
  ];
  // Named as the scene's card above is, so the two parts read apart: what
  // the element is in the story, and how it stands in this scene.
  return (
    <Stack gap="3">
      <Badge {...partBadgeProps} data-testid="element-panel-story">
        STORY
      </Badge>
      {/* The status at the start, the element's kind in the middle, under
          the STORY pill's word, and the pictures' thumbnail at the end: the
          two outer columns share the room alike, so the kind stays centred
          whatever the status says. */}
      <Grid templateColumns="1fr auto 1fr" alignItems="center" gap="2">
        <HStack>
          <StatusPill
            table="elements"
            id={element.idElement}
            status={element.status}
            options={statusOptions}
            canEdit
            onChanged={onStatusChange}
          />
        </HStack>
        <Badge size="xs" variant="outline" rounded="full">
          {isElementKind(element.kind) ? ELEMENT_KIND_LABELS[element.kind] : element.kind}
        </Badge>
        <HStack justify="flex-end">
          <RunPicturesButton
            label={`Pictures of ${element.name}`}
            url={element.imageUrl}
            // Read and set with imageUrl, so the two always speak of one picture.
            fogCovered={element.picture?.fogCovered === true}
            coverTestId="story-pictures-cover"
          >
            <RunElementPictures
              idStory={idStory}
              idStoryScene={idStoryScene}
              idElement={element.idElement}
              name={element.name}
              onCoverChange={onImageChange}
              onCountChange={onPictureCountChange}
            />
          </RunPicturesButton>
        </HStack>
      </Grid>
      <DetailSection rows={rows} />
      <TextFold title="Description" text={element.description} />
      <TextFold title="Notes" text={element.notes} />
      <TextFold title="Private notes" text={element.privateNotes} />
    </Stack>
  );
}

/**
 * A run of written text behind a line that names it and closes it, the fold
 * the panel's stat blocks and hands have (Fold): the element's description,
 * notes and private notes, and a link's private notes on its scene card. Open to
 * start, since it is there to be read. Nothing at all for no text.
 */
export function TextFold({ title, text }: { title: string; text: string | null }) {
  const [open, setOpen] = useState(true);
  if (!text) return null;
  return (
    <Fold open={open} onOpenChange={setOpen} summary={title}>
      {/* pre-wrap, so the text's own line breaks show. */}
      <Text textStyle="sm" whiteSpace="pre-wrap" pl="4">
        {text}
      </Text>
    </Fold>
  );
}

/** An Audio element's own rows, how it plays and its file; none for any other kind. */
function audioRows(
  element: ElementDetail,
  idStory: number,
  onAudioChange?: (url: string | null) => void,
): [string, ReactNode][] {
  if (element.kind !== "AUDIO") return [];
  return [
    ["Plays as", element.audioMode ? AUDIO_MODE_LABELS[element.audioMode] : null],
    [
      "Audio",
      <ElementAudioField
        key="audio"
        idElement={element.idElement}
        idStory={idStory}
        onChanged={(file) => onAudioChange?.(file?.url ?? null)}
      />,
    ],
  ];
}

/**
 * An external link as one row's value: the words for it, else the address,
 * opening in a new tab, with the address as the tooltip. An address that is
 * not a web address is shown as text, since the pill offers no link for it.
 * Null, to leave the row out, for none.
 */
export function linkCell(link: ElementLink): ReactNode {
  if (!link.url) return null;
  if (!isWebUrl(link.url)) return link.url;
  return (
    <Link href={link.url} target="_blank" rel="noopener noreferrer" title={link.url}>
      {link.urlText || link.url}
      <ExternalLink size={14} />
    </Link>
  );
}

// The name is always listed, a dash for none, so the storyteller sees it is
// still to write; the rest only when there is something to say.
function always(value: string | null): ReactNode {
  return value ? (
    value
  ) : (
    <Text as="span" color="fg.subtle">
      —
    </Text>
  );
}

/**
 * Label / value rows under an optional heading, with an optional control at
 * the heading's far end; a row with nothing to say is left out. The heading
 * can carry something beside it, such as a status pill, and a tooltip
 * (`hint`), and anything given as children is drawn after the rows.
 */
export function DetailSection({
  title,
  beside,
  hint,
  action,
  rows,
  children,
}: {
  title?: string;
  /** Drawn right after the heading, on its line: the scene status pill. */
  beside?: ReactNode;
  /** A tooltip over the heading, for a fact about the section: when it was added. */
  hint?: ReactNode;
  /** A control on the heading's line, about the section as a whole. */
  action?: ReactNode;
  rows: [string, ReactNode][];
  /** Drawn after the rows: a picker opened in place, a row of pictures. */
  children?: ReactNode;
}) {
  const shown = rows.filter(([, value]) => value !== null && value !== "");
  // Focusable when it has a tooltip, so the keyboard reaches it too.
  const heading = (
    <Heading as="h3" size="xs" color="fg.muted" tabIndex={hint ? 0 : undefined}>
      {title}
    </Heading>
  );
  return (
    <Stack gap="2">
      {title && (
        <HStack justify="space-between" gap="2">
          <HStack gap="2" minW="0">
            {hint ? (
              <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
                <Tooltip.Trigger asChild>{heading}</Tooltip.Trigger>
                <Portal>
                  <Tooltip.Positioner>
                    <Tooltip.Content>{hint}</Tooltip.Content>
                  </Tooltip.Positioner>
                </Portal>
              </Tooltip.Root>
            ) : (
              heading
            )}
            {beside}
          </HStack>
          {action}
        </HStack>
      )}
      {shown.length > 0 && (
        <DataList.Root orientation="horizontal" size="sm" gap="2">
          {shown.map(([name, value]) => (
            <DataList.Item key={name} alignItems="flex-start">
              <DataList.ItemLabel minW="24">{name}</DataList.ItemLabel>
              {/* pre-wrap, so a description's or notes' own line breaks show. */}
              <DataList.ItemValue whiteSpace="pre-wrap" alignItems="center">
                {value}
              </DataList.ItemValue>
            </DataList.Item>
          ))}
        </DataList.Root>
      )}
      {children}
    </Stack>
  );
}
