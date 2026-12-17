"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useUser } from "@/components/auth/user-provider";
import { AudioPlayerProvider } from "@/components/audio/audio-player";
import { AudioSymbol } from "@/components/audio/audio-symbol";
import type { PlayScene } from "@/lib/play-scene";
import type { StorySession } from "@/lib/stories";
import { SessionNotesPopover } from "@/components/sessions/session-notes-popover";
import { StoryTitleMenu } from "@/components/stories/story-title-menu";
import { StoryPlayingBox } from "@/components/stories/story-playing-box";
import { usePulsedPicture } from "@/components/table-shell/pulsed-picture";
import { TableShell } from "@/components/table-shell/table-shell";
import { useTableChat } from "@/components/table-shell/use-table-chat";
import { useRouter } from "next/navigation";
import { ElementViewSwitch } from "@/components/table-shell/element-view-switch";
import { usePlayerView } from "@/components/play/use-player-view";
import { DEFAULT_ELEMENT_VIEW, PLAYER_VIEWS } from "@/lib/element-view";
import { PlayHeader } from "@/components/play/play-header";
import { PlaySpace } from "@/components/play/play-space";
import { PlayAudioProvider } from "@/components/play/play-audio-controls";
import { usePlayAudio } from "@/components/play/use-play-audio";
import { usePlayScene, type ScenePulseEvent } from "@/components/play/use-play-scene";

// The players' table: where a story is played. It draws its own chrome
// instead of the menu bar (PlayHeader), so its page sits under
// (app)/stories/[id]/play rather than (app)/(nav). The storyteller has their
// own, RunTable at /stories/[id]/run; the frame and the panels are the
// shared table's (components/table-shell).
//
// In the play space's upper right, beside the eye, the player's own switch
// between Big text, pills and portrait cards (ElementViewSwitch): the table
// follows what the storyteller has the scene on until the player picks, and
// keeps to their pick from then on. Big text is the display table,
// /stories/[id]/table, which the switch goes to.
//
// Three parts. On the left, the play space on top, which is always there,
// and the character space below it; on the right, the chat. The toggles in
// the middle of the header open and close the other two (useTableChat).
//
// The play space follows the storyteller's table over the story's MQTT
// topic (usePlayScene). The storyteller's pulses come the same way: the
// link whose picture they last put up (preview.open) is held here, as
// nothing but this page remembers it (usePulsedPicture), and the play space
// shows it full size until preview.close or the player closes it. The
// chat's lines come over the same connection and are held with the panels,
// so they keep coming while the chat is closed and the Chat toggle counts
// them. A storyteller or administrator gets a fourth part, the diagnostics
// panel, which takes the chat's place while it is open and shows what comes
// over that connection.
//
// The table plays what the storyteller plays for the players: each shown
// Audio element's sound, the hidden elements' background audio, and the
// effects their pulses (audio.state) start, all held by usePlayAudio and
// sounded by the one player mounted around the whole table
// (AudioPlayerProvider), so a sound goes on when its pill unmounts on a
// change of view or a stack folding away. A pill or card carries the
// player's own volume for its track; the speaker in the header asks for
// the click the browser waits on and mutes the hidden sound (AudioSymbol).
type Props = {
  idStory: number;
  /** The story being played, shown in the header. */
  title: string;
  /** The heading of the session being played, or null when there is none. */
  session: string | null;
  /** The id behind that heading, for the notes panel beside it; null with no session. */
  idStorySession: number | null;
  /** The scene as the page loaded it; the table keeps it up to date from there. */
  initialScene: PlayScene;
  /** The story's cover, for the play space when the scene has none; see PlaySpace. */
  storyCoverUrl: string | null;
  /** The first page of the story's sessions, for the story's box on no scene. */
  sessions: StorySession[];
};

export function PlayTable({
  idStory,
  title,
  session,
  idStorySession,
  initialScene,
  storyCoverUrl,
  sessions,
}: Props) {
  const user = useUser();
  const picture = usePulsedPicture();
  const panels = useTableChat(idStory, "play");
  const { chat } = panels;
  // Moved when the story's channel says the shared resources changed, so the
  // story's menu in the header reads them again.
  const [resourcesVersion, setResourcesVersion] = useState(0);
  // The sound's pulse handler comes from usePlayAudio, which needs the scene
  // usePlayScene returns, so the scene's handler reaches it through a ref
  // set once the table has rendered; a pulse only ever arrives after that.
  const onAudioPulse = useRef<((event: ScenePulseEvent) => void) | null>(null);
  const { onPulse: onPicturePulse } = picture;
  const onPulse = useCallback(
    (event: ScenePulseEvent) => {
      onPicturePulse(event);
      onAudioPulse.current?.(event);
    },
    [onPicturePulse],
  );
  const { scene, loads, channel, setSceneText, setElementNotes, setElementStatus } = usePlayScene(
    idStory,
    initialScene,
    onPulse,
    {
      onChat: chat.receive,
      onConnect: () => void chat.refresh(),
      onResourcesChange: () => setResourcesVersion((version) => version + 1),
    },
  );
  const audio = usePlayAudio(scene);
  useEffect(() => {
    onAudioPulse.current = audio.onPulse;
  }, [audio.onPulse]);

  // How this player sees the table: as the storyteller has the scene, pills
  // or cards, until they choose for themselves, and then as they chose
  // (usePlayerView). Big text is the display table, a page of its own.
  const router = useRouter();
  const suggested = scene.elementView ?? DEFAULT_ELEMENT_VIEW;
  const player = usePlayerView(idStory, suggested);
  // A player whose view is Big text is sent to the display table by the
  // page; while they are here all the same, on the way there, the scene is
  // drawn as the storyteller has it.
  const elementView = player.view === "TEXT" ? suggested : { view: player.view, size: player.size };

  return (
    <AudioPlayerProvider tracks={audio.tracks}>
      <PlayAudioProvider tracks={audio.tracks}>
        <TableShell
          header={
            // The story's title as its menu: the Storyboard and Overview for a
            // player, and the resources the players are shown, which a guest
            // has alone. The session's notes and lingering questions, written
            // up beside its heading by the players as well as the storyteller.
            // Not for a guest: every write is an account's (requireAccount), as
            // the rest of the table's are.
            <PlayHeader
              title={title}
              titleContent={
                <StoryTitleMenu
                  idStory={idStory}
                  title={title}
                  isStoryteller={false}
                  isGuest={user.isAnonymous}
                  resourcesVersion={resourcesVersion}
                  as="span"
                  size="lg"
                  fontWeight="medium"
                />
              }
              session={session}
              afterSession={
                session !== null && idStorySession !== null && !user.isAnonymous ? (
                  <SessionNotesPopover idStorySession={idStorySession} heading={session} />
                ) : undefined
              }
              center={
                <>
                  {panels.toggles.character}
                  {panels.toggles.chat}
                  {panels.toggles.diagnostics}
                </>
              }
              centerInMenu
              // The speaker, while sound waits on the page's first click or
              // the scene's hidden elements are playing.
              end={<AudioSymbol />}
            />
          }
          below={panels.characterPanel}
          right={panels.rightPanel(channel)}
          overlay={panels.chatOverlay}
        >
          <PlaySpace
            variant="table"
            idStory={idStory}
            scene={scene}
            elementView={elementView}
            viewSwitch={
              <ElementViewSwitch
                views={PLAYER_VIEWS}
                value={player.view}
                size={player.size}
                suggested={suggested}
                onChange={(view, size) => {
                  player.choose(view, size);
                  if (view === "TEXT") router.push(`/stories/${idStory}/table`);
                }}
              />
            }
            fallbackCoverUrl={storyCoverUrl}
            recapVersion={loads}
            // The storyteller's box from the run table, without the pencils
            // and trashcans: only the story's owner manages its sessions, and the
            // owner is sent to /run rather than here.
            noSceneBox={
              <StoryPlayingBox
                idStory={idStory}
                title={title}
                sessions={sessions}
                canManage={false}
              />
            }
            status={channel.status}
            onTextChange={setSceneText}
            onNotesChange={setElementNotes}
            onStatusChange={setElementStatus}
            previewIdSceneElement={picture.idSceneElement}
            previewPicture={picture.picture}
            onPreviewClose={picture.close}
          />
        </TableShell>
      </PlayAudioProvider>
    </AudioPlayerProvider>
  );
}
