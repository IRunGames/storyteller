# Storyteller MCP server for Paid Storytellers and Administrators

Amended 2026-12-29 with the findings of step 0 ("Check before building"); they
are listed under "Step 0 findings" at the end, and the sections below already
say what they changed.

## Context

Storytellers want to prepare with an AI: build elements and scenes ahead of a
session, and after one, write what happened into the scenes and the session.
An MCP server lets a Paid Storyteller connect an AI app (Claude, ChatGPT,
Claude Code) to their account and do through it what the story library (the
Prep Work board, `/stories/[id]/library`) and the scene builder (a scene's
live-edit page, `/stories/[id]/scenes/[idScene]`) let them do by hand, on
their own stories only, with exactly the checks those pages have.

Decided in conversation:

- **Who:** a Paid Storyteller or an Administrator, and nobody else:
  `idUserType` is `USER_TYPES.paidStoryteller` or `USER_TYPES.administrator`.
  The two types are named, not compared with `<=`, so a type seeded between
  them later is not let in by its id. Unpaid storytellers, players, guests
  and blocked accounts cannot connect, and an account that is downgraded
  stops working on its next call. An administrator reaches only their own
  stories, like anyone else.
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

- Upgrade `better-auth` `^1.7.31` → `^1.7.32` (the plugins' peer range). Add
  `@better-auth/mcp` (`mcp()`, built on the OAuth 2.1 provider; do not also
  add `oauthProvider()`), `@better-auth/cimd` (Client ID Metadata Documents,
  the 2026-07-28 default, `metadataProfile: "mcp-2026-07-28"`), and Better
  Auth's `jwt` plugin, which `mcp()` needs (`jwt({ disableSettingJwtHeader: true })`,
  `"/token"` added to `disabledPaths`). In `src/lib/auth.ts`.
- Config: `resource` = `${BETTER_AUTH_URL}/api/mcp`; scopes `stories:read`,
  `stories:write`, `offline_access`; PKCE (default, S256); access tokens
  15 min; refresh tokens 30 days, rotated. `refreshTokenReuseInterval` is
  left at `mcp()`'s own default of 30 seconds (a retried refresh gets the
  same response back), not set to 0. Dynamic Client Registration (DCR) is
  off in `mcp()` unless asked for (`allowDynamicClientRegistration`,
  `allowUnauthenticatedClientRegistration`); whether to turn it on is under
  "Step 0 findings".
- **Tables:** the plugins' models (`oauthClient`, `oauthAccessToken`,
  `oauthRefreshToken`, `oauthConsent`, `oauthClientAssertion`,
  `oauthResource`, `oauthClientResource`, plus `jwks`; `cimd()` adds none),
  with the columns listed under "Step 0 findings", named `s_oauth_…` /
  `s_jwks` like the existing auth tables (`s_users` …) through the plugins'
  `schema` option. Get the columns from `npx auth generate`, then write them
  by hand: `db/custom/create_oauth_tables.sql` (re-executable, `IF NOT
  EXISTS`, `uuidv7()` id defaults as `generateId: "uuid"` needs), wrapped by
  `just make_custom`, following
  `db/migrations/20260909201031_do_custom_create_auth_tables.sql`; and
  `pgTable` entries in `src/db/schema.ts` (singular Better Auth keys).
- **Discovery routes:** `src/app/.well-known/oauth-authorization-server/api/auth/route.ts`
  (`oauthProviderAuthServerMetadata(auth)`; this path because the issuer is
  `/api/auth`), and `src/app/.well-known/oauth-protected-resource/[[...path]]/route.ts`.
  `mcp()` answers the protected-resource metadata itself, but only for a
  request that reaches the auth handler, and that handler is mounted at
  `/api/auth`; the route passes the request to `auth.handler`. CORS on both.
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
  that `canUseMcp` refuses sees why and can only Deny.
- **Who-may-connect check:** new `canUseMcp(idUserType)` in
  `src/lib/user-types.ts`: true for `USER_TYPES.paidStoryteller` and
  `USER_TYPES.administrator` only. Checked on consent and on every call.
- **Connected apps:** a new tab in the profile dialog,
  `src/components/profile/profile-connected-apps-tab.tsx`, beside
  `profile-sign-in-tab.tsx`. It lists the account's consents (app, scopes,
  when granted, last used from `mcp_tool_calls`). Disconnect goes through the
  usual delete confirmation; the server deletes the consent and that client's
  tokens for this user (`deleteOAuthConsent` alone leaves tokens alive).
  Actions `sa_listConnectedApps`, `sa_disconnectApp` in
  `src/components/profile/actions.ts`.

## 2. The endpoint

- `src/app/api/mcp/route.ts`: `createMcpHandler(factory, { legacy })` from
  `@modelcontextprotocol/server` 2.6 itself (it implements 2026-07-28 and, with
  `legacy: "stateless"`, answers 2025-era clients statelessly), wrapped in
  `requireMcpAuth(auth, (request, claims) => handler.fetch(request, { authInfo }), { resource, requiredScopes })`
  from `@better-auth/mcp`, which verifies the JWT in-process against the
  auth instance's keys (signature, issuer, audience, expiry). `mcp-handler`
  is not needed: it wraps the same SDK function, and the SDK's own takes the
  verified `authInfo` directly. Exports `POST` only.
- Then the checks in the diagram (consent live, user active, not anonymous,
  paid, scope), then the tool inside `runAsUser`.
- Unauthenticated: 401 with `WWW-Authenticate … resource_metadata`. Missing
  scope: 403 `insufficient_scope`. Unpaid or blocked: 403 with a plain
  message. The SDK's handler checks the 2026-07-28 headers against the body
  itself but validates no `Origin` ("deliberately validation-free"), so the
  route calls the SDK's `originValidationResponse` first.
- Tool code sits beside the route, since only it uses them:
  `src/app/api/mcp/tools/{reads,sessions,scenes,elements,placements,hands,files,delete}.ts`
  and `src/app/api/mcp/server.ts`, which registers them.

## 3. Acting as the token's user

- New `src/lib/acting-user.ts`: an `AsyncLocalStorage` holding
  `{ idUser, clientId, scopes }`, with `runAsUser(…, fn)` and `actingUser()`.
- `requireUser()` in `src/lib/authorize.ts` takes the user id from
  `actingUser()` when present, in place of `getSession()`, then does what it
  does today: loads the `v_users` row and refuses a blocked status. It is
  wrapped in React's `cache()`, which passes straight through outside a
  render; a test holds that two `runAsUser` calls for different users never
  share an answer.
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
| `create_scene` / `update_scene` | `sa_createLiveScene` (with `intro` for an introduction) / `sa_setSceneText`, `sa_setLiveSceneSession`, `sa_setSceneStacks`, `sa_setRowStatus` (PENDING ↔ COMPLETE only) |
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

**Introductions** (added after this was first written): `create_scene`
takes `intro`, which `sa_createLiveScene` already accepts. The actions'
own refusals come back as tool errors: a session holds one introduction,
and an introduction stays in the session it was made in.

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
  then return the SDK's `inputRequired({ inputRequests: { confirm:
  inputRequired.elicit({ message, requestedSchema: z.object({ confirm:
  z.boolean() }) }) }, requestState })`. The message names what goes with
  the row, counted from the foreign keys listed under "Step 0 findings",
  e.g. "Delete the scene The Ferry, the 6 elements placed in it and the 2
  hands they hold?".
- `requestState` comes from the SDK's `createRequestStateCodec`
  (HMAC-SHA256, `ttlSeconds: 300`), keyed from `BETTER_AUTH_SECRET` through
  HKDF with its own label, bound (`bind`) to the token's user, the client
  and the tool, with the sha256 of the arguments as its payload. Its
  `verify` goes in `ServerOptions.requestState.verify`, so a state that is
  tampered with, expired or minted for another user, client or tool is
  refused before the tool runs; the tool then refuses one whose arguments
  differ. It is signed, not encrypted, and the payload holds nothing secret.
  No sealing code of our own is needed for it.
- Retry: `acceptedContent(ctx.mcpReq.inputResponses, "confirm", schema)`
  with `confirm: true` runs the delete action. Decline, cancel or `false`:
  nothing is deleted. A repeat of a confirmed state finds the row gone and
  says so.
- An app that cannot ask gets a refusal: "Deleting needs an AI app that can
  ask you to confirm; delete it on the board." That is an app that declares
  no elicitation capability, and any 2025-era call: the SDK's legacy shim
  would ask through a server-to-client request, which a stateless request
  has no way to answer, so `inputRequired.legacyShim` is `false`.

## 6. Uploads

`start_upload({ idStory, fileName, contentType, byteSize, attachTo? })`
checks type and size with the browser's rules (`src/lib/attachment-schemas.ts`,
`allowedUploadTypes` / `maxUploadBytes` / `uploadPrefix` in
`src/lib/image-uploads.ts`), creates the row with `sa_createAttachment`
(UPLOADING, holder attached as today), then answers by size:

- **Up to 4 MB:** a single-use link,
  `PUT /api/mcp/uploads/<token>` (new `src/app/api/mcp/uploads/[token]/route.ts`),
  with the `curl -T <file> <link>` to run. The token is HMAC-signed
  (new `src/lib/mcp-state.ts`, which also derives the `requestState` key;
  its own HKDF label): attachment id, user, pathname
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

0. **Check before building** (done 2026-12-29, see "Step 0 findings"): the
   SDK's API for `input_required`; how the handler and `requireMcpAuth`
   compose; who serves the protected-resource metadata; the plugins'
   columns; what Claude, ChatGPT and Claude Code support today; what goes
   with each deletable row.
1. Sign-in: upgrade, plugins, migration, schema, discovery routes, proxy,
   login continuation, consent page, paid check, Connected apps tab.
2. Endpoint, acting user, read tools, `mcp_tool_calls`.
3. Write tools, stale-text check, `sa_createElement` id, `sa_listSceneChat`.
4. Deletes through MRTR.
5. Uploads, both routes.
6. Docs: new `apps/web/docs/mcp.md`; `apps/web/docs/auth.md` (OAuth
   provider, consent, Connected apps, the new public paths);
   `apps/web/technologies.md` bullets for `@better-auth/mcp`,
   `@better-auth/cimd`, `@modelcontextprotocol/server`;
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
    401; each of the five user types, a guest and a blocked account (only a
    paid storyteller and an administrator pass, the rest → 403); read-only token on a write tool → 403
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
  a throwaway story made on that account for the purpose (sandbox story
  40418 no longer exists): MCP Inspector against
  `http://localhost:3000/api/mcp` for sign-in, consent and every tool; then
  `claude mcp add --transport http storyteller-local http://localhost:3000/api/mcp`
  in Claude Code for a real upload by link and by Blob token, a delete
  confirmation (if it supports MRTR), and Disconnect cutting it off.

## Step 0 findings (2026-12-29)

Read from the packages themselves (installed in a scratch folder, nothing in
the repository changed), from the local database's foreign keys, and from the
apps' own documentation.

**Packages.** `better-auth`, `@better-auth/mcp` and `@better-auth/cimd` are
at 1.7.32; `@modelcontextprotocol/server` is at 2.6.0.

- `mcp()` is the OAuth provider with the resource bound in. It leaves DCR
  off, defaults `refreshTokenReuseInterval` to 30 seconds, and answers
  `/.well-known/oauth-protected-resource[/<resource path>]` from inside the
  auth handler only.
- `requireMcpAuth(auth, handler, { resource, requiredScopes })` verifies the
  token in-process and hands the handler the JWT claims; it answers 401 with
  `WWW-Authenticate` and 403 `insufficient_scope` itself.
- The SDK's `createMcpHandler(factory, { legacy: "stateless" | "reject" })`
  returns `{ fetch(request, { authInfo }) }`, builds a fresh server per
  request, answers GET and DELETE with 405 in stateless mode, and does no
  `Origin` check. `mcp-handler` 2.6 wraps it and adds nothing needed here.
- Asking the person: `inputRequired`, `inputRequired.elicit`,
  `acceptedContent`, `ctx.mcpReq.inputResponses`, `ctx.mcpReq.requestState()`,
  `createRequestStateCodec` and `ServerOptions.requestState.verify`, as
  section 5 now uses them.

**Tables** (Better Auth field names; every table also has `id`):

- `oauthClient`: clientId (unique), clientSecret, clientDiscoveryId,
  disabled, skipConsent, enableEndSession, subjectType, scopes[],
  clientCredentialsScopes[], userId → user, createdAt, updatedAt, name, uri,
  icon, contacts[], tos, policy, softwareId, softwareVersion,
  softwareStatement, redirectUris[] (required), postLogoutRedirectUris[],
  backchannelLogoutUri, backchannelLogoutSessionRequired,
  tokenEndpointAuthMethod, applicationType, jwks, jwksUri, grantTypes[],
  responseTypes[], requirePKCE, dpopBoundAccessTokens, referenceId,
  metadata (json).
- `oauthResource`: identifier (unique), name (required), accessTokenTtl,
  refreshTokenTtl, signingAlgorithm, signingKeyId, allowedScopes[],
  customClaims (json), dpopBoundAccessTokensRequired, disabled, createdAt,
  updatedAt, policyVersion, metadata (json).
- `oauthClientResource`: clientId → oauthClient.clientId (cascade),
  resourceId → oauthResource.identifier (cascade), metadata (json),
  createdAt.
- `oauthRefreshToken`: token (unique), clientId → oauthClient.clientId,
  sessionId → session (set null), userId → user, referenceId,
  authorizationCodeId, resources[], requestedUserInfoClaims[], expiresAt,
  createdAt, revoked, rotatedAt, rotationReplayResponse,
  rotationReplayExpiresAt, authTime, confirmation (json), scopes[].
- `oauthAccessToken`: token (unique), clientId → oauthClient.clientId,
  sessionId → session (set null), userId → user, referenceId,
  authorizationCodeId, resources[], requestedUserInfoClaims[], refreshId →
  oauthRefreshToken, expiresAt, createdAt, revoked, confirmation (json),
  scopes[].
- `oauthConsent`: clientId → oauthClient.clientId, userId → user,
  referenceId, resources[], requestedUserInfoClaims[], scopes[], createdAt,
  updatedAt.
- `oauthClientAssertion`: expiresAt.
- `jwks`: publicKey, privateKey, createdAt, expiresAt, alg, crv.

**What the three apps support**, by their own documentation:

- Claude (web, desktop, mobile): uses 2026-07-28 when the server lists it,
  and on some connections the older handshake without asking. Registers by
  CIMD, then DCR. Asks the person through `input_required` on 2026-07-28
  only, with about 90 seconds to answer. Redirects to
  `https://claude.ai/api/mcp/auth_callback`.
- Claude Code (2.1.323 and later): uses 2026-07-28 over HTTP, CIMD at
  `https://claude.ai/oauth/claude-code-client-metadata`, declares form
  elicitation, and redirects to `localhost` or `127.0.0.1` on a port that
  changes each time.
- ChatGPT: prefers CIMD (`https://chatgpt.com/oauth/client.json`) and also
  does DCR. Its protocol revision and whether it can ask the person are not
  published.
- Claude and Claude Code choose CIMD only when the authorization server's
  metadata has `client_id_metadata_document_supported: true` and `"none"`
  among `token_endpoint_auth_methods_supported`. Slice 1 checks ours does.
- None of the three documents a need for a refresh-token reuse window; the
  30-second default costs nothing and stays.

What follows from that:

- `legacy: "stateless"` stays on: Claude sometimes, and possibly ChatGPT
  always, arrive on the 2025-era handshake.
- DCR stays off. All three register by CIMD, the 2026-07-28 specification
  deprecates DCR, and leaving it off means no unauthenticated endpoint that
  writes client rows. It is one option to turn on if an app turns out to
  need it.
- Deletes work from Claude and Claude Code. From ChatGPT they are expected
  to be refused with the "delete it on the board" message until it is shown
  to ask.
- The confirmation's state lasts 5 minutes, longer than Claude gives the
  person to answer.

**What goes with a deleted row** (local database, same migrations as
production), for the confirmation's wording:

- Session: its players list goes. Its scenes stay, in no session; a story
  pointing at it as current points at none.
- Scene: the elements placed in it go, with the hands those placements hold
  and their cards. Its chat lines stay, on no scene; a session pointing at it
  as current points at none.
- Element: its placements in every scene go, with its hands and their cards.
- Placement: the hands it holds go, with their cards.
- Hand: its cards go.
- File: its uses on holders and its annotations go.

**Settled while building slice 1** (2026-12-29, on the local dev server):

- The authorization server's metadata advertises
  `client_id_metadata_document_supported: true` and `"none"` among
  `token_endpoint_auth_methods_supported`, with DCR off.
- The root `.well-known` routes answer: the protected-resource document by
  passing the request to `auth.handler`, the authorization-server document
  through `oauthProviderAuthServerMetadata`.
- Claude Code's published client id is fetched and accepted, with a
  `localhost` redirect on an arbitrary port.
- A token from the flow is a JWT of type `at+jwt`, audience
  `<origin>/api/mcp`, good for 900 seconds, with a refresh token.

**What slice 1 added that the sections above do not say:**

- `@better-auth/oauth-provider` is a direct dependency: the discovery route
  and the auth client's `oauthProviderClient()` import it.
- The jwt plugin's `/token` path is in `disabledPaths`.
- The yes is enforced where it is posted, not only on the page: a `hooks.before`
  in `src/lib/auth.ts` refuses `/oauth2/consent` with `accept: true` from an
  account `mcpAccess` (`src/db/mcp-access.ts`) refuses. `mcpAccess` is the
  one check the consent and, from slice 2, every call share.
- The login form stands back when Better Auth answers a sign-in with a
  redirect: its client is already taking the browser to consent.
- The Connected apps tab is shown only to an account `canUseMcp` lets in.
  "Last used" waits for `mcp_tool_calls` in slice 2.
- With no `DATABASE_URL` (a unit test, a build), the plugin would log one error
  when `auth.ts` is first loaded, "could not seed `resources` at startup",
  and retries on first use. It is the plugin's own startup read
  (better-auth issue 11725) and fails nothing. `auth.ts` passes Better Auth
  a `logger.log` that drops that one line when its cause is the missing
  `DATABASE_URL` (`src/lib/auth-log.ts`) and hands every other line to
  Better Auth's own logger.

**Settled while building slice 2** (2026-12-29, on the local dev server):

- `requireMcpAuth` and the SDK's `createMcpHandler` compose as section 2
  says. A token signed in-process with the app's key passes; one for
  another audience is refused with 401.
- Both protocol revisions answer from the one factory: a 2026-07-28 call
  (envelope in `params._meta`, with the `Mcp-Method` and `Mcp-Name` headers)
  as one JSON body, a 2025-era call statelessly as an event stream.
- The per-tool scope is the SDK's own `scopeChallenge: requireScopes(…)` on
  `registerTool`: a token without `stories:read` gets 403 with
  `insufficient_scope` in `WWW-Authenticate`, on both protocol
  revisions. No route-level `requiredScopes` is set.

**What slice 2 added that the sections above do not say:**

- `requireUser()` no longer wraps the acting user's lookup in `cache()` at
  all: only the session's lookup is cached, so the risk the plan named
  cannot arise. `src/lib/acting-user.test.ts` holds it.
- The endpoint is three files: `route.ts` (Origin check, token check),
  `serve.ts` (consent still exists, `mcpAccess`, `runAsUser`) and `tool.ts`
  (how a tool is registered: scope, answer or refusal as text, the
  `mcp_tool_calls` row).
- A disconnected app gets 401 with `invalid_token` and `resource_metadata`,
  so it goes back to ask; an account that may not use the server gets 403
  with the reason.
- `mcp_tool_calls.id_story` references `stories` with `ON DELETE SET NULL`;
  `client_id` is deliberately no foreign key.
- The session's chat is its own action, `sa_listSessionChat`, beside
  `sa_listSceneChat`, not a second argument to it.
- `get_story` lists the stat block systems by id and label only; the
  definitions are left for `set_stat_blocks` to bring when it needs them.
- The architecture test's live-play list also names `sa_postChat`.
- The Connected apps tab now shows when each app was last used.

**What slice 3 added that the sections above do not say** (2026-12-29):

- The 13 write tools are `src/app/api/mcp/tools/writes.ts`; what they
  share with the reads (`tellsStory`, `atTheTable`) is `tools/shared.ts`.
- A text field to replace is sent as `{ was, to }`. The stale-text check
  covers the names as well as the fields section 4 lists. A refusal names
  each field that moved and how it reads now.
- `update_scene` and `update_placement` call several actions one after
  another, so they are not one transaction: a refusal part-way names the
  parts already saved.
- The table guard also covers a scene's stacks, and the stat blocks and
  hands of a placement in the scene at the table.
- `update_element` does not change an element's kind or audio mode.
- `copy_scene_elements` copies every placement of the source when none is
  named; `sa_listCopySourceScenes` is not called, since `list_scenes` and
  `get_scene` already give the AI what the popover's list gives a person.
- `add_hand` is from a hand template only, as the table above says; the
  templates on offer are in `get_element` (`handTemplates`).
- Reads changed to serve the writes: `get_scene` gives the notes (read
  through `sa_getStoryboardScene`), `atTheTable`, and each placement's
  `idElement`; `get_story` takes `statBlockDefinitions`.
- `responseMode` is left to the SDK's default: naming `json` made the SDK
  print a warning each time the handler was built.

**What slice 4 added that the sections above do not say** (2026-12-29):

- The delete tool is `src/app/api/mcp/tools/deletes.ts`; the signed state
  is `src/lib/mcp-state.ts` (`confirmState`, and `derivedKey` for slice 5's
  upload links). `BETTER_AUTH_SECRET` is now in `src/lib/env.ts`'s schema.
- The state is bound to the token's user and the app. The tool's name and
  the digest of the arguments are its payload, which the tool compares.
- The tool takes `idStory`, `what`, `id` and, for a placement, a hand and
  file-on-holder, a `holder` (kind and id): the scene, the element or
  placement, or what the file comes off.
- An app that cannot ask is refused by the tool itself, reading the
  capabilities on the request, before the row is looked for. An app that
  offers only URL elicitation counts as one that cannot.
- A yes that arrives with no state is asked again, not acted on.
- A no, a decline and a cancel answer `{ deleted: false }` and are recorded
  as a call that went through; the round that only asks is not recorded.
- The scene at the table, an element placed in it, a placement in it, a
  hand on such a placement and a file taken off either are refused. A
  file's own delete is not held to the table.
- A file is deleted with its drawing (`dropDrawing`), which the question
  says.

**What slice 5 added that the sections above do not say** (2026-12-29):

- The tools are `src/app/api/mcp/tools/uploads.ts`; the link's route is
  `src/app/api/mcp/uploads/[token]/route.ts`; the link's token is
  `signUploadLink` / `readUploadLink` in `src/lib/mcp-state.ts`.
- The link's token also names the app. The route makes the checks a tool
  call makes (`mayActFor` in `serve.ts`: consent still there, account still
  a paid storyteller or administrator), so disconnecting the app ends its
  links too.
- A file's name may hold no slash, so an upload cannot be put under the
  profile pictures' or previews' folders, which have other limits.
- The link takes a body of exactly the size `start_upload` was told, and
  sends the path and content type it was signed with, never the request's.
- "Single use" is the row's status: once it is READY or ERROR the link is
  refused. Two uploads sent at the same moment could both reach Blob; the
  row keeps one address and the other file is left for the blob sweep.
- The Blob token is limited to the one content type and the size given.
- `finish_upload` takes `idStory`, and `failed: true` to mark the row as
  failed. It refuses any address outside the caller's own upload folder
  (the action alone would also take a typed link), and a row that is not
  waiting.
- A PDF uploaded this way has no first-page preview: the browser draws it.
- `update_file` takes `fileName`, `tags`, `resource`, and with `holder`
  either `attach` or `cover`; `cover` with no holder is the story's cover;
  `soundOf` gives an audio file to an Audio element. Everything is checked
  before anything is written. `sa_setElementImage` and
  `sa_clearLiveSceneCover` are not used: the first is the ELEMENT cover,
  the second is live play.
- A holder that is the scene at the table, or placed in it, is refused by
  `start_upload` and `update_file`, as by `delete`.
- The link's PUT is not written to `mcp_tool_calls`; the `start_upload`
  call is.

**What slice 6 added** (2026-12-29): the server as built is described in
`apps/web/docs/mcp.md`, its sign-in in `apps/web/docs/auth.md` ("AI apps"),
and the reasons in `docs/adr/0004-mcp-tools-act-as-the-token-user-through-server-actions.md`.
Where those and the sections above differ, they are right. `mcp-handler` was
never added, so `technologies.md` has no bullet for it.

**What the review changed** (2026-12-29): text the players can write is
marked in the answers and the instructions; an upload must begin as its
declared type and sit in our own Blob store; only listed apps may connect;
the table guard also covers an element placed at the table and filing the
table's scene under another session; stat blocks are sent as plain values
and merged, with `get_stat_block_template` giving an example; lists take
`offset` and `limit`; a placement is one object everywhere; creating takes
one call. `apps/web/docs/mcp.md` has each of these.

**Still not settled**: ChatGPT's revision and elicitation (end-to-end check).
