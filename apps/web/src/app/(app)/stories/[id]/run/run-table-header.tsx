"use client";

import type { ComponentProps, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { HStack, Stack, Text } from "@chakra-ui/react";
import type { RunPlaySpace, RunScene, RunSession } from "@/lib/run";
import type { StatusOption } from "@/lib/status";
import { SESSION_STATUS } from "@/lib/status";
import { sessionHeading } from "@/lib/stories";
import { SessionNotesPopover } from "@/components/sessions/session-notes-popover";
import { HeaderFold } from "@/components/play/header-fold";
import { PlayHeader } from "@/components/play/play-header";
import { StoryTitleMenu } from "@/components/stories/story-title-menu";
import { StatusPill } from "@/components/status/status-pill";
import { useAudioPlayer } from "@/components/audio/audio-player";
import { DeviceMuteButton } from "@/components/audio/device-mute-button";
import { sa_addResourceAudio } from "@/components/scene-elements/actions";
import { useRunAudioContext } from "@/components/run/run-audio-context";
import { useSceneItemsContext } from "@/components/table-shell/scene-items-context";
import { toaster } from "@/components/ui/toaster";
import type { StoryResource } from "@/lib/attachments";
import { useLatest } from "@/hooks/use-latest";
import { useNarrowerThan } from "@/hooks/use-narrower-than";
import { JoinLinkButton } from "@/components/join-link/join-link-button";
import { RunSceneSelect } from "./run-scene-select";
import { RunSessionTitle } from "./run-session-title";

// Chakra's xl and lg: below the first the header has no room for the
// toggles beside a title, a session and their buttons; below the second,
// none for those either.
const PANELS_FOLD_REM = 80;
const RUN_FOLD_REM = 64;

type Props = {
  idStory: number;
  /** The story being run. */
  title: string;
  /** The session being played, or null when there is none. */
  session: RunSession | null;
  /** The session's status as its chip last moved it, and the chip's change. */
  sessionStatus: string | null;
  onSessionStatusChange: (status: string) => void;
  /** The scene the table is on, or null for none. */
  scene: RunScene | null;
  /** The play space for a scene the selector moved the table to. */
  onLoaded: (space: RunPlaySpace) => void;
  sceneStatusOptions: StatusOption[];
  sessionStatusOptions: StatusOption[];
  /** The panel toggles for the header's middle. */
  toggles: ReactNode;
  /** Who is at the table, as the chat counts them, for the join link's badge; see JoinLinkButton. */
  atTable: ComponentProps<typeof JoinLinkButton>["atTable"];
};

/**
 * The run table's header: the story's title menu (its resources among its
 * entries), the
 * session's title with its notes, the join link and the session's status
 * chip, then the scene selector; in the middle (PlayHeader) the panel
 * toggles and, after them, the speaker that mutes this device
 * (DeviceMuteButton). The
 * scene's status chip is in the play space, beside the scene's title.
 *
 * As the window narrows the header folds in two steps (HeaderFold): below
 * 80rem the toggles go behind a Panels button, listed by name, and below
 * 64rem everything after the app's name goes behind a Run button. Which
 * layout is drawn is decided from the window's width in the browser
 * (useNarrowerThan), not by hiding one of two copies, so each control is on
 * the page once.
 * Ending the session takes the table down and goes back to the story's
 * page, since an ended session has nothing left to run.
 *
 * An audio resource pressed in the title menu is played for the table, as
 * background audio, while what the run screen plays reaches it (a session
 * being played, on a scene that is not complete): its sound goes into the
 * scene as an Audio element's link (sa_addResourceAudio), whose pill then
 * carries its controls, and is started as that pill's play button would
 * start it. One already playing is left to play. Otherwise the menu plays
 * the file on this device alone.
 */
export function RunTableHeader({
  idStory,
  title,
  session,
  sessionStatus,
  onSessionStatusChange,
  scene,
  onLoaded,
  sceneStatusOptions,
  sessionStatusOptions,
  toggles,
  atTable,
}: Props) {
  const router = useRouter();
  const player = useAudioPlayer();
  const runAudio = useRunAudioContext();
  const { put } = useSceneItemsContext();
  // The latest of each, for the answer that arrives after a render or more.
  const playerRef = useLatest(player);
  const runAudioRef = useLatest(runAudio);
  const idStoryScene = scene?.idStoryScene ?? null;
  // As the window narrows the toggles fold behind Panels, then everything
  // after the app's name behind Run.
  const panelsFolded = useNarrowerThan(PANELS_FOLD_REM);
  const runFolded = useNarrowerThan(RUN_FOLD_REM);
  // The middle: the panel toggles, then the speaker that mutes this
  // screen's sound alone, for a run screen that shares a computer with a
  // display table.
  const middle = (
    <>
      {toggles}
      <DeviceMuteButton />
    </>
  );
  const panels = panelsFolded ? (
    <HeaderFold label="Panels" rows>
      {middle}
    </HeaderFold>
  ) : (
    middle
  );

  const playResource = (resource: StoryResource) => {
    if (idStoryScene === null) return;
    // The press is the click the browser waits for before it plays
    // anything, so sound is unlocked here, before the answer.
    if (player.locked) player.unlock();
    const failed = (message: string) => toaster.create({ title: message, type: "error" });
    sa_addResourceAudio(idStory, idStoryScene, resource.idAttachment).then(
      (result) => {
        if (!result.ok) {
          failed(result.error);
          return;
        }
        const { item } = result;
        // Its pill, for a link just made; put leaves one already there alone.
        put(item);
        const audio = runAudioRef.current;
        const key = audio.keyOf(item);
        if (key === null) return;
        const progress = playerRef.current.progress(key);
        if (progress?.playing) return;
        audio.controlsFor(item, progress)?.onPlayPause?.();
      },
      () => failed(`${resource.name} could not be played. Try again.`),
    );
  };

  // What follows "Storyteller" in the header, in the pieces the wide header
  // lays out in a row and the folded one stacks in its Run panel.
  const storyTitle = (
    <StoryTitleMenu
      idStory={idStory}
      title={title}
      isStoryteller
      onPlayAudio={runAudio.reachesTable ? playResource : undefined}
      as="span"
      size="lg"
      fontWeight="medium"
    />
  );
  const sessionButtons = (
    <>
      {/* The session's notes and lingering questions, the same panel
              the players have beside the heading at their table. */}
      {session && (
        <SessionNotesPopover
          idStorySession={session.idStorySession}
          heading={sessionHeading(session)}
        />
      )}
      {/* The join link beside the notes, whether or not a session is
              on: seats are handed out before play begins as well. */}
      <JoinLinkButton idStory={idStory} atTable={atTable} />
      {/* The session's status as a chip beside its title, and the
              way to pause, resume or end it. Pausing keeps the storyteller
              at the table: a pause is a break in play, and the same chip
              resumes it. Ending asks first and takes the table down, since
              an ended session has nothing left to run, so the storyteller
              goes back to the story's page. */}
      {session && sessionStatus !== null && (
        <StatusPill
          table="story_sessions"
          id={session.idStorySession}
          status={sessionStatus}
          options={sessionStatusOptions}
          canEdit
          tooltip="Set session status"
          confirm={(next) => {
            if (next === SESSION_STATUS.DONE) {
              return {
                title: "End this session?",
                body: "The session is over and the table closes. Carrying the story on means starting a new session from the story's page.",
                confirmLabel: "End session",
              };
            }
            if (next === SESSION_STATUS.SUSPENDED) {
              return {
                title: "Suspend this session?",
                body: "Play stops for a break. The table stays open, and this menu resumes the session.",
                confirmLabel: "Suspend session",
              };
            }
            return null;
          }}
          onChanged={(status) => {
            onSessionStatusChange(status);
            if (status === SESSION_STATUS.DONE) router.push(`/stories/${idStory}`);
          }}
        />
      )}
    </>
  );
  const sceneSelect = (
    <RunSceneSelect
      idStory={idStory}
      scene={scene}
      hasSession={session !== null}
      statusOptions={sceneStatusOptions}
      onLoaded={onLoaded}
    />
  );

  if (runFolded) {
    return (
      <PlayHeader
        center={panels}
        leftTakesRest
        afterSession={
          <HeaderFold label="Run">
            <Stack gap="3" align="flex-start">
              {storyTitle}
              {session ? (
                <RunSessionTitle idStory={idStory} session={session} />
              ) : (
                <Text color="fg.muted">No active session</Text>
              )}
              <HStack gap="1">{sessionButtons}</HStack>
              {sceneSelect}
            </Stack>
          </HeaderFold>
        }
      />
    );
  }

  return (
    <PlayHeader
      title={title}
      titleContent={storyTitle}
      session={session ? sessionHeading(session) : null}
      sessionContent={session && <RunSessionTitle idStory={idStory} session={session} />}
      center={panels}
      // Unfolded, the toggles still go into the hamburger's drawer on a
      // phone, which is what the server sends one before the page has
      // measured its window.
      centerInMenu={!panelsFolded}
      // The left side has every bit of the row the other two leave, at
      // every width, so the panel controls sit at the right, before the
      // user's buttons, rather than in the middle of the window.
      leftTakesRest
      afterSession={
        <HStack gap="1" flexShrink="0">
          {sessionButtons}
          {sceneSelect}
        </HStack>
      }
    />
  );
}
