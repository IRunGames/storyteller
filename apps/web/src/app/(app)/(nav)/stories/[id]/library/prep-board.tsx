"use client";

import { StoryTitleMenu } from "@/components/stories/story-title-menu";

import { useEffect, useRef, useState } from "react";
import { useLatest } from "@/hooks/use-latest";
import { useRouter } from "next/navigation";
import { Badge, Box, Button, Flex, HStack, Stack } from "@chakra-ui/react";
import { Maximize, Upload } from "lucide-react";
import { formatDay } from "@/lib/dates";
import type { ElementKind, StoryElement } from "@/lib/elements";
import { newSessionTitle } from "@/lib/play";
import type { StoryScene } from "@/lib/scenes";
import { COVERS_FILTER } from "@/lib/attachments";
import type { StatusOption, StatusSearchValue } from "@/lib/status";
import { PREP_SESSIONS_PAGE_SIZE, type StoryCardData, type StorySession } from "@/lib/stories";
import { sa_createStorySession } from "@/components/stories/actions";
import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import { StorySessions } from "@/components/stories/story-sessions";
import { toaster } from "@/components/ui/toaster";
import {
  ELEMENT_COLUMNS,
  PREP_COLUMNS,
  type PrepColumnMode,
  type PrepColumnTitle,
} from "./prep-columns";
import { PrepAttachments } from "@/app/(app)/(nav)/stories/[id]/prep-attachments";
import { prepBoardPreferenceKey } from "@/lib/preference-keys";
import { readPrepBoardState, writePrepBoardState, type PrepBoardState } from "./prep-board-state";
import { PrepColumn } from "./prep-column";
import { RunAudioUploads } from "@/components/run/run-audio-uploads";
import { PrepCreateDialog, type PrepCreating } from "./prep-create-dialog";
import { PrepElements } from "./prep-elements";
import { PrepScenes } from "./prep-scenes";

type Props = {
  story: StoryCardData;
  /** The first page of the story's sessions; the Timeline fetches the rest. */
  sessions: StorySession[];
  /** The first page of the story's scenes; the column fetches the rest. */
  scenes: StoryScene[];
  /** The first page of the story's elements of each kind; each column fetches the rest. */
  elements: Record<ElementKind, StoryElement[]>;
  /**
   * How many rows each column holds in all, for the number beside its
   * heading. A column left out shows no count.
   */
  counts: Partial<Record<PrepColumnTitle, number>>;
  /** The story_sessions, story_scenes and elements workflows, for the status pills. */
  sessionStatusOptions: StatusOption[];
  sceneStatusOptions: StatusOption[];
  elementStatusOptions: StatusOption[];
};

// How long the board waits after the last change before saving it, so typing
// into a search box sends one save when the storyteller pauses rather than
// one per key.
const SAVE_DELAY_MS = 500;

// The Prep Work page's body: the story's library, laid out as columns that
// run off the right and the bottom of the viewport. The board owns every
// column's mode because the modes constrain each other: two columns at two
// thirds of the width would not fit, so expanding one puts any other back,
// and a hidden column's button lives above the board rather than in it.
// The modes and every column's search box and pills are kept in the
// storyteller's preferences, one entry per story (prep-board-state.ts), so
// the board comes back as it was left.
export function PrepBoard({
  story,
  sessions,
  scenes,
  elements,
  counts,
  sessionStatusOptions,
  sceneStatusOptions,
  elementStatusOptions,
}: Props) {
  const router = useRouter();
  const preferences = useUserPreferences();
  const preferenceKey = prepBoardPreferenceKey(story.idStory);

  // Which workflow each column's rows run through, for the status pills over
  // its search box. Every element column runs through the same one.
  const COLUMN_WORKFLOWS: Partial<Record<PrepColumnTitle, StatusOption[]>> = {
    Timeline: sessionStatusOptions,
    Scenes: sceneStatusOptions,
    Attachments: [COVERS_FILTER],
    ...Object.fromEntries(ELEMENT_COLUMNS.map((column) => [column.title, elementStatusOptions])),
  };

  // Read from the preferences once, when the board mounts. From then on the
  // board's own state is what the storyteller sees, and the preference only
  // follows it: a save the server refuses puts the old value back in the
  // provider's map, and driving the columns from that map would undo what
  // was just typed.
  const [initialState] = useState(() =>
    readPrepBoardState(preferences.get(preferenceKey), COLUMN_WORKFLOWS),
  );
  const [modes, setModes] = useState(initialState.modes);
  const [filters, setFilters] = useState(initialState.filters);
  function setFilter(title: PrepColumnTitle, filter: StatusSearchValue) {
    setFilters((current) => ({ ...current, [title]: filter }));
  }

  // Saves the board a moment after it last changed, and at once when the
  // storyteller leaves the page with a change still waiting. Compared as
  // JSON against what was last saved, so mounting saves nothing and a change
  // that is undone before the delay is up saves nothing either. The latest
  // value and the latest set() are read through refs because the unmount
  // cleanup is created once, on mount.
  const pending = useRef<{ json: string; value: ReturnType<typeof writePrepBoardState> } | null>(
    null,
  );
  const savedJson = useRef(JSON.stringify(writePrepBoardState(initialState, COLUMN_WORKFLOWS)));
  const save = useLatest(() => {
    if (!pending.current || pending.current.json === savedJson.current) return;
    savedJson.current = pending.current.json;
    void preferences.set(preferenceKey, pending.current.value);
  });
  useEffect(() => {
    const value = writePrepBoardState(
      { modes, filters } satisfies PrepBoardState,
      COLUMN_WORKFLOWS,
    );
    const json = JSON.stringify(value);
    pending.current = { json, value };
    if (json === savedJson.current) return;
    const timer = setTimeout(() => save.current(), SAVE_DELAY_MS);
    return () => clearTimeout(timer);
    // COLUMN_WORKFLOWS is rebuilt on every render from props that do not
    // change while the board is open; only the board's state is a reason to
    // save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modes, filters]);
  useEffect(() => () => save.current(), [save]);
  // The Attachments column's + opens the link input and dropzone at the top of
  // the column, over the cards, and closes them again.
  const [addingAttachments, setAddingAttachments] = useState(false);
  // The Audio column's + is an upload too: it opens the dropzone the
  // live-edit page's library has on its Audio tab (RunAudioUploads), where
  // each audio file dropped becomes an Audio element.
  const [addingAudio, setAddingAudio] = useState(false);
  // What the + of the Scenes or an element column has opened the dialog to
  // create, or null while it is shut.
  const [creating, setCreating] = useState<PrepCreating | null>(null);
  // Bumped for a column once something has been created in it, so it asks
  // the database again with whatever it is narrowed to; the counts come back
  // with the page through router.refresh().
  const [reloadKeys, setReloadKeys] = useState<Partial<Record<PrepColumnTitle, number>>>({});
  function created(title: PrepColumnTitle) {
    setCreating(null);
    setReloadKeys((current) => ({ ...current, [title]: (current[title] ?? 0) + 1 }));
    router.refresh();
  }
  // The Timeline's + makes the session straight away, titled with the
  // storyteller's own day as the Play button's new session is, and SUSPENDED
  // until it is resumed from Play (sa_createStorySession). The list puts it at
  // the top with its edit panel open, for anything more.
  const [createdSession, setCreatedSession] = useState<StorySession | null>(null);
  async function createSession() {
    try {
      const result = await sa_createStorySession(
        story.idStory,
        newSessionTitle(formatDay(new Date())),
      );
      if (!result.ok) {
        toaster.create({ title: result.error, type: "error" });
        return;
      }
      setCreatedSession(result.session);
      router.refresh();
    } catch {
      toaster.create({ title: "The session could not be made. Try again.", type: "error" });
    }
  }
  // Where that column's adding controls are drawn: an empty box above its
  // filters, there only while they are open. The controls themselves stay
  // part of the attachments field, which owns the rows they add to and the
  // uploads in flight; it draws them into this box through a portal. A
  // callback ref into state, so the field re-renders once the box exists.
  const [attachmentAdderSlot, setAttachmentAdderSlot] = useState<HTMLDivElement | null>(null);
  // The Attachments column loads its own rows in the browser, so the page has
  // no count to hand down for it; the column reports one once it has them,
  // and again as rows are added or deleted there. Null until then, which
  // shows no count rather than a wrong one.
  const [attachmentCount, setAttachmentCount] = useState<number | null>(null);
  const shownCounts: Partial<Record<PrepColumnTitle, number>> =
    attachmentCount === null ? counts : { ...counts, Attachments: attachmentCount };

  function setMode(title: PrepColumnTitle, mode: PrepColumnMode) {
    setModes((current) => {
      const next = { ...current, [title]: mode };
      if (mode === "expanded") {
        for (const column of PREP_COLUMNS) {
          if (column.title !== title && next[column.title] === "expanded") {
            next[column.title] = "normal";
          }
        }
      }
      return next;
    });
  }

  const hidden = PREP_COLUMNS.filter((column) => modes[column.title] === "hidden");
  const visible = PREP_COLUMNS.filter((column) => modes[column.title] !== "hidden");

  return (
    // data-scrolls-sideways: the columns run wider than the window and the
    // page itself scrolls sideways to reach them, so the nav layout grows
    // to the columns' width (its :has rule) and the menu bar and this
    // page's title row hold their place at the left while it does.
    <Stack data-scrolls-sideways flex="1" gap="4" py="6">
      {/* As on the Storyboard: the story's title as the page's heading, its
          caret opening the story's doors (StoryTitleMenu), and a pill after
          it naming the page. A hidden column's button sits on the same row,
          after the pill, and the row wraps when there are more than fit. */}
      <HStack
        position="sticky"
        left="0"
        w="100vw"
        maxW="full"
        gap="3"
        px="4"
        wrap="wrap"
        align="center"
      >
        <StoryTitleMenu idStory={story.idStory} title={story.title} isStoryteller={story.isOwner} />
        <Badge variant="solid" colorPalette="blue" flexShrink="0">
          Library (Game Prep)
        </Badge>

        {hidden.length > 0 && (
          <HStack gap="2" wrap="wrap">
            {hidden.map((column) => (
              <Button
                key={column.title}
                aria-label={`Show ${column.title}`}
                variant="outline"
                size="sm"
                onClick={() => setMode(column.title, "normal")}
              >
                <Maximize />
                {column.title}
              </Button>
            ))}
          </HStack>
        )}
      </HStack>

      {/* The columns keep their width, so the page scrolls sideways across
          them, and each one runs as tall as its rows, so it scrolls down
          past them too: one scrollbar each way, both the window's. */}
      <Flex flex="1" align="stretch">
        {visible.map((column, index) => {
          const mode = modes[column.title] as Exclude<PrepColumnMode, "hidden">;
          return (
            <PrepColumn
              key={column.title}
              title={column.title}
              singular={column.singular}
              count={shownCounts[column.title] ?? null}
              statusOptions={COLUMN_WORKFLOWS[column.title]}
              filterLabel={column.title === "Attachments" ? "Filter Attachments" : undefined}
              filter={filters[column.title]}
              onFilterChange={(filter) => setFilter(column.title, filter)}
              mode={mode}
              width={column.width}
              expandable={column.expandable}
              creatable={column.creatable}
              bordered={index > 0}
              creating={
                column.title === "Attachments"
                  ? addingAttachments
                  : column.title === "Audio"
                    ? addingAudio
                    : undefined
              }
              createIcon={
                column.title === "Attachments" || column.title === "Audio" ? <Upload /> : undefined
              }
              aboveFilters={
                column.title === "Attachments" && addingAttachments ? (
                  <Box ref={setAttachmentAdderSlot} data-testid="attachment-adder" />
                ) : column.title === "Audio" && column.creatable ? (
                  // Kept in place while the column is, open or shut, so a
                  // file still going up becomes its element all the same.
                  <RunAudioUploads
                    idStory={story.idStory}
                    showDropzone={addingAudio}
                    showProgress
                    onCreated={() => created("Audio")}
                  />
                ) : undefined
              }
              // Scenes are written on a page of their own, which comes back
              // here once saved. Creating rows is the next piece of work for
              // the element columns; their buttons are in place so the layout
              // is settled first.
              // Attachments add in place, at the top of their column; a scene
              // or an element is written in the dialog, which starts an
              // element as the kind of the column it was opened from.
              onCreate={() => {
                if (column.title === "Attachments") {
                  setAddingAttachments((open) => !open);
                } else if (column.title === "Audio") {
                  setAddingAudio((open) => !open);
                } else if (column.title === "Timeline") {
                  void createSession();
                } else if (column.title === "Scenes") {
                  setCreating({ type: "scene" });
                } else {
                  const elementColumn = ELEMENT_COLUMNS.find(
                    (candidate) => candidate.title === column.title,
                  );
                  if (elementColumn) setCreating({ type: "element", kind: elementColumn.kind });
                }
              }}
              onExpand={() => setMode(column.title, "expanded")}
              onShrink={() => setMode(column.title, "normal")}
              onHide={() => setMode(column.title, "hidden")}
            >
              {(filter) => {
                if (column.title === "Timeline") {
                  return (
                    <StorySessions
                      idStory={story.idStory}
                      initial={sessions}
                      pageSize={PREP_SESSIONS_PAGE_SIZE}
                      showPlayers
                      canManage={story.isOwner}
                      created={createdSession}
                      filter={filter.query}
                      shownStatuses={filter.statuses}
                      statusOptions={sessionStatusOptions}
                      canEditStatus={story.isOwner}
                      showTitles
                    />
                  );
                }
                if (column.title === "Scenes") {
                  return (
                    <PrepScenes
                      idStory={story.idStory}
                      initial={scenes}
                      reloadKey={reloadKeys.Scenes ?? 0}
                      filter={filter.query}
                      shownStatuses={filter.statuses}
                      statusOptions={sceneStatusOptions}
                      canEdit={story.isOwner}
                    />
                  );
                }
                if (column.title === "Attachments") {
                  return (
                    <PrepAttachments
                      idStory={story.idStory}
                      filter={filter.query}
                      showCovers={filter.statuses.includes(COVERS_FILTER.key)}
                      hideAudio
                      showAdd={addingAttachments}
                      addTarget={attachmentAdderSlot}
                      onCountChange={setAttachmentCount}
                    />
                  );
                }
                const elementColumn = ELEMENT_COLUMNS.find(
                  (candidate) => candidate.title === column.title,
                );
                if (!elementColumn) return null;
                return (
                  <PrepElements
                    idStory={story.idStory}
                    kind={elementColumn.kind}
                    initial={elements[elementColumn.kind]}
                    reloadKey={reloadKeys[elementColumn.title] ?? 0}
                    filter={filter.query}
                    shownStatuses={filter.statuses}
                    statusOptions={elementStatusOptions}
                    canEdit={story.isOwner}
                  />
                );
              }}
            </PrepColumn>
          );
        })}
      </Flex>

      <PrepCreateDialog
        idStory={story.idStory}
        creating={creating}
        onClose={() => setCreating(null)}
        onSceneCreated={() => created("Scenes")}
        onElementCreated={(kind) => {
          const elementColumn = ELEMENT_COLUMNS.find((candidate) => candidate.kind === kind);
          if (elementColumn) created(elementColumn.title);
        }}
      />
    </Stack>
  );
}
