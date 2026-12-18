"use client";

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import {
  Badge,
  Box,
  Heading,
  HStack,
  IconButton,
  Portal,
  Stack,
  Text,
  Tooltip,
  chakra,
} from "@chakra-ui/react";
import { ChevronDown, ChevronRight, Maximize2, Minimize2 } from "lucide-react";
import { formatSceneLength } from "@/lib/scenes";
import type { StatusOption } from "@/lib/status";
import type { StoryboardScene } from "@/lib/storyboard";
import { SceneTextPopover } from "@/components/play/scene-text-popover";
import { SceneElementsPanel } from "@/components/storyboard/scene-elements-panel";
import { CoverBackdrop } from "@/components/covers/cover-backdrop";
import { cssUrlValue } from "@/lib/stories";
import { AttachmentPreview } from "@/components/uploads/attachment-preview";
import { IntroBadge } from "@/components/storyboard/intro-badge";

type Props = {
  idStory: number;
  scene: StoryboardScene;
  /** The story_scenes workflow, for the status as a word on the card. */
  statusOptions: StatusOption[];
  /** The viewer tells the story: the card gets a pencil to change its words. */
  canEdit: boolean;
  /**
   * Drawn in the head under the status line, for a card whose host has
   * something to say about it (the intro's recap marks a scene the players
   * cannot see yet). The storyboard passes none, and the card is then drawn
   * as it always was.
   */
  notice?: ReactNode;
  /**
   * Two rem wider than the board's card, for the intro recap. A stack in the
   * Elements panel is 22rem, which is all of the board's card inside its
   * padding, so the panel's own scrollbar, once the stacks are taller than
   * the panel, leaves the stack wider than what is left and the panel
   * scrolls sideways. The extra width is room for that scrollbar.
   */
  roomy?: boolean;
};

// The least height of the face: square at its usual width, and kept when
// the card is widened, so widening gives the scene's words longer lines,
// not a taller picture. A scene with more words than fit makes its card
// taller rather than cutting them short.
const FACE_HEIGHT = { base: "80vw", md: "24rem" } as const;

/**
 * One scene on the storyboard: the story card (stories/story-card.tsx) made
 * larger, with the scene's picture behind it and the same scrim and white
 * text over that. Under the title, which finished scene of its sitting
 * this was and how long it ran, for a scene that has been finished; the
 * status as a word for every scene, since on the storyteller's board a
 * scene may be anything.
 *
 * The head is two lines. The first has the picture's thumbnail, for a
 * scene with one, as an element's pill has, which opens the picture full
 * size (AttachmentPreview): under the scrim and the words the cover is
 * dimmed and partly hidden. The status follows it, and the buttons are at
 * the line's end. The title has the second line to itself.
 *
 * The scene's words are behind a Details line with a chevron, closed at
 * first: the description, and the table's notes under it when there are
 * any and the viewer is given them. The board is then a run of titles to
 * read across, and a scene's words are one touch away, in place; the card
 * goes nowhere. A scene with no words to show has no Details line.
 *
 * Elements is a line of the same kind, straight after Details. It shows
 * the scene as the players' table showed it (SceneElementsPanel) in place
 * under the line, and puts it away again; in the card
 * rather than a dialog over the board, so the stacks are read beside the
 * scenes around them and two scenes' can be open at once. The expand
 * button in the top corner widens the card to most of the viewport and
 * back, for a scene with many stacks or a long description; the face
 * keeps its height either way.
 *
 * For the storyteller a pencil before the expand button opens the table's
 * scene panel (SceneTextPopover) over the card with the title, description,
 * notes and pictures, for a scene in any status, through the run page's
 * action (saver "run"), which takes a complete scene where the live-edit
 * page's refuses it: notes are
 * often written once a scene is done, and the board is where a finished
 * scene's name is read in the run of the story and found wanting. The face
 * then shows the words as saved, kept here rather than in the board's
 * lists: a card's words are its own, and the board never hands a card new
 * ones.
 *
 * A fixed width rather than a share of a grid: the cards sit in a
 * side-to-side scroller, so each has to know its own size. Square at the
 * least rather than the story card's four by three: the board has the
 * height of the page to spend, and a taller card gives the scene's words
 * more lines.
 * Most of the viewport wide on a phone, where one card at a time is what
 * fits, so the expand button is for wider screens.
 */
export function SceneCard({ idStory, scene, statusOptions, canEdit, notice, roomy }: Props) {
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const [showElements, setShowElements] = useState(false);
  const [words, setWords] = useState({
    title: scene.title,
    description: scene.description,
    notes: scene.notes,
  });
  // The cover follows the panel's Pictures as the words follow its fields.
  const [coverUrl, setCoverUrl] = useState(scene.imageUrl);
  const textId = useId();
  const hasDetails = Boolean(words.description || words.notes);
  const panelId = useId();
  const article = useRef<HTMLDivElement>(null);
  const status = statusOptions.find((option) => option.key === scene.status)?.label ?? scene.status;
  const played =
    scene.sceneNumber === null
      ? null
      : `Scene ${scene.sceneNumber}` +
        (scene.length === null ? "" : ` · ${formatSceneLength(scene.length)}`);
  const size = wide ? `Shrink ${words.title}` : `Expand ${words.title}`;

  function toggleWide() {
    setWide(!wide);
    // A card most of the viewport wide that starts in the middle of it runs
    // off the right edge, its shrink button with it: bring its start to the
    // board's edge so the whole card is seen. Once it is laid out wide, so
    // the scroll lands on the widened card. (jsdom has no scrollIntoView.)
    if (!wide) {
      requestAnimationFrame(() => {
        article.current?.scrollIntoView?.({
          behavior: "smooth",
          block: "nearest",
          inline: "start",
        });
      });
    }
  }

  return (
    // The article is the card, so a reader finds all of it under the
    // scene's name. alignSelf start so a lane's row or the
    // unplayed grid never stretches a card to its tallest neighbour.
    <Stack
      ref={article}
      as="article"
      aria-label={words.title}
      gap="0"
      overflow="hidden"
      rounded="xl"
      w={{ base: "80vw", md: wide ? "80vw" : roomy ? "26rem" : "24rem" }}
      flexShrink="0"
      alignSelf="start"
      _hover={{ boxShadow: "lg" }}
      transition="box-shadow 0.15s"
    >
      <Box position="relative" minH={FACE_HEIGHT} color="white">
        {/* The picture at the closed face's size, again and again down
            the card as it opens (TiledCover), under the story card's
            scrim: the title has to read on a bright picture, and the
            words and the stacks run through the darkened middle. */}
        <TiledCover url={coverUrl} />
        <CoverBackdrop url={null} scrim="deep-gradient" />

        <Stack position="relative" minH={FACE_HEIGHT} p="4" gap="2">
          {/* The head's first line: the picture's thumbnail and the status
              at the start, the buttons at the end; the title has the next
              line to itself, so a long one is not squeezed by them. */}
          <HStack justify="space-between" align="center" gap="2" minH="8">
            <HStack gap="2" align="center" minW="0">
              {/* No tags in its preview: the cover's tags are the
                  attachment's, not the scene's. */}
              {coverUrl && (
                <Box w="10" h="7" flexShrink="0" rounded="sm" overflow="hidden" bg="blackAlpha.500">
                  <AttachmentPreview
                    url={coverUrl}
                    label={words.title}
                    tags={[]}
                    isCover={false}
                    showTags={false}
                  />
                </Box>
              )}
              <Badge size="sm" variant="solid" colorPalette="gray">
                {status}
              </Badge>
              <IntroBadge kind={scene.kind} />
            </HStack>
            <HStack gap="1" flexShrink="0">
              {canEdit && (
                <SceneTextPopover
                  idStory={idStory}
                  idStoryScene={scene.idStoryScene}
                  title={words.title}
                  text={{ description: words.description, notes: words.notes }}
                  saver="run"
                  onSaved={(text, savedTitle) =>
                    setWords({ ...text, title: savedTitle ?? words.title })
                  }
                  editTitle
                  pictures={{
                    idStory,
                    idStoryScene: scene.idStoryScene,
                    onCoverChange: setCoverUrl,
                  }}
                  icon="pencil"
                  color="whiteAlpha.900"
                />
              )}
              <Tooltip.Root openDelay={200} positioning={{ placement: "top" }}>
                <Tooltip.Trigger asChild>
                  <IconButton
                    type="button"
                    aria-label={size}
                    aria-pressed={wide}
                    size="xs"
                    variant="ghost"
                    rounded="full"
                    color="whiteAlpha.900"
                    _hover={{ bg: "blackAlpha.500" }}
                    hideBelow="md"
                    onClick={toggleWide}
                  >
                    {wide ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                  </IconButton>
                </Tooltip.Trigger>
                <Portal>
                  <Tooltip.Positioner>
                    <Tooltip.Content>{size}</Tooltip.Content>
                  </Tooltip.Positioner>
                </Portal>
              </Tooltip.Root>
            </HStack>
          </HStack>
          {notice}
          <Stack gap="0">
            <Text as="h3" textStyle="xl" fontWeight="semibold">
              {words.title}
            </Text>
            {played && (
              <Text textStyle="xs" color="whiteAlpha.800">
                {played}
              </Text>
            )}
          </Stack>

          {hasDetails && (
            <SectionToggle open={open} controls={textId} onToggle={() => setOpen(!open)}>
              Details
            </SectionToggle>
          )}
          {hasDetails && open && (
            <Stack id={textId} gap="3" minH="0">
              {words.description && (
                <Text textStyle="sm" whiteSpace="pre-wrap" color="whiteAlpha.900">
                  {words.description}
                </Text>
              )}
              {words.notes && (
                <Stack gap="1">
                  <Heading size="xs" textTransform="uppercase" letterSpacing="wider">
                    Notes
                  </Heading>
                  <Text textStyle="sm" whiteSpace="pre-wrap" color="whiteAlpha.900">
                    {words.notes}
                  </Text>
                </Stack>
              )}
            </Stack>
          )}

          <SectionToggle
            open={showElements}
            controls={panelId}
            onToggle={() => setShowElements(!showElements)}
          >
            Elements
          </SectionToggle>
          {/* In place, under its line, as the words are under Details:
              rounded, since it is a surface of its own set in the face. */}
          {showElements && (
            <Box rounded="md" overflow="hidden">
              <SceneElementsPanel
                id={panelId}
                idStory={idStory}
                idStoryScene={scene.idStoryScene}
              />
            </Box>
          )}
        </Stack>
      </Box>
    </Stack>
  );
}

/**
 * The line that opens and closes a part of the card, Details or Elements:
 * a chevron and the part's name, across the card, so the two read as one
 * kind of thing. It names what it controls only while that is drawn.
 */
function SectionToggle({
  open,
  controls,
  onToggle,
  children,
}: {
  open: boolean;
  controls: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <chakra.button
      type="button"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      display="flex"
      alignItems="center"
      gap="1"
      w="full"
      py="1"
      textAlign="start"
      textStyle="sm"
      fontWeight="semibold"
      color="whiteAlpha.900"
      cursor="pointer"
      _hover={{ color: "white" }}
      onClick={onToggle}
    >
      {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
      {children}
    </chakra.button>
  );
}

/**
 * The card's picture, drawn at the size the closed face shows it and
 * repeated down the card as Details and Elements open it: a single picture
 * stretched to cover a taller card would grow and shift with every line
 * that opens, where this stays as it was and the same picture comes round
 * again below it. Each copy fills a tile of the face's least height, so the
 * tiles are counted from the card's own height as it changes; with no
 * picture only the grey behind them is drawn.
 */
function TiledCover({ url }: { url: string | null }) {
  const frame = useRef<HTMLDivElement>(null);
  const [tiles, setTiles] = useState(1);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const count = () => {
      const tile = node.firstElementChild?.getBoundingClientRect().height ?? 0;
      if (tile > 0) setTiles(Math.max(1, Math.ceil(node.getBoundingClientRect().height / tile)));
    };
    count();
    const observer = new ResizeObserver(count);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  return (
    <Box ref={frame} aria-hidden position="absolute" inset="0" overflow="hidden" bg="gray.700">
      {Array.from({ length: tiles }, (_, index) => (
        <Box
          key={index}
          data-testid={index === 0 ? "scene-cover" : undefined}
          h={FACE_HEIGHT}
          bgSize="cover"
          bgPos="center"
          style={url ? { backgroundImage: `url("${cssUrlValue(url)}")` } : undefined}
        />
      ))}
    </Box>
  );
}
