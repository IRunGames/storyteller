# Storyteller MCP server for Paid Storytellers

## Context

Storytellers want to prepare with an AI: build elements and scenes ahead of a
session, and after one, write what happened into the scenes and the session.
An MCP server lets a Paid Storyteller connect an AI app (Claude, ChatGPT,
Claude Code) to their account and do through it what the story library (the
Prep Work board, `/stories/[id]/library`) and the scene builder (a scene's
live-edit page, `/stories/[id]/scenes/[idScene]`) let them do by hand, on
their own stories only, with exactly the checks those pages have.

Decided in conversation:

- **Who:** Paid Storytellers only (`idUserType <= USER_TYPES.paidStoryteller`,
  so administrators too). Unpaid accounts, players and guests cannot connect,
  and a paid account that is downgraded stops working on its next call.
- **What:** everything the two pages do for prep and write-ups. **No live
  play** (list under "Out of scope").
- **How:** approach A. Tools call the existing server actions, acting as the
  token's user, so every action keeps its own checks.
- **Files:** two upload routes. Our own single-use link for files up to
  4 MB, and a Vercel Blob client token for anything larger, up to the app's
  existing limits (10 MB pictures, 50 MB audio and PDFs).
- **Write-ups:** the AI brings the account of what happened. A read-only
  tool also offers a scene's or session's table chat and rolls, which the AI
  may use.
- **Deletes:** our server asks the person directly (MCP form elicitation
  through Multi Round-Trip Requests) and deletes only on their yes. Where the
  AI app cannot ask, deletes are refused and the board is the way.
- **Status moves:** prep statuses only. The AI never pauses, resumes or
  ends a session (no session status changes at all: OPEN, SUSPENDED,
  RESUMED and DONE are all play), and never moves the scene that is on the
  table. Write-ups still land on any scene or session, even one left open;
  ending a session stays on the board.
- **Replacing text:** allowed with no confirmation. Each text update carries
  the text the AI last read and is refused if that text changed since (my
  call, accepted: it protects edits made in the browser meanwhile).

## How it fits together

```
AI app ──OAuth 2.1 (PKCE, CIMD or DCR)──► /api/auth/*  Better Auth + @better-auth/mcp
   │                                       └─ /connect consent page, /login continues the flow
   └─ POST /api/mcp  (Bearer JWT, aud = <origin>/api/mcp)
        1. verify token (typ at+jwt, audience, issuer)
        2. consent for (sub, azp) still exists      ← Disconnect takes effect at once
        3. v_users row: active, not a guest, paid storyteller
        4. tool's scope (stories:read / stories:write)
        5. runAsUser(user) { tool → existing sa_… actions }   ← requireUser() reads this
        6. log the call (mcp_tool_calls)
```

## 1. Sign-in (OAuth authorization server)

- Upgrade `better-auth` 1.7.4 → 1.7.30 (required by the plugins). Add
  `@better-auth/mcp` (`mcp()`, built on the OAuth 2.1 provider; do not also
  add `oauthProvider()`), `@better-auth/cimd` (Client ID Metadata Documents,
  the 2026-07-28 default, `metadataProfile: "mcp-2026-07-28"`), and Better
  Auth's `jwt` plugin, which `mcp()` needs (`jwt({ disableSettingJwtHeader: true })`,
  `"/token"` added to `disabledPaths`). In `src/lib/auth.ts`.
- Config: `resource` = `${BETTER_AUTH_URL}/api/mcp`; scopes `stories:read`,
  `stories:write`, `offline_access`; PKCE (default, S256); access tokens
  15 min; refresh tokens 30 days, rotated; `refreshTokenReuseInterval: 0`
  unless step 0 shows a client needs the window. Dynamic Client Registration
  (DCR) is also on, unauthenticated, for apps not yet on CIMD; consent is
  what guards the account.
- **Tables:** the plugins' models (`oauthClient`, `oauthAccessToken`,
  `oauthRefreshToken`, `oauthConsent`, `oauthClientAssertion`,
  `oauthResource`, `oauthClientResource`, plus `jwks`), named `s_oauth_…` /
  `s_jwks` like the existing auth tables (`s_users` …) through the plugins'
  `schema` option. Get the columns from `npx auth generate`, then write them
  by hand: `db/custom/create_oauth_tables.sql` (re-executable, `IF NOT
  EXISTS`, `uuidv7()` id defaults as `generateId: "uuid"` needs), wrapped by
  `just make_custom`, following
  `db/migrations/20260909201031_do_custom_create_auth_tables.sql`; and
  `pgTable` entries in `src/db/schema.ts` (singular Better Auth keys).
- **Discovery routes:** `src/app/.well-known/oauth-authorization-server/api/auth/route.ts`
  (`oauthProviderAuthServerMetadata(auth)`; this path because the issuer is
  `/api/auth`), and `src/app/.well-known/oauth-protected-resource/…` if
  `mcp()` does not already serve it (step 0). CORS on both.
- **`src/proxy.ts`:** add `api/mcp` and `.well-known` to the matcher's
  exclusions, so a cookieless request is not sent to `/login`.
- **Login continues the flow:** `loginPage: "/login"`. Add
  `oauthProviderClient()` to `src/lib/auth-client.ts` so email sign-in
  carries on to consent; Google sign-in continues by itself.
- **Consent page** `src/app/(app)/(nav)/connect/page.tsx` (the `(nav)`
  layout already turns guests away): verifies the signed query
  (`verifyOAuthQueryParams`), shows the app (`getOAuthClientPublic`; the
  name is self-asserted, so also show the client id's host) and the scopes in
  plain words, and Allow / Deny (`authClient.oauth2.consent`). An account
  short of paid storyteller sees why and can only Deny.
- **Paid check:** new `isPaidStoryteller(idUserType)` in
  `src/lib/user-types.ts`, the same comparison `activeStoryLimit()` makes in
  `src/lib/story-limits.ts`. Checked on consent and on every call.
- **Connected apps:** a new tab in the profile dialog,
  `src/components/profile/profile-connected-apps-tab.tsx`, beside
  `profile-sign-in-tab.tsx`. It lists the account's consents (app, scopes,
  when granted, last used from `mcp_tool_calls`). Disconnect goes through the
  usual delete confirmation; the server deletes the consent and that client's
  tokens for this user (`deleteOAuthConsent` alone leaves tokens alive).
  Actions `sa_listConnectedApps`, `sa_disconnectApp` in
  `src/components/profile/actions.ts`.

## 2. The endpoint

- `src/app/api/mcp/route.ts`: `mcp-handler` 2.x (on `@modelcontextprotocol/server`
  v2, which implements 2026-07-28 and falls back to stateless Streamable HTTP
  for 2025-era clients), authenticated with `requireMcpAuth` from
  `@better-auth/mcp` (or `withMcpAuth` with a verifier using
  `verifyAccessTokenRequest` from `better-auth/oauth2`, `typ: "at+jwt"`,
  audience = resource; Better Auth 1.7 introspection skips the `typ` check,
  so verify locally). Exports `POST`; GET and DELETE answer 405.
- Then the checks in the diagram (consent live, user active, not anonymous,
  paid, scope), then the tool inside `runAsUser`.
- Unauthenticated: 401 with `WWW-Authenticate … resource_metadata`. Missing
  scope: 403 `insufficient_scope`. Unpaid or blocked: 403 with a plain
  message. The SDK's `Origin` and `Mcp-Method`/`Mcp-Name` header checks stay
  on.
- Tool code sits beside the route, since only it uses them:
  `src/app/api/mcp/tools/{reads,sessions,scenes,elements,placements,hands,files,delete}.ts`
  and `src/app/api/mcp/server.ts`, which registers them.

## 3. Acting as the token's user

- New `src/lib/acting-user.ts`: an `AsyncLocalStorage` holding
  `{ idUser, clientId, scopes }`, with `runAsUser(…, fn)` and `actingUser()`.
- `requireUser()` in `src/lib/authorize.ts` takes the user id from
  `actingUser()` when present, in place of `getSession()`, then does what it
  does today: loads the `v_users` row and refuses a blocked status.
  `requireAccount()` and `requireAdmin()` follow unchanged. Nothing in an
  HTTP request can set the context: only code calling `runAsUser` can, and an
  architecture test allows that only in `src/app/api/mcp/`.
- `getSession()`, `requireSession()` and pages are untouched.
- Checked: the in-scope actions use no `cookies()`, `headers()` or
  `revalidatePath`. `after()` (scene-elements, uploads) works in a route
  handler. The two that end in `redirect()` (`sa_updateStoryScene`,
  `sa_updateElement`) need no split after all: the tools use
  `sa_setSceneText` (`sceneTextWithTitleSchema`: title, description, notes;
  the one scene text action that also writes a complete scene, which
  write-ups need), `sa_setLiveSceneSession` (also allowed on a complete
  scene) and `sa_updateStoryElement` (`runStoryElementSchema` =
  `elementSchema` + status), none of which redirect.

## 4. Tools (27)

Reads need `stories:read` and carry `readOnlyHint`. Writes need
`stories:write`. Every tool first checks the story is the caller's to tell
(the owner check the library page relies on): `sa_getStory`,
`sa_listStorySessions` and `sa_getStorySession` also answer players and
readers of public stories, and the MCP is for one's own stories only. Each
tool validates with the action's own zod schema where
there is one (`src/lib/*-schemas.ts`), turns the AI's `null` into the form's
`""` where an action expects it, and returns the action's errors as tool
errors in plain words.

| Tool | Existing actions it calls |
| --- | --- |
| `list_stories` | `sa_listOwnedStories` (profile) |
| `get_story` | `sa_getStory`, `sa_countStoryScenes`, `sa_countStoryElements`, `sa_countStorySessions`, `sa_listStatusOptions`, `sa_listStatBlockSystems` |
| `list_sessions` / `get_session` | `sa_listStorySessions` / `sa_getSessionForEdit`, `sa_getStorySession` |
| `list_scenes` / `get_scene` | `sa_listStoryScenes` / `sa_getStorySceneForEdit`, `sa_getStoryScene`, `sa_listSceneLinks` |
| `list_elements` / `get_element` | `sa_listStoryElements`, `sa_listSceneLibraryElements` / `sa_getElementDetail`, `sa_getStatBlocks`, `sa_listElementHistory`, `sa_listHands`, `sa_getElementAudio` |
| `list_files` | `sa_listAttachments`, `sa_searchAttachments`, `sa_listStoryResources` |
| `read_table_chat` | **new** `sa_listSceneChat` (below) |
| `create_session` / `update_session` | `sa_createStorySession` (starts SUSPENDED, opens no table) / `sa_updateStorySession` (no status) |
| `create_scene` / `update_scene` | `sa_createLiveScene` / `sa_setSceneText`, `sa_setLiveSceneSession`, `sa_setSceneStacks`, `sa_setRowStatus` (PENDING ↔ COMPLETE only) |
| `duplicate_scene` | `sa_duplicateLiveScene` |
| `create_element` / `update_element` | `sa_createElement`, or `sa_createSceneElement` when a scene is named / `sa_updateStoryElement`, `sa_setElementTags` |
| `set_stat_blocks` | `sa_setStatBlocks`, `sa_copyStatBlocksToElement`, `sa_copyStatBlocksFromElement`, `sa_setDefaultRow` |
| `place_element` / `update_placement` | `sa_linkSceneElement` / `sa_updateSceneElement`, `sa_moveSceneElement`, `sa_setSceneElementStatus` |
| `copy_scene_elements` | `sa_listCopySourceScenes`, `sa_copySceneElements` |
| `add_hand` / `update_hand` | `sa_listHandTemplateChoices`, `sa_addHandFromTemplate` / `sa_saveHand` |
| `start_upload` / `finish_upload` / `update_file` | see 6 / `sa_markAttachmentReady`, `sa_markAttachmentError` / `sa_setAttachmentTags`, `sa_setAttachmentFileName`, `sa_setAttachmentResource`, `sa_attachToHolder`, `sa_setAttachmentCover`, `sa_attachAsCover`, `sa_setElementImage`, `sa_setElementAudio`, `sa_clearLiveSceneCover` |
| `delete` | see 5 |

Changes to existing actions (only these):

- `sa_createElement` (`src/components/prep/actions.ts`) answers
  `{ ok: true, idElement }` instead of `{ ok: true }`, so the AI can go on
  to place the element it made. Its callers only read `ok`. Every other
  create already returns its id.
- New `sa_listSceneChat(idStoryScene, before?)` beside `sa_listChats` in
  `src/components/play/actions.ts`: the storyteller's read of a scene's chat
  lines and rolls at any time, paged like `sa_listChats`. `sa_listChats`
  itself answers nothing once no session is being played, which is exactly
  when write-ups happen. `read_table_chat` also takes a session, reading its
  scenes' chat plus the lines said on no scene between its `open_at` and
  `done_at`.

**The table guard:** "the scene at the table" is the story's current scene
(`currentScene` in `src/db/scene-items.ts`) while its session is in
`SESSION_PLAYING_STATUSES` (`src/lib/status.ts`; `shownSession` in
`src/db/story-access.ts`). On it, the tools refuse a status move, and (my
call, since these change the players' screens at once) `place_element`,
`copy_scene_elements`, `create_element` into it, and `update_placement`.
Its title, description and notes stay writable for write-ups. Scene status
moves elsewhere are limited to PENDING ↔ COMPLETE: ACTIVE is being played.
A placement's status (READY, INVISIBLE, TAPPED, DISABLED) is free on any
other scene.

**Stale-text check:** the update tools take, for each text field they
replace (titles, descriptions, notes, private notes, summary, lingering
questions, a placement's notes), the text as the AI last read it. The tool
reads the row through the same read action and refuses on a mismatch,
returning the current text. A change landing between that read and the write
still wins; that window is accepted.

## 5. Deletes, confirmed by the person

- One `delete` tool (`destructiveHint`), `what` ∈ session | scene | element
  | hand | file | placement | file-on-holder, calling `sa_deleteStorySession`,
  `sa_deleteStoryScene`, `sa_deleteElement`, `sa_deleteHand`,
  `sa_deleteAttachment`, `sa_unlinkSceneElement`, `sa_detachFromHolder`.
- First call: check it is the caller's through the matching read action,
  then answer `resultType: "input_required"` with a form elicitation
  (`{ confirm: boolean }`) whose message names what goes, e.g. "Delete the
  scene The Ferry and the 6 elements placed in it?", and a `requestState`.
- `requestState` (new `src/lib/mcp-state.ts`): AEAD-sealed `{ sub, azp,
  tool, sha256 of the arguments, exp: 5 min, nonce }`, keyed from
  `BETTER_AUTH_SECRET` through HKDF with its own label. The spec treats it as
  attacker-controlled; anything that fails to open, has expired, or names
  another user, client or arguments is refused.
- Retry with `inputResponses` accepted and `confirm: true`: the delete
  action runs. Decline, cancel or `false`: nothing is deleted. A repeat of a
  confirmed state finds the row gone and says so.
- A client on a 2025-era protocol (no MRTR) gets a refusal: "Deleting needs
  an AI app that can ask you to confirm; delete it on the board."

## 6. Uploads

`start_upload({ idStory, fileName, contentType, byteSize, attachTo? })`
checks type and size with the browser's rules (`src/lib/attachment-schemas.ts`,
`allowedUploadTypes` / `maxUploadBytes` / `uploadPrefix` in
`src/lib/image-uploads.ts`), creates the row with `sa_createAttachment`
(UPLOADING, holder attached as today), then answers by size:

- **Up to 4 MB:** a single-use link,
  `PUT /api/mcp/uploads/<token>` (new `src/app/api/mcp/uploads/[token]/route.ts`),
  with the `curl -T <file> <link>` to run. The token is HMAC-signed
  (`src/lib/mcp-state.ts`, its own HKDF label): attachment id, user, pathname
  under `uploadPrefix(user)`, content type, byte cap, 10-minute expiry. The
  route checks the row is still UPLOADING and the user's, streams the body to
  Blob with `put()` (`access: "public"`, `addRandomSuffix`, as the browser),
  then marks it ready inside `runAsUser` through `sa_markAttachmentReady`, or
  `sa_markAttachmentError` on failure. The link is the credential (the AI's
  shell never sees the OAuth token), so the route is also excluded in
  `proxy.ts`. 4 MB leaves headroom under Vercel's 4.5 MB request cap.
- **Larger:** a Blob client token from `generateClientTokenFromReadWriteToken`
  (`@vercel/blob/client`) for that pathname, content type and size cap,
  valid 10 minutes, the same limits `src/app/api/blob/upload/route.ts`
  issues to the browser, with a short Node snippet using `@vercel/blob`'s
  `put(…, { token, multipart: true })`. The AI then calls
  `finish_upload({ idAttachment, url })`, and `sa_markAttachmentReady`
  refuses a Blob URL outside the caller's own prefix, as it does today.

## 7. Audit and limits

- New table `mcp_tool_calls` (`db/custom/create_mcp_tool_calls_table.sql`,
  registered with `_p_set_and_update_table_features(p_timestamps, p_user_ids)`;
  the caller is `id_created_by_user`): `client_id`, `tool`, `id_story`,
  `outcome` (ok | refused | error), `duration_ms`. Written after every call.
- A Vercel Firewall rate-limit rule on `/api/mcp*` (configuration, no code).

## Out of scope (live play)

Showing, hiding or pulsing for players (`sa_setSceneElementShowing`,
`sa_setSceneElementShowInfo`, `sa_pulseSceneElement`); audio playback
(`sa_setSceneElementAudio`); choosing the live session or scene
(`sa_startPlaying`, `sa_createRunScene`); card play (draw, pick, spend,
discard, return, tap, counter, untap, select, step track, slot,
`sa_setHandState`); rolls and table stats (`sa_rollStat`, `sa_rollGroupRows`,
`sa_rollCard`, `sa_setStat`); display settings (`sa_setStackWide`,
`sa_setSceneElementView`); fog of war (`components/annotations/*`); any
session status move and any move of the scene at the table (the table
guard, in section 4). An architecture test keeps the tools from importing
the actions named here; the status and table limits sit on actions the
tools do use, so the database tests hold those.

## Order of work

0. **Check before building** (read-only findings feed the slices):
   SDK v2's API for returning `input_required` and reading
   `inputResponses`/`requestState`; whether `mcp-handler` 2.x composes with
   `requireMcpAuth` or needs `withMcpAuth`; whether `mcp()` serves the
   protected-resource metadata itself; the plugins' columns
   (`npx auth generate`); which protocol version, registration method (CIMD
   or DCR) and MRTR support Claude, ChatGPT and Claude Code have today.
1. Sign-in: upgrade, plugins, migration, schema, discovery routes, proxy,
   login continuation, consent page, paid check, Connected apps tab.
2. Endpoint, acting user, read tools, `mcp_tool_calls`.
3. Write tools, stale-text check, `sa_createElement` id, `sa_listSceneChat`.
4. Deletes through MRTR.
5. Uploads, both routes.
6. Docs: new `apps/web/docs/mcp.md`; `apps/web/docs/auth.md` (OAuth
   provider, consent, Connected apps, the new public paths);
   `apps/web/technologies.md` bullets for `@better-auth/mcp`,
   `@better-auth/cimd`, `mcp-handler`, `@modelcontextprotocol/server`;
   ADR `docs/adr/0004-mcp-tools-act-as-the-token-user-through-server-actions.md`.

No new environment variables: issuer and resource come from
`BETTER_AUTH_URL`, signing keys are derived from `BETTER_AUTH_SECRET`, Blob
uses `BLOB_READ_WRITE_TOKEN`. Production only to start: a preview
deployment's host would need its own resource URL (ties in with
`docs/plans/pull-request-environments.md`).

## Verification

- `just test`, with new tests, all on test users (`src/test/test-user.ts`),
  never an `@irun.games` account:
  - `src/lib/acting-user.test.ts`: `requireUser()` takes the acting user
    inside `runAsUser` and the cookie outside; a blocked status is refused
    either way.
  - `src/lib/mcp-state.test.ts`: tampered, expired, other-user,
    other-arguments state refused; upload tokens likewise.
  - Route tests: no token → 401 with `resource_metadata`; wrong audience →
    401; unpaid or guest → 403; read-only token on a write tool → 403
    `insufficient_scope`; disconnected consent → 401.
  - Database tests (`describeWithDb`) per tool file: the owner can; another
    storyteller's story is refused; stale text refused with the current
    text; write-ups land on a complete scene and on a session left open;
    the table guard (no session status change; no scene moved to ACTIVE;
    the scene at the table refuses status moves and placements but takes
    text); delete round trip (first call
    `input_required`, accept deletes, decline does not, tampered state
    refused, 2025-era client refused); small upload end to end with Blob's
    `put` mocked; `read_table_chat` after the session is done.
  - `src/test/architecture.test.ts`: only `src/app/api/mcp/` calls
    `runAsUser`; the tools import no out-of-scope action.
  - Consent page and Connected apps tab: behavior only (allow, deny,
    disconnect confirms), no copy assertions.
- `npm run lint`, `npm run typecheck`, Prettier at width 100.
- End to end on `just dev` with a local paid-storyteller test account, in
  sandbox story 40418 only: MCP Inspector against
  `http://localhost:3000/api/mcp` for sign-in, consent and every tool; then
  `claude mcp add --transport http storyteller-local http://localhost:3000/api/mcp`
  in Claude Code for a real upload by link and by Blob token, a delete
  confirmation (if it supports MRTR), and Disconnect cutting it off.
