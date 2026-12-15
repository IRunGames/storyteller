"use client";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Badge, Box, HStack, Image, Menu, Portal, Stack, Text } from "@chakra-ui/react";
import {
  ChevronRight,
  FileText,
  Image as ImageIcon,
  Music,
  Pause,
  Play,
  Users,
} from "lucide-react";
import type { StoryResource } from "@/lib/attachments";
import { onStoryResourcesChanged } from "@/lib/story-resources-events";
import {
  AT_REST,
  AUDITION,
  AuditionControls,
  auditionTrack,
  type Audition,
} from "@/components/audio/audio-audition";
import {
  AudioPlayerProvider,
  useAudioPlayer,
  useTrackProgress,
} from "@/components/audio/audio-player";
import { WithTooltip } from "@/components/buttons/with-tooltip";
import { sa_listStoryResources } from "./actions";
import { StoryResourcesIcon } from "./story-resources-icon";

type Props = {
  idStory: number;
  /** The viewer tells the story: each resource the players see is marked so. */
  isStoryteller: boolean;
  /**
   * Bumped by a page that hears the story's resources changed elsewhere (the
   * play table, over the story's channel), to read the list again.
   */
  version?: number;
  /**
   * A table that plays an audio resource for everyone at it (the run table,
   * while what it plays reaches the table): pressing one hands it here, and
   * the menu closes. Absent, an audio resource plays on this device alone,
   * in the menu.
   */
  onPlayAudio?: (resource: StoryResource) => void;
};

/** The audio resource the menu is playing here, and where it stands. */
type Auditioned = { resource: StoryResource; audition: Audition };

/**
 * An audio resource's row where it plays on this device alone: pressing it
 * starts the file, or pauses it while it plays, and the menu stays open,
 * since the sound lasts only as long as the menu does. The press is the
 * click the browser waits for before it plays anything, so it unlocks the
 * menu's player first, inside the click.
 */
function AuditionItem({
  value,
  resource,
  auditioned,
  onAudition,
  children,
  ...rest
}: {
  value: string;
  resource: StoryResource;
  auditioned: Auditioned | null;
  onAudition: (next: Auditioned) => void;
  children: (playing: boolean) => ReactNode;
  // What the tooltip around the row hands its trigger (WithTooltip), passed
  // on to the item, which is that trigger.
} & Omit<Menu.ItemProps, "value" | "children" | "onSelect" | "closeOnSelect" | "resource">) {
  const { locked, unlock } = useAudioPlayer();
  const progress = useTrackProgress(AUDITION);
  const own = auditioned?.resource.idAttachment === resource.idAttachment ? auditioned : null;
  const playing = own !== null && progress?.playing === true;
  return (
    <Menu.Item
      {...rest}
      value={value}
      closeOnSelect={false}
      onSelect={() => {
        if (locked) unlock();
        const audition = own?.audition ?? AT_REST;
        // Where the player has it; the start for a file not yet played here.
        const position = own ? (progress?.position ?? audition.position) : 0;
        onAudition({
          resource,
          audition: playing
            ? { ...audition, startedAt: null, position }
            : { ...audition, startedAt: new Date().toISOString(), position },
        });
      }}
    >
      {children(playing)}
    </Menu.Item>
  );
}

/**
 * The story's resources, as the Resources entry of the story's menu
 * (StoryTitleMenu), whose submenu lists those the viewer may open
 * (sa_listStoryResources: every one for the storyteller, the shared ones
 * for a player or a guest). The submenu lists them by name, the whole name
 * in a tooltip where a long one is cut short, with a preview beside the
 * list of the one under the pointer or the keys (a PDF's first page, or a
 * picture itself), and choosing one opens it in a new tab. The entry stays
 * in the menu, disabled, while there are none for the viewer and until the
 * first reading arrives.
 *
 * An audio resource is played rather than opened. At a table that plays for
 * everyone (`onPlayAudio`) the press is handed to the table. Anywhere else
 * it plays on this device alone (AuditionItem), through a player of the
 * menu's own, apart from any table's, with play or pause and a volume in the
 * preview's place; it stops when the submenu closes, and the player goes
 * with the story's menu.
 *
 * Drawn inside the story's menu, which draws its entries only while it is
 * open, so the list is read each time that menu opens; again as the
 * submenu opens, when `version` moves, and when this page says it changed
 * one (onStoryResourcesChanged): a box pressed on a card, a PDF uploaded, a
 * resource renamed or removed.
 */
export function StoryResourcesSubmenu({ idStory, isStoryteller, version = 0, onPlayAudio }: Props) {
  // The submenu's own id, so each item's tooltip can share the id the menu
  // finds that item by (WithTooltip's triggerId).
  const menuId = useId();
  const [resources, setResources] = useState<StoryResource[]>([]);
  const [highlighted, setHighlighted] = useState<string | null>(null);
  // Previews that would not load, such as a typed link that is not a picture.
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  // The audio resource played here, on this device alone; null for none.
  const [auditioned, setAuditioned] = useState<Auditioned | null>(null);
  const tracks = useMemo(
    () => (auditioned ? [auditionTrack(auditioned.resource.url, auditioned.audition)] : []),
    [auditioned],
  );

  // Bumped to read the list again: as the submenu opens, and when this page
  // says it changed one.
  const [reads, setReads] = useState(0);
  const readAgain = () => setReads((count) => count + 1);

  useEffect(() => {
    let live = true;
    sa_listStoryResources(idStory)
      .then((rows) => {
        if (live) setResources(rows);
      })
      // Kept as it was: the next opening or change reads it again.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [idStory, version, reads]);
  useEffect(() => onStoryResourcesChanged(readAgain), []);

  const entry = (
    <>
      <StoryResourcesIcon />
      Resources
    </>
  );
  if (resources.length === 0) {
    return (
      <Menu.Item value="resources" disabled>
        {entry}
      </Menu.Item>
    );
  }
  const shown =
    resources.find((resource) => String(resource.idAttachment) === highlighted) ?? resources[0];
  const preview = shown.previewUrl && !broken.has(shown.previewUrl) ? shown.previewUrl : null;

  // What a row shows, whichever way it is pressed: what it is, in a slot of
  // one width so the names line up (the PDF badge its card wears, a picture,
  // or play and pause for audio), its name, and the players' mark. Its name
  // says it to a screen reader.
  const rowOf = (resource: StoryResource, playing = false) => (
    <>
      <Box as="span" aria-hidden w="8" flexShrink="0" display="flex" justifyContent="center">
        {resource.isPdf ? (
          <Badge size="sm" variant="solid" colorPalette="gray">
            PDF
          </Badge>
        ) : resource.isAudio ? (
          playing ? (
            <Pause size={18} />
          ) : (
            <Play size={18} />
          )
        ) : (
          <ImageIcon size={18} />
        )}
      </Box>
      <Text flex="1" minW="0" truncate>
        {resource.name}
      </Text>
      {isStoryteller && resource.sharedWithPlayers && (
        <Box as="span" color="fg.muted" flexShrink="0">
          <Users size={14} aria-label="Players see it" role="img" />
        </Box>
      )}
    </>
  );

  return (
    <AudioPlayerProvider tracks={tracks}>
      <Menu.Root
        id={menuId}
        positioning={{ placement: "right-start", gutter: 2 }}
        onOpenChange={(details) => {
          if (details.open) readAgain();
          else {
            setHighlighted(null);
            setAuditioned(null);
          }
        }}
        onHighlightChange={(details) => setHighlighted(details.highlightedValue)}
      >
        <Menu.TriggerItem>
          {entry}
          <Box as="span" ms="auto" display="inline-flex" aria-hidden>
            <ChevronRight />
          </Box>
        </Menu.TriggerItem>
        <Portal>
          <Menu.Positioner>
            <Menu.Content p="0" overflow="hidden">
              <HStack align="stretch" gap="0">
                <Box w="64" maxH="80" overflowY="auto" p="1">
                  {resources.map((resource) => {
                    const value = String(resource.idAttachment);
                    return (
                      // The whole name on hover, since a long one is cut short
                      // in the list. The tooltip takes the id the menu finds
                      // the item by (`${menuId}/${value}`), so the two agree.
                      <WithTooltip
                        key={resource.idAttachment}
                        tooltip={resource.name}
                        triggerId={`${menuId}/${value}`}
                      >
                        {!resource.isAudio ? (
                          <Menu.Item value={value} asChild>
                            <a href={resource.url} target="_blank" rel="noopener noreferrer">
                              {rowOf(resource)}
                            </a>
                          </Menu.Item>
                        ) : onPlayAudio ? (
                          <Menu.Item value={value} onSelect={() => onPlayAudio(resource)}>
                            {rowOf(resource)}
                          </Menu.Item>
                        ) : (
                          <AuditionItem
                            value={value}
                            resource={resource}
                            auditioned={auditioned}
                            onAudition={setAuditioned}
                          >
                            {(playing) => rowOf(resource, playing)}
                          </AuditionItem>
                        )}
                      </WithTooltip>
                    );
                  })}
                </Box>
                {/* The audio resource played here, with its play or pause and
                  its volume, for as long as one is: on a phone too, since
                  these are its only controls. */}
                {auditioned && (
                  <Stack w="44" p="2" gap="2" justify="center" borderStartWidth="1px" bg="bg.muted">
                    <HStack gap="1" color="fg.muted">
                      <Music size={16} aria-hidden />
                      <Text fontSize="xs" flex="1" minW="0" truncate>
                        {auditioned.resource.name}
                      </Text>
                    </HStack>
                    <AuditionControls
                      size="card"
                      audition={auditioned.audition}
                      onChange={(audition) =>
                        setAuditioned((current) => current && { ...current, audition })
                      }
                    />
                  </Stack>
                )}
                {/* The preview of the one under the pointer or the keys, the
                  first until then. Decoration: the item itself opens the
                  file. Left out on a phone, where the menu has no room, and
                  while an audio resource plays here. */}
                <Box
                  aria-hidden
                  display={auditioned ? "none" : { base: "none", sm: "flex" }}
                  w="44"
                  p="2"
                  alignItems="center"
                  justifyContent="center"
                  borderStartWidth="1px"
                  bg="bg.muted"
                >
                  {preview ? (
                    <Image
                      src={preview}
                      alt=""
                      maxW="full"
                      maxH="64"
                      objectFit="contain"
                      rounded="sm"
                      boxShadow="sm"
                      onError={() => setBroken((current) => new Set(current).add(preview))}
                    />
                  ) : (
                    <Box color="fg.muted">
                      {shown.isAudio ? <Music size={40} /> : <FileText size={40} />}
                    </Box>
                  )}
                </Box>
              </HStack>
            </Menu.Content>
          </Menu.Positioner>
        </Portal>
      </Menu.Root>
    </AudioPlayerProvider>
  );
}
