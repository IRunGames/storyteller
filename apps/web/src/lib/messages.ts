// What an action says when it refuses, gathered here so one refusal has one
// wording wherever it is given, and a wording is changed in one place. Each
// is a whole sentence the UI shows as it is, in a toast or on a form's root.
// The names say what was refused; two refusals that sound alike but are
// about different things (a scene not being played, a session not being
// played) keep separate names and their own words.

// The story, scene, session, element or picture named is not the caller's,
// or not where the caller says it is.
export const NOT_THIS_STORY = "That scene is not part of this story.";
export const NOT_THIS_STORYS_SESSION = "That session is not part of this story.";
export const NOT_THIS_STORYS_ELEMENT = "That element is not part of this story.";
export const NOT_THIS_STORYS_PICTURE = "That attachment is not a picture in this story.";
export const NOT_THIS_STORYS_AUDIO = "That is not one of this story's finished audio files.";
export const NOT_IN_THIS_SCENE = "That element is not in this scene.";
export const NOT_THAT_SCENES_ELEMENTS =
  "Those elements are no longer in that scene. Choose the scene again.";
export const COPY_FROM_SAME_SCENE = "Choose another scene to copy from.";
export const NOT_YOUR_SESSION = "That session is not one of your story's.";
export const SCENE_NOT_YOURS = "That scene is not one of your story's.";
export const STORY_NOT_YOURS = "That story is not yours to change.";
export const STORY_NOT_FOUND = "That story could not be found.";
export const FAVORITE_NOT_SAVED = "Could not change your favorites. Try again.";
export const NOT_A_PLAYER = "That is not a player of this story.";
export const ELEMENT_NOT_YOURS = "That element is not one of your story's.";
export const SESSION_NOT_AT_YOUR_TABLE = "This session is not at a table of yours.";
export const NOT_YOUR_LINE = "That is not a line of yours.";

// The table is not in a state the request fits.
export const SCENE_COMPLETE = "That scene is complete, so nothing in it can change.";
export const STATUS_REFUSED = "The database refused that change of status.";
export const COMPLETE_NEEDS_SESSION = "A complete scene was played in a session, so it keeps one.";
export const NO_SESSION_FOR_SCENE = "Start a session before choosing a scene.";
export const SESSION_NOT_BEING_PLAYED = "That session is not being played.";

// Linked scenes: making a link (components/scene-links/actions.ts) and
// moving the table along one (sa_transitionRunScene).
export const SCENE_LINKS_ITSELF = "A scene cannot be linked to itself.";
export const LINK_NEEDS_OPEN_SCENE = "That scene is complete, so it cannot be linked.";
export const SCENES_NOT_LINKED = "Those scenes are not linked.";
export const TABLE_ON_ANOTHER_SCENE =
  "The table is on another scene now. Reload the scene and try again.";
export const SCENE_NOT_BEING_PLAYED = "That scene is not being played.";
export const NO_TABLE_TO_TALK_AT =
  "The story is not being played, so there is no table to talk at.";
export const NOT_AT_THIS_TABLE = "You are not at this story's table.";
export const NOT_TAPPED = "That element is not tapped.";
export const INFO_NOT_SHOWING = "That element's info is not showing.";
export const LINK_GONE = "This link does not lead to a table any more.";
export const CARD_NOT_IN_A_HAND = "That card is not in a hand.";

// The request itself does not make sense.
export const NO_SUCH_STACK = "That stack is no longer one of the scene's tags.";
export const NOT_AN_ANSWER = "Whether the storyteller answered must be yes or no.";
export const NOT_A_PULSE = "That is not something the players' table answers.";
export const NOT_FOR_PLAYERS_YET = "That picture cannot be put up for the players yet.";
export const NO_SUCH_FIELD = "Choose the initial name, the name, the title or the label.";
export const NOTHING_TO_ROLL = "There is nothing to roll.";
export const AUDIO_ONLY_ON_AUDIO_ELEMENTS = "Only an audio element takes an audio file.";
export const NOT_AN_AUDIO_ELEMENT = "Only an audio element has a sound to play.";
export const NO_AUDIO_FILE = "Give the element an audio file before playing it.";
export const NO_SUCH_VOLUME = "Choose a volume from 0 to 100.";
export const NO_SUCH_POSITION = "Choose a point in the track, in seconds from its start.";

// An annotated picture (components/annotations): the drawing a change would
// delete, a picture that cannot be drawn on, a drawing saved from elsewhere.
export const DRAWING_WOULD_BE_LOST =
  "The picture has fog and pen marks drawn on it. Confirm to delete them with it.";
export const NO_PICTURE_TO_ANNOTATE = "Only a picture uploaded to the story can be annotated.";
export const NOT_THIS_STORYS_ATTACHMENT = "That picture is not one of your story's.";
export const PICTURE_UNREADABLE = "The picture could not be read to annotate it.";
export const NO_DRAWING = "That picture has no drawing.";
export const DRAWING_CHANGED_ELSEWHERE =
  "The drawing was changed somewhere else, so it has been loaded again.";
export const DRAWING_TOO_LONG = "The drawing has as many steps as it can hold.";
// What the browser says when an action could not be reached at all: a
// network failure or a thrown error, where a refusal would have carried
// its own words. Shared by the controls that show a change before the
// action answers (hooks/use-optimistic-action.ts).
export const STATUS_CHANGE_FAILED = "That status could not be changed.";
export const CHANGE_FAILED = "That could not be changed. Try again.";

/** A session holds one introduction scene, and this would make a second. */
export const SESSION_HAS_INTRO = "That session already has an introduction.";

/**
 * A story's join code is unique (stories_join_code_key), and this one is
 * another story's. Edit story shows it under the code with a button that
 * puts a fresh one in its place.
 */
export const JOIN_CODE_TAKEN = "Another story already uses this code.";

// The MCP server (docs/mcp.md): said on the consent page, by Better Auth
// when the consent is posted anyway, and by the endpoint on every call.
export const MCP_UNPAID =
  "Connecting an AI app is for paid storytellers, and this account is not one.";
export const MCP_BLOCKED = "This account cannot connect an AI app.";
export const MCP_APP_NOT_ALLOWED = "That app is not one Storyteller connects to.";
export const APP_NOT_CONNECTED = "That app is not connected to your account.";
export const APP_DISCONNECTED = "This app is no longer connected to the account. Connect it again.";
export const NOT_YOUR_STORY = "That story is not one of yours.";
export const MCP_TOOL_FAILED = "Storyteller could not do that. Try again in a moment.";

// The MCP server's write tools (app/api/mcp/tools/writes.ts).
export const MCP_SCENE_AT_TABLE =
  "That scene is at the table now. Its title, description and notes can be written; the rest waits until the table moves on.";
export const MCP_NOTHING_TO_CHANGE = "Name at least one thing to change.";

// The MCP server's delete tool (app/api/mcp/tools/deletes.ts).
export const MCP_DELETE_CANNOT_ASK =
  "This app cannot show Storyteller's confirmation, so nothing can be deleted through it. Do not try again: tell the person to delete it in Storyteller. To take an element out of play without deleting it, set its placement's status to DISABLED with update_placement.";
export const MCP_DELETE_AT_TABLE =
  "That is in the scene at the table now, so it cannot be deleted from here until the table moves on.";
export const MCP_CONFIRM_MISMATCH =
  "That confirmation was for something else. Nothing was deleted; ask again.";
export const MCP_NOT_THERE = "That is not there to delete; it may already be gone.";

// The MCP server's file tools (app/api/mcp/tools/uploads.ts) and its upload
// link (app/api/mcp/uploads/[token]/route.ts).
export const MCP_NOT_THIS_STORYS = "That is not one of this story's.";
export const MCP_FILE_NOT_THIS_STORYS = "That file is not one of this story's.";
export const MCP_UPLOAD_NOT_WAITING = "That upload is not waiting for its file.";
export const MCP_UPLOAD_LINK_SPENT =
  "That upload link is not valid, has run out, or has already been used.";
export const MCP_UPLOAD_WRONG_TYPE =
  "That file is not of the type it was started as, so it was not stored. Start the upload again with the file's real type.";
export const MCP_UPLOAD_FAILED = "The file could not be stored. Start the upload again.";
export const MCP_HOLDER_AT_TABLE =
  "That is in the scene at the table now, so its pictures and sound wait until the table moves on.";
