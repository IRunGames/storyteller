"use client";

import { useEffect, useRef, useState } from "react";
import type { PictureUp } from "@/lib/scene-elements";
import { Box, Flex, HStack, Text } from "@chakra-ui/react";
import { BookOpen, ChartNoAxesColumn, RefreshCw } from "lucide-react";
import type { RunPlaySpace, RunScene, RunSession } from "@/lib/run";
import type { StatusOption } from "@/lib/status";
import { EMPTY_SCENE_TEXT, SCENE_KIND_INTRO } from "@/lib/scenes";
import { IntroRecap } from "@/components/storyboard/intro-recap";
import { SCENE_LOCKED_STATUS, SESSION_PLAYING_STATUSES, SESSION_STATUS } from "@/lib/status";
import { StatusPill } from "@/components/status/status-pill";
import { SceneSessionSelect } from "@/components/live/scene-session-select";
import type { StorySession } from "@/lib/stories";
import { sa_openRunPlaySpace } from "@/components/run/actions";
import { CopySceneElementsPopover } from "@/components/run/copy-scene-elements-popover";
import { useElementView } from "@/components/run/use-element-view";
import { useWideStacks } from "@/components/run/use-wide-stacks";
import { ElementViewSwitch } from "@/components/table-shell/element-view-switch";
import { SCENE_ELEMENT_VIEWS } from "@/lib/element-view";
import { SceneItemsProvider } from "@/components/table-shell/scene-items-context";
import { useSceneItems } from "@/components/table-shell/use-scene-items";
import { AudioPlayerProvider } from "@/components/audio/audio-player";
import { RunAudioProvider } from "@/components/run/run-audio-context";
import { useRunAudio } from "@/components/run/use-run-audio";
import { TableLibraryPanel } from "@/components/table-shell/table-library-panel";
import { TablePlaySpace, TableStacks } from "@/components/table-shell/table-play-space";
import { TableShell } from "@/components/table-shell/table-shell";
import { useTableChat } from "@/components/table-shell/use-table-chat";
import { useUserPreferences } from "@/components/preferences/user-preferences-provider";
import { RUN_SHOW_LIBRARY, RUN_SHOW_STATS } from "@/lib/preference-keys";
import { toaster } from "@/components/ui/toaster";
import { InactivityCheck } from "./inactivity-check";
import { PlayPanelToggle } from "@/components/play/play-panel-toggle";
import { SceneCompleteOverlay } from "@/components/table-shell/scene-state-overlay";
import { SceneTextPopover } from "@/components/play/scene-text-popover";
import { useStoryChannel } from "@/components/play/use-story-channel";
import { StoryPlayingBox } from "@/components/stories/story-playing-box";
import { RunStatsPane } from "./run-stats-pane";
import { RunLinkedScenes } from "./run-linked-scenes";
import { RunTableHeader } from "./run-table-header";
import { IconButtonWithTooltip } from "@/components/buttons/icon-button-with-tooltip";
import { glass } from "@/theme";

const LIBRARY_ID = "run-panel-library";
const STATS_ID = "run-panel-stats";

type Props = {
  idStory: number;
  /** The story being run, shown in the header. */
  title: string;
  /**
   * The story's cover, behind the play space while the table is on no scene
   * or on one without a cover of its own.
   */
  storyCoverUrl: string | null;
  /**
   * The first page of the story's sessions, for the list in the box the play
   * space shows while it is on no scene (StoryPlayingBox).
   */
  sessions: StorySession[];
  /** The session being played, or null when there is none. */
  session: RunSession | null;
  /** The scene the table opens on, and what the play space holds for it. */
  initialSpace: RunPlaySpace;
  /** The story_scenes workflow, for the scene selector's statuses. */
  sceneStatusOptions: StatusOption[];
  /** The story_sessions workflow, for the chip beside the session's title. */
  sessionStatusOptions: StatusOption[];
};

// The storyteller's table, /stories/[id]/run: the player's table (PlayTable)
// with the story's library down the left. It is a page and a component a
// player never loads, so that what only the storyteller may see lives
// there; the page proves the caller owns the story before drawing any of it.
//
// The play space opens with the scene the session is on and the elements
// brought into it (sa_openRunPlaySpace), in one stack per scene tag with the
// scene's cover behind them. A stack's + makes a new element filed under
// its tag, and the library's arrow links an element to the scene under the
// stack select's tag (TableLibraryPanel); both are saved, tag and all, so a
// reload puts each back in its stack. The scene selector in the header,
// beside the session and its status chip, moves the table to another scene,
// which replaces the play space with that scene's; the scene's status chip
// sits beside the selector. The session's chip is a menu too: pausing or
// ending the session from it takes the table down and goes back to the
// story's page, which is where a paused session is resumed. The scene's
// title stands in the play space's upper left, and after it the button
// that copies elements in from another scene (CopySceneElementsPopover).
// At the other end of that line, the switch that draws the scene's elements
// as pills or as portrait cards (ElementViewSwitch), which is the scene's
// own and what the players are shown until they choose for themselves.
//
// An Audio element's pill, card and library row carry its controls, which
// play it here and, unless its Play for players is off, at every table
// (useRunAudio), through the one player mounted around the whole table
// (AudioPlayerProvider); the header's speaker mutes this device alone.
//
// Every change made here is published on the story's MQTT topic for the
// players' table (lib/realtime/publish-scene.ts). The table listens to the
// story's topics too, for the chat (useTableChat), whose lines come in
// whether or not its panel is open and are counted on the Chat toggle
// while it is not; moving to another scene puts an "Entering" divider in
// it. The diagnostics panel, in the chat's place as on the players' table,
// lists what comes over that same connection, so the storyteller can see
// each change go out.
export function RunTable({
  idStory,
  title,
  storyCoverUrl,
  sessions,
  session,
  initialSpace,
  sceneStatusOptions,
  sessionStatusOptions,
}: Props) {
  const preferences = useUserPreferences();
  const panels = useTableChat(idStory, "run");
  const { chat } = panels;
  // This table publishes the scene and does not follow it, so the state
  // topic's messages are left alone; the connection is always open for the
  // chat, and for the diagnostics panel.
  const channel = useStoryChannel(idStory, {
    onChat: chat.receive,
    onConnect: () => void chat.refresh(),
  });
  const [scene, setScene] = useState<RunScene | null>(initialSpace.scene);
  // The session's status as its chip last moved it; the page loaded it.
  const [sessionStatus, setSessionStatus] = useState(session?.status ?? null);
  const [tags, setTags] = useState<string[]>(initialSpace.tags);
  // The stacks widened to the whole space, the scene's own, so every table
  // draws them the same (useWideStacks).
  const wideStacks = useWideStacks(idStory, scene?.idStoryScene ?? null, initialSpace.wideTags);
  // Pills or cards, and the cards' size: the scene's own, which the players
  // are shown too until they choose for themselves (useElementView).
  const view = useElementView(idStory, scene?.idStoryScene ?? null, initialSpace.elementView);
  const [coverUrl, setCoverUrl] = useState<string | null>(initialSpace.coverUrl);
  // Bumped when the scene editor's Pictures change them, so the library's
  // Attachments tab reads them again; see RunLibrary's attachmentsVersion.
  const [picturesVersion, setPicturesVersion] = useState(0);
  // What is in the play space and every way it changes, handed down to the
  // stacks, the pills and the library through SceneItemsProvider.
  const sceneItems = useSceneItems(initialSpace.inPlay);
  const inPlay = sceneItems.items;
  // Counts the times the space was read again, for the stats pane to read
  // its blocks again with it.
  const [spaceVersion, setSpaceVersion] = useState(0);
  // The picture the storyteller last put up on the players' table, from a
  // pill's tack or the pin in its full-size preview: the pill's key and
  // which of its pictures, or null for none. This page's alone: the pulse
  // that put it up was not written anywhere, so a reload starts from none,
  // and so does another scene.
  const [pictureUp, setPictureUpState] = useState<PictureUp | null>(null);
  // A complete scene is the record of what was played: nothing goes into it
  // or comes out of it (the actions refuse too), and the play space says so.
  const isComplete = scene?.status === SCENE_LOCKED_STATUS;
  // The table's audio, held for every pill, card and library row and played
  // by the one player mounted around the whole table, so a sound goes on
  // when its pill unmounts. A complete scene, or none, reaches no one, and
  // nor does a story whose session is not being played (none, or one
  // suspended): its controls audition here alone (useRunAudio). A track
  // stored as playing while no session is would otherwise start by itself
  // at every players' table once one is; the server pauses the story's
  // sound as a session starts or resumes too (pauseStoryAudio).
  const sessionPlaying = sessionStatus !== null && SESSION_PLAYING_STATUSES.includes(sessionStatus);
  const audio = useRunAudio({
    idStory,
    idStoryScene: scene?.idStoryScene ?? null,
    local: isComplete || scene === null || !sessionPlaying,
    items: inPlay,
  });
  // The session's status as its chip or the inactivity check moved it. The
  // server pauses the story's sound when its session is suspended or ended
  // (pauseStoryAudio), so this screen stops what it plays too, there and
  // then: stopAll holds every track paused, and the status leaving the
  // playing ones makes the screen local, whose auditions start paused.
  // Nothing starts again until the storyteller presses play.
  const changeSessionStatus = (status: string) => {
    setSessionStatus(status);
    if (status === SESSION_STATUS.SUSPENDED || status === SESSION_STATUS.DONE) audio.stopAll();
  };
  // What is behind the play space: the scene's cover, or the story's when
  // there is no scene or the scene has none, so the space is never bare
  // while the story has a picture. coverUrl stays the scene's alone, since
  // the library's Cover buttons set and clear it.
  const shownCoverUrl = coverUrl ?? storyCoverUrl;

  const loadSpace = (space: RunPlaySpace) => {
    setScene(space.scene);
    setTags(space.tags);
    wideStacks.load(space.wideTags);
    view.load(space.elementView);
    setCoverUrl(space.coverUrl);
    sceneItems.load(space.inPlay);
    setPictureUpState(null);
    setSpaceVersion((current) => current + 1);
  };

  // The reload at the scene's title: the space read again as the database
  // holds it now, for a change made elsewhere (a player untapping a card,
  // another window) that the table has not heard of. Hidden while it is
  // out, so a second press cannot send it twice.
  const [reloading, setReloading] = useState(false);
  async function reloadSpace() {
    setReloading(true);
    try {
      loadSpace(await sa_openRunPlaySpace(idStory));
    } catch {
      toaster.create({ title: "The scene could not be reloaded. Try again.", type: "error" });
    } finally {
      setReloading(false);
    }
  }

  // Nothing can be played until a session is, so the storyteller is told as
  // the table opens. The ref keeps React's development double mount from
  // raising it twice.
  const toldNoSession = useRef(false);
  useEffect(() => {
    if (toldNoSession.current) return;
    if (session === null) {
      toldNoSession.current = true;
      toaster.create({ title: "There is no active session.", type: "error" });
    } else if (session.status === SESSION_STATUS.SUSPENDED) {
      // A table opened on a pause: the session is there to resume from the
      // chip, so it is named as paused rather than missing.
      toldNoSession.current = true;
      toaster.create({ title: "This session is suspended.", type: "info" });
    }
  }, [session]);

  const showLibrary = preferences.get<boolean>(RUN_SHOW_LIBRARY, true);
  const showStats = preferences.get<boolean>(RUN_SHOW_STATS, false);

  // A pill's tack or pin: one of its pictures goes up, or what of it is up
  // comes down. One picture is up on the players' table at a time (their
  // preview is one dialog, and a fresh open swaps it), so the one value says
  // which pill glows, and another's going up takes this glow with it.
  const setPictureUp = (key: string, up: PictureUp | null) =>
    setPictureUpState((current) => up ?? (current?.key === key ? null : current));

  // A list with no row of its own: PlayHeader lays it out in the header, and
  // in the drawer on a phone.
  const toggles = (
    <>
      <PlayPanelToggle
        label="Library"
        controls={LIBRARY_ID}
        isOpen={showLibrary}
        onToggle={() => preferences.set(RUN_SHOW_LIBRARY, !showLibrary)}
      >
        <BookOpen />
      </PlayPanelToggle>
      <PlayPanelToggle
        label="Stats"
        controls={STATS_ID}
        isOpen={showStats}
        onToggle={() => preferences.set(RUN_SHOW_STATS, !showStats)}
      >
        <ChartNoAxesColumn />
      </PlayPanelToggle>
      {panels.toggles.character}
      {panels.toggles.chat}
      {panels.toggles.diagnostics}
    </>
  );

  const header = (
    <RunTableHeader
      idStory={idStory}
      title={title}
      session={session}
      sessionStatus={sessionStatus}
      onSessionStatusChange={changeSessionStatus}
      scene={scene}
      onLoaded={loadSpace}
      sceneStatusOptions={sceneStatusOptions}
      sessionStatusOptions={sessionStatusOptions}
      toggles={toggles}
      atTable={chat.atTable}
    />
  );

  // Over the stacks, saying so, but letting the pointer through: the pills'
  // panels and the scene's text are still there to read, and the pills
  // themselves (locked) offer nothing that changes the scene.
  //
  // A suspended session says so in the same way, pale where the complete
  // scene is dark, so the two read as different things. It takes the
  // complete scene's place rather than stacking on it: the break in play is
  // the more recent news. Nothing at the table changes while it is up (the
  // actions refuse a paused session), and the chip that resumes it is in the
  // header, outside the overlay.
  const overlay =
    sessionStatus === SESSION_STATUS.SUSPENDED ? (
      <Flex
        position="absolute"
        inset="0"
        align="center"
        justify="center"
        bg="whiteAlpha.500"
        pointerEvents="none"
        data-testid="session-suspended-overlay"
      >
        <Text fontSize="5xl" fontWeight="bold" letterSpacing="widest" color="gray.900">
          SUSPENDED
        </Text>
      </Flex>
    ) : (
      isComplete && <SceneCompleteOverlay />
    );

  return (
    <SceneItemsProvider value={sceneItems}>
      <AudioPlayerProvider tracks={audio.tracks}>
        <RunAudioProvider value={audio}>
          <TableShell
            before={
              // Asks after a long quiet whether play goes on, and suspends the
              // session if not; the chip and the overlay then follow the status.
              session && (
                <InactivityCheck
                  idStory={idStory}
                  idStorySession={session.idStorySession}
                  isPlaying={sessionPlaying}
                  onSuspended={changeSessionStatus}
                />
              )
            }
            header={header}
            left={
              <>
                {showLibrary && (
                  <TableLibraryPanel
                    id={LIBRARY_ID}
                    width="sm"
                    idStory={idStory}
                    scene={scene}
                    tags={tags}
                    onTagsChange={setTags}
                    locked={isComplete}
                    onCoverChange={setCoverUrl}
                    attachmentsVersion={picturesVersion}
                  />
                )}
                {/* The scene's stat blocks, every element's at once, beside the
                library and before the play space. */}
                {showStats && (
                  <RunStatsPane
                    id={STATS_ID}
                    idStory={idStory}
                    idStoryScene={scene?.idStoryScene ?? null}
                    items={inPlay}
                    locked={isComplete}
                    version={spaceVersion}
                    onStatusChange={sceneItems.setStatus}
                  />
                )}
              </>
            }
            below={panels.characterPanel}
            right={panels.rightPanel(channel)}
            overlay={panels.chatOverlay}
          >
            <TablePlaySpace
              coverUrl={shownCoverUrl}
              overlay={overlay}
              // After the overlays, so it stays above a SUSPENDED one and its
              // chevron, pencils and trashcans keep working.
              after={
                scene === null && (
                  <StoryPlayingBox
                    idStory={idStory}
                    title={title}
                    sessions={sessions}
                    sessionStatusOptions={sessionStatusOptions}
                    canManage
                  />
                )
              }
            >
              {/* With a scene loaded, the scene is what the space is about:
              its title stands in the upper left, on the panel colour,
              part see-through, as the pills are, so it reads over the
              cover, with the reload before it and the chevron that
              opens its description and notes after. With no scene there
              is nothing to title: the story's box in the lower left says
              what is being played instead. */}
              {scene !== null && (
                // The top line: the title's strip at its start, and at its end
                // the switch between pills and cards.
                <HStack justify="space-between" align="flex-start" gap="3">
                  <HStack gap="1" minW="0" rounded="2xl" css={glass} ps="1" pe="1" py="1">
                    {!reloading && (
                      <IconButtonWithTooltip
                        label="Reload the scene"
                        onClick={() => void reloadSpace()}
                      >
                        <RefreshCw />
                      </IconButtonWithTooltip>
                    )}
                    {/* The title is the popover's own trigger, the chevron after it. */}
                    <SceneTextPopover
                      asTitle
                      idStory={idStory}
                      idStoryScene={scene.idStoryScene}
                      title={scene.title}
                      text={scene.text ?? EMPTY_SCENE_TEXT}
                      saver="run"
                      onSaved={(text) =>
                        setScene((current) => (current ? { ...current, text } : current))
                      }
                      readOnly={isComplete}
                      options={
                        <SceneSessionSelect idStory={idStory} idStoryScene={scene.idStoryScene} />
                      }
                      pictures={{
                        idStory,
                        idStoryScene: scene.idStoryScene,
                        onCoverChange: setCoverUrl,
                        onPicturesChange: () => setPicturesVersion((version) => version + 1),
                      }}
                    />
                    {/* The scene's status beside its title, as the scene builder
                  has it. Keyed by the scene, so moving to another starts
                  from that scene's status. It stays a menu on a complete
                  scene, as the workflow allows: moving it back lifts the
                  overlay and the locks, which all follow the status.
                  Completing a scene and resuming one each ask first. */}
                    <Box mx="1.5" flexShrink="0">
                      <StatusPill
                        key={scene.idStoryScene}
                        table="story_scenes"
                        id={scene.idStoryScene}
                        status={scene.status}
                        options={sceneStatusOptions}
                        canEdit
                        tooltip="Set scene status"
                        confirm={(next) => {
                          if (next === SCENE_LOCKED_STATUS) {
                            return {
                              title: "Complete this scene?",
                              body: "A complete scene is locked: nothing can be added to it or taken out of it. To carry on the story, start a new scene.",
                              confirmLabel: "Complete scene",
                            };
                          }
                          // Leaving complete undoes a scene the storyteller
                          // finished, so it asks too.
                          if (isComplete) {
                            const label =
                              sceneStatusOptions.find((option) => option.key === next)?.label ??
                              next;
                            return {
                              title: "Resume this scene?",
                              body: `This scene is complete. Resuming it makes it ${label.toLowerCase()} again, so its elements and stacks can be changed.`,
                              confirmLabel: "Resume scene",
                            };
                          }
                          return null;
                        }}
                        onChanged={(status) =>
                          setScene((current) => (current ? { ...current, status } : current))
                        }
                      />
                    </Box>
                    {/* The scenes linked to this one, and the move to one of
                  them; drawn only for a scene that has links, and only with
                  a session, since there is no table to move without one.
                  Keyed by the scene, so another scene starts from its own
                  links. */}
                    {session !== null && (
                      <RunLinkedScenes
                        key={scene.idStoryScene}
                        idStory={idStory}
                        scene={scene}
                        statusOptions={sceneStatusOptions}
                        onLoaded={loadSpace}
                      />
                    )}
                    {/* Elements copied in from another scene of the story; not on
                  a complete scene, which takes nothing in. */}
                    {!isComplete && (
                      <CopySceneElementsPopover
                        idStory={idStory}
                        idStoryScene={scene.idStoryScene}
                      />
                    )}
                  </HStack>
                  <ElementViewSwitch
                    views={SCENE_ELEMENT_VIEWS}
                    value={view.elementView.view}
                    size={view.elementView.size}
                    onChange={(next, size) => {
                      if (next !== "TEXT") void view.set(next, size);
                    }}
                  />
                </HStack>
              )}
              {/* An intro scene's recap of the previous session, above its stacks;
              it reads again with each reload of the space, and its marks
              have the buttons that finish what the players cannot see yet. */}
              {scene?.kind === SCENE_KIND_INTRO && (
                <IntroRecap
                  idStory={idStory}
                  idStoryScene={scene.idStoryScene}
                  version={spaceVersion}
                  canFinish
                />
              )}
              {/* With no scene and nothing brought in, an empty Default stack
              would only say "Nothing here yet", so the space is left to the
              cover and the story's box. Something the library adds with no
              scene still shows, in its stack. */}
              {(scene !== null || inPlay.length > 0) && (
                <TableStacks
                  idStory={idStory}
                  idStoryScene={scene?.idStoryScene ?? null}
                  tags={tags}
                  items={inPlay}
                  locked={isComplete}
                  wideStacks={wideStacks}
                  elementView={view.elementView}
                  pictureUp={pictureUp}
                  onPictureUpChange={setPictureUp}
                />
              )}
            </TablePlaySpace>
          </TableShell>
        </RunAudioProvider>
      </AudioPlayerProvider>
    </SceneItemsProvider>
  );
}
