# Authentication

How sign-up, sign-in and route protection work in the web app.

## Stack

| Piece                                          | What it does                                                                          |
| ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| [better-auth](https://better-auth.com) 1.7.x   | Issues sessions, hashes passwords, runs the OAuth dance                               |
| Drizzle adapter                                | Lets Better Auth read/write our own tables instead of its default ones                |
| node-postgres (`pg`)                           | The driver, pointed at the `irun` schema                                              |
| Next.js 16 App Router                          | Route groups for access tiers, `proxy.ts` for the cheap gate                          |
| Chakra UI v3                                   | The forms                                                                             |
| `@better-auth/mcp`, `@better-auth/cimd`, `jwt` | An OAuth 2.1 authorization server for AI apps; see [AI apps](#ai-apps-the-mcp-server) |

Two sign-in methods are enabled:

1. **email + password** (minimum 8 characters)
2. **Google OAuth**
3. a **guest**, someone who followed a story's join link (see [Guests](#guests)).

## Routes

Route groups set the access tier. The group name is not part of the URL.

### Public pages

These are the only pages reachable without a session.

| URL                        | Source                                                                            | Who can reach it                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                        | [`(public)/page.tsx`](<../src/app/(public)/page.tsx>)                             | Anyone, signed in or not                                                                                                                   |
| `/login`                   | [`(auth)/login/`](<../src/app/(auth)/login/page.tsx>)                             | Signed-out only — signed-in users bounce to `/home`, guests excepted                                                                       |
| `/signup`                  | [`(auth)/signup/`](<../src/app/(auth)/signup/page.tsx>)                           | Signed-out only — same bounce                                                                                                              |
| `/forgot-password`         | [`(auth)/forgot-password/`](<../src/app/(auth)/forgot-password/page.tsx>)         | Signed-out only — same bounce; see [Passwords](#passwords)                                                                                 |
| `/reset-password`          | [`(public)/reset-password/`](<../src/app/(public)/reset-password/page.tsx>)       | Anyone holding a password reset link, signed in or not; see [Passwords](#passwords)                                                        |
| `/join/[code]`             | [`(public)/join/[code]/`](<../src/app/(public)/join/[code]/page.tsx>)             | Anyone holding a story's join link; see [Guests](#guests)                                                                                  |
| `/invite/[token]`          | [`(public)/invite/[token]/`](<../src/app/(public)/invite/[token]/page.tsx>)       | Anyone holding an invitation's link; see [Invitations](#invitations)                                                                       |
| `/api/auth/*`              | [`api/auth/[...all]/route.ts`](../src/app/api/auth/[...all]/route.ts)             | Better Auth's own handler                                                                                                                  |
| `/api/cron/*`              | [`api/cron/`](../src/app/api/cron/)                                               | Vercel Cron only — no session, each job checks `Authorization: Bearer $CRON_SECRET` itself: `blob-sweep` and `guest-sweep`                 |
| `/api/mcp`                 | [`api/mcp/route.ts`](../src/app/api/mcp/route.ts)                                 | An AI app holding an access token for this endpoint — no session; see [AI apps](#ai-apps-the-mcp-server)                                   |
| `/api/mcp/uploads/[token]` | [`api/mcp/uploads/[token]/route.ts`](../src/app/api/mcp/uploads/[token]/route.ts) | Anyone holding an upload link `start_upload` signed — no session; see [`mcp.md`](mcp.md#uploading-files)                                   |
| `/.well-known/oauth-*`     | [`.well-known/`](../src/app/.well-known/)                                         | Anyone — the two OAuth discovery documents an AI app reads before it sends the person to sign in                                           |
| `/images/*`                | [`public/images/`](../public/images/)                                             | Anyone — the pictures the landing, waiting and error pages paint; the proxy skips them so a visitor with no cookie sees the landing page's |

### Private pages

Everything else lives under `(app)`, whose
[`layout.tsx`](<../src/app/(app)/layout.tsx>) requires a session and mounts
`UserProvider`. Within it there are two groups; a new signed-in page goes in
one of them and is protected by being there.

| Group                      | Source                                                                              | What it holds                                                                                                                                                                                                           |
| -------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `(app)/(nav)`              | [`(nav)/layout.tsx`](<../src/app/(app)/(nav)/layout.tsx>)                           | Every signed-in page that carries the menu bar: the landing page after login (`/home`) and the sections the bar links to                                                                                                |
| `(app)/stories/[id]/play`  | [`stories/[id]/play/page.tsx`](<../src/app/(app)/stories/[id]/play/page.tsx>)       | The players' table and waiting room, with their own full-screen layout and no menu bar. The story's owner is sent on to `/stories/[id]/run`                                                                             |
| `(app)/stories/[id]/run`   | [`stories/[id]/run/page.tsx`](<../src/app/(app)/stories/[id]/run/page.tsx>)         | The storyteller's table, with the story's library down the side. Only the story's owner gets in; anyone else gets the not-found page                                                                                    |
| `(app)/stories/[id]/table` | [`stories/[id]/table/page.tsx`](<../src/app/(app)/stories/[id]/table/page.tsx>)     | The display table: the scene large, with nothing to press, for a shared screen or a guest. The story's owner and its players get in, guests included; anyone else gets the not-found page                               |
| `(app)/(nav)/admin`        | [`admin/invitations/page.tsx`](<../src/app/(app)/(nav)/admin/invitations/page.tsx>) | The administrators' tools, behind the menu bar's wrench. Anyone short of an administrator gets the not-found page, and every action checks `requireAdmin()`                                                             |
| `(app)/preview`            | [`preview/scene/[id]/page.tsx`](<../src/app/(app)/preview/scene/[id]/page.tsx>)     | A read-only look at one scene as the players would see it, keyed on the scene, opened in a new tab from the storyteller's scene selector. The story's owner and its players get in; anyone else gets the not-found page |

Every page about one story has an address under `/stories/[id]/` (except
`/sessions/[id]`, `/elements/[id]/edit` and `/preview/scene/[id]`, which
deliberately keep ids of their own), but the files sit in two folders:
`(app)/(nav)/stories/[id]/` for the pages with the menu bar (the story, its
edit form, the storyboard, the library and a scene's info and edit pages),
and `(app)/stories/[id]/` for the full-screen ones (the three tables above
and the scene builder). The tables must stay out of `(nav)`: its layout sends
a guest to `/signup`.

## The flow

```
          ┌── /signup ──► signUp.email() ──┐
visitor ──┤                                ├──► session cookie set ──► /home
          └── /login ───► signIn.email() ──┘         (or Google OAuth round trip)
```

Both forms are client components that call the Better Auth client
([`auth-client.ts`](../src/lib/auth-client.ts)), which POSTs to `/api/auth/*`.
On success the server sets an HTTP-only session cookie, and the form calls
`router.push(redirectTo)` followed by `router.refresh()` — the refresh is what
re-runs the Server Components so the layout sees the new cookie.

Each form page is a **Server Component** that reads `searchParams` and hands
`redirectTo` to a client form beside it. Doing it this way avoids
`useSearchParams` and the Suspense boundary it would otherwise require.

Google is both sign-up and sign-in — the provider decides which — so
[`GoogleButton`](../src/components/auth/google-button.tsx) is the same component
on both pages with different wording.

**A Google sign-in that fails comes back to the page it started on.** The
button hands Better Auth an `errorCallbackURL` of `/login` or `/signup`,
carrying the same `redirectTo`, and Better Auth adds `?error=<code>`. The
page looks the code up in [`authErrorMessage`](../src/lib/auth-errors.ts)
and shows the words above the form; the code itself is never shown. The
commonest is `account_not_linked`: a Google sign-in for an email that
already has an account with a password, which Better Auth refuses until
that email is verified ([Email verification](#email-verification)). A
failure Better Auth meets before it knows where the visitor came from goes
to `onAPIError.errorURL`, which is `/login` too. Without these, production
sent the visitor through Better Auth's own `/api/auth/error` to the landing
page with the code in the address and nothing said.

**Support hears of every new account.** A `databaseHooks.user.create.after`
hook in [`auth.ts`](../src/lib/auth.ts) mails support@storyteller.irun.games
the account's name, email and when it was made, in UTC
([`signup-email.ts`](../src/lib/signup-email.ts)). Hooking the user row
rather than the sign-up endpoint catches a Google sign-up too. A guest's row
is skipped; a guest who then signs up is told about as a new account. The
mail goes through `sendEmail`, so outside production it goes to
`EMAIL_NON_PRODUCTION_TO` like any other (see [Invitations](#invitations)),
and a mail that does not go out never fails the sign-up.

## How protection works

Two tiers, and you need both.

**Tier 1 — [`proxy.ts`](../src/proxy.ts)** (Next 16's name for middleware). Calls
`getSessionCookie()` to check a session cookie is _present_. This is an
optimistic filter, not a security boundary: it never touches the database, so a
stale or forged cookie passes it. It cannot query the database — this runtime
can't open a `pg` pool. All it buys is skipping a round trip to a page that
would redirect anyway.

It only guards the signed-out direction (no cookie on a protected route →
`/login`, with the page asked for, query and all, as `redirectTo`). It deliberately does _not_ bounce cookie-holders away from `/login`:
a stale cookie (session row deleted or expired while the browser still has the
token) would then loop — `(app)/layout` sends the visitor to `/login`, the proxy
sends them straight back. Better Auth tries to clear the stale cookie from
`getSession()`, but Server Components cannot set cookies, so it survives.
`(auth)/layout` does the signed-in bounce authoritatively instead.

**Tier 2 — [`requireSession()`](../src/lib/require-session.ts)**. Validates the
session against the database. This is the real boundary. It is wrapped in React
`cache()`, so a layout and the page inside it share one lookup rather than two.

### Account status

`s_users.status` runs through the Users Status Workflow
(`db/seeds/seed_s_statuses.sql`): `ACTIVE`, the default, and three ways of
being switched off, `INACTIVE`, `SUSPENDED` and `LOCKED`. An administrator
moves an account between them from the status chip on the Users page
(`sa_setUserStatus`), which records who did it in the row's
`id_updated_by_user` and in the activity log the transition trigger writes.
`requireUser()` refuses any of the three switched-off statuses alike
(`lib/user-types.ts`); which one was chosen is for the administrator, not the
gate. A guest is never switched off: `v_users` reports `guest` for an
anonymous user whatever the row's status, and a guest is deleted instead
([Guests](#guests)).

Better Auth knows nothing of the column, so a status change does not delete
the account's sessions. It takes effect on the account's next request, when
`requireUser()` reads the row and throws, and `(app)/error.tsx` offers the
sign-out.

### Why protected pages call `requireSession()` themselves

[`(app)/layout.tsx`](<../src/app/(app)/layout.tsx>) calls it, but that is only a
backstop. **A layout's `redirect()` does not stop its child pages rendering** —
Next renders layouts and pages concurrently. A page that fetches data
unconditionally will still stream that data into the response body, even though
the status line is a 307.

So every protected Server Component that touches user data calls
`requireSession()` before fetching. The layout is defence in depth, not the
guarantee.

### Open redirects

`redirectTo` arrives in a query string, so it is attacker-controlled.
[`safeRedirect()`](../src/lib/safe-redirect.ts) narrows it to a same-origin
path — `https://evil.example` and the protocol-relative `//evil.example` both
fall back to `/home`.

## Email verification

An account made with a password has an unverified email until its owner
opens a link mailed to it. Better Auth makes the link and calls
[`sendVerificationLink`](../src/lib/verification-email.ts)
(`emailVerification` in [`auth.ts`](../src/lib/auth.ts)), which mails it
through `sendEmail`, so outside production it goes to
`EMAIL_NON_PRODUCTION_TO` like any other mail. It is sent:

- on sign-up with a password (`sendOnSignUp`);
- from **Send verification email** on the profile's Sign-in tab
  ([`profile-sign-in-tab.tsx`](../src/components/profile/profile-sign-in-tab.tsx)),
  for an account made before verification mail was sent, or a link that
  ran out.

A link works for a day (`VERIFY_EMAIL_TTL_SECONDS`). Opening it marks
`email_verified` and signs its owner in (`autoSignInAfterVerification`), so a
link opened on another device lands on the page it names rather than at the
login form. That page is Home, or the page the profile was open on, with the
profile open on its Sign-in tab ([below](#coming-back-to-the-profile)). A
Google sign-up's email is verified already: Google says so.

**An unverified email does not hold sign-in back** (`requireEmailVerification:
false`): every account made before the mail was sent is unverified, and would
be locked out. What verifying buys is Google.

**Why Google needs it.** When a Google sign-in arrives for an email that
already has an account, Better Auth joins the Google account to it only when
the existing account's email is verified (`requireLocalEmailVerified`, left
at its default). Otherwise someone could sign up under another person's
address with a password of their own, wait for that person to arrive with
Google, and keep a password to the account they joined. An unverified
account is refused with `account_not_linked`, and the login page says to
sign in with the password instead.

## Connecting Google

An account made with a password can have Google joined to it while its owner
is signed in, whether or not the email is verified: **Connect Google** on the
profile's Sign-in tab calls Better Auth's `linkSocial`. Being signed in is the
proof Better Auth wants, so the verification rule above does not apply. The
Google account must be under the same email as the account
(`allowDifferentEmails` is left off); one that is not comes back with
`email_does_not_match`, and one already joined to another account with
`account_already_linked_to_different_user`. Once joined, Google signs in to
the account like its password does: each is an `s_accounts` row of its own,
`credential` for the password and `google` for Google.

### Coming back to the profile

Connecting Google and opening a verification link both leave the app and
come back to a page whose address names the profile's Sign-in tab, with what
was done or the error Better Auth added
([`profileReturnURL`](../src/lib/profile-return.ts)). The account menu reads
that address once the page is up, takes it off the address, opens the
profile on the Sign-in tab, and says what happened: a toast for a success, and
the error on the tab for a failure, where the button to try again is. A link
opened while signed out that has run out sends its owner to log in first;
the proxy keeps the query in `redirectTo`, so the profile opens with the
error once they have.

## Passwords

**Forgetting one.** "Forgot password?" under the login form's password field
opens `/forgot-password`, which asks for an email and has Better Auth mail a
link to it ([`sendPasswordResetLink`](../src/lib/password-reset-email.ts),
`sendResetPassword` in [`auth.ts`](../src/lib/auth.ts)). The page says the
same whether or not the address has an account, as Better Auth does, so it
tells nobody which addresses do. A guest's placeholder address is never
mailed. The link works for an hour, and once
(`RESET_PASSWORD_TTL_SECONDS`).

The link goes to Better Auth first, which checks the token and sends the
browser on to `/reset-password?token=…`, or `?error=INVALID_TOKEN` for a
link used or run out, where the page offers a new one. Setting the new
password there:

- signs the account out everywhere (`revokeSessionsOnPasswordReset`): a
  reset is what someone does when they think another person has their
  account;
- marks the email verified (`onPasswordReset`): opening the link proved the
  person holds it, as a verification link does, and whatever password
  someone else might have set is gone, so Google may join the account
  afterwards ([Email verification](#email-verification));
- sets a first password on an account made with Google, which has none
  until then: Better Auth adds the `credential` row.

The page then sends the visitor to `/login` with a toast. `redirectTo` rides
along the whole way, from the login form to the reset link and back.

`/reset-password` is in `(public)` rather than `(auth)`, because `(auth)`
sends anyone signed in to `/home`, and someone who has forgotten their
password may still be signed in on the device they read their mail on. It
looks like the login page all the same:
[`AuthShell`](../src/components/auth/auth-shell.tsx) draws both.

**Changing one.** The profile's Sign-in tab has a Password section
([`profile-password-section.tsx`](../src/components/profile/profile-password-section.tsx)):
the current password and a new one, through Better Auth's `changePassword`,
which signs out the account's other devices unless "Sign out my other
devices" is cleared. Under it, "Mail me a link to reset it" sends the same
reset link, for a password forgotten while still signed in. An account with
no password (made with Google) gets no form, only "Mail me a link to set
one".

## Guests

A storyteller hands out a join link from their table (the link button in the
run table's header, `sa_getOrCreateJoinLink`, with a chip once anyone has joined by
it saying how many of the plan's seats are taken): `/join/<code>`, where the code is a
random 12 characters kept on `stories.join_code`. Following it needs no
account. The join page asks for a name, offering a random one ("Ferocious
Hamster"), and its form calls one of two actions:

- a visitor with no session calls `sa_joinAsGuest`. It checks the link and
  that a seat is free, and only then makes the guest, through Better Auth's
  [anonymous plugin](https://better-auth.com/docs/plugins/anonymous) called
  from the server (`auth.api.signInAnonymous`). That makes a real `s_users` row
  with `is_anonymous` set and a placeholder email, and sets a session cookie
  like any other. The guest is then named after the name they picked and
  seated. If the last seat went meanwhile, the guest is deleted again;
- a visitor with a session (an account, or a guest joining another table)
  calls `sa_joinByLink`, which seats them as they are.

Either way the seat is a `story_players` row with `is_from_link` set. The
seats the link may give out are capped by the storyteller's plan: 3 for an
unpaid storyteller, 10 for a paid one ([`lib/join.ts`](../src/lib/join.ts)).
Invited players do not count.

The plugin's own endpoints, `/api/auth/sign-in/anonymous` and
`/api/auth/delete-anonymous-user`, are closed over HTTP (`disabledPaths` in
[`auth.ts`](../src/lib/auth.ts)), so a guest can only come from a join link.

**What a guest may do.** A guest only reads the table they joined. The pages
keep them there:

- `(nav)/layout.tsx` sends a guest to `/signup`: nothing behind the menu bar
  is theirs;
- `/stories/[id]/play` and its waiting room send a guest to
  `/stories/[id]/table`;
- `(auth)/layout.tsx` lets a guest's session through to `/login` and
  `/signup` instead of bouncing it to `/home`.

The server actions enforce it, since an action is a POST anyone holding a
cookie can make whatever the pages show. Every action starts with
`requireAccount()` ([`authorize.ts`](../src/lib/authorize.ts)), which refuses
a guest, except the few the display table and its waiting room need: reading
the story, the scene, its sessions, the chat and the live channel, keeping
the guest's presence, reading their preferences, joining by link and
leaving. Those start with `requireUser()` and are listed in
[`guest-gate.test.ts`](../src/test/guest-gate.test.ts), which fails for any
other action that lets a guest through. The realtime login a table gets
can only subscribe, so a guest cannot publish to the broker either.

**Linking.** Logging in or signing up while holding a guest's session links
it: the plugin calls `onLinkAccount` in [`auth.ts`](../src/lib/auth.ts) with
both users, then deletes the anonymous one.
[`moveGuestToUser`](../src/db/guests.ts) runs first and moves the guest's
seats, presence and chat lines to the account. It has to: `story_players`,
`user_preferences` and `user_systems` would block the delete, and `chats`
would lose its authors to `ON DELETE SET NULL`. The display table's Log in /
Sign up button carries `redirectTo=/stories/[id]/table`, and the links between
`/login` and `/signup` keep it, so the new account lands back at the table.

**Removing guests.** A guest is nothing but their seats, so a guest who
leaves a story loses their seat and presence there
([`removeGuestsFromStory`](../src/db/guests.ts)), and a guest left seated
nowhere is deleted, their session with them:

- **Leave** on the display table, or **Give up** in its waiting room
  (`sa_leaveAsGuest`), takes the guest out of that story and sends them to
  the landing page;
- **closing the display table's page** sends a beacon on `pagehide` to
  [`/api/table/leave`](../src/app/api/table/leave/route.ts). The guest goes
  AWAY at once, and `GUEST_AWAY_GRACE_MS` (10 seconds) later, unless their
  table has come back and made them PRESENT again, they are taken out of the
  story. The wait is there because a reload sends the same event: the
  reloaded table seats the guest again before it runs out;
- **the storyteller removing them**, from the list of who joined at the
  bottom of the run table's join link popover (`sa_removeLinkPlayer`). Someone
  with an account who came in by the link loses their seat and presence there
  and keeps their account;
- **ending a session** (`sa_setRowStatus` to DONE) takes every guest seated
  at the story out of it, whether or not they sat at that session. Their
  table finds it can no longer load the scene and sends them to the landing
  page;
- **anything those miss** (a browser that never sent the beacon, a guest a
  full table turned away) is caught by the daily
  [`guest-sweep`](../src/app/api/cron/guest-sweep/route.ts) cron job, which
  deletes guests more than a day old whose sessions have all expired.

Each table a deleted guest was at is told its new head count. Chat lines
guests wrote before they were refused writing stay, with no author.

## Invitations

An invitation is a link, `/invite/<token>`, that brings someone in with an
account rather than as a guest. There are two kinds, both rows of
`invitations` ([`db/invitations.ts`](../src/db/invitations.ts)):

- **A storyteller's**, to one of their stories: the Invite by Email button
  beside Invite Users (`sa_inviteToStory`). Only the story's owner may
  send one. Accepting it seats the account at the story. The seat is not a
  link seat, so it does not count against the join link's cap.
- **An administrator's**, to the app with an account type: the Invitations
  page behind the menu bar's wrench (`sa_inviteToApp`). The type is Paid
  Player or Paid Storyteller. Accepting it raises the account to that type
  and never lowers one: the smaller id is the more powerful
  ([`user-types.ts`](../src/lib/user-types.ts)), so the new type is
  `least(current, invited)`, and an administrator who accepts stays an
  administrator.

Each is emailed through Resend ([`lib/email.ts`](../src/lib/email.ts)), or
made without mail and copied as a link to send some other way. A mail that
does not go out leaves the invitation in place, and the sender is told to
copy the link instead. The link is built from `BETTER_AUTH_URL` in mail, and
from the page's own origin when copied.

Only production mails the person invited. Everywhere else (development, test,
staging, or an environment that is not set) every message goes to the address
in `EMAIL_NON_PRODUCTION_TO` instead, its subject prefixed with
`[to: <intended address>]`, so trying an invite out never reaches a stranger
with a link to someone's localhost. Without `EMAIL_NON_PRODUCTION_TO` there,
nothing is sent and the invitation's link is copied instead. Production does
not read it.

**One at a time.** An email may have one waiting invitation per story, and
one to the app. Two partial unique indexes enforce it, so two sends racing
each other cannot both get in; a second is refused with "That email already
has an invitation waiting". The indexes cannot see expiry, so an expired
invitation is revoked as the next one is made, which frees the email.
Withdrawing (a storyteller) or deleting (an administrator) frees it too.

**Accepting.** The token is what is redeemed, whatever address the account
has, so a link passed on by text, or a Google account under another address,
still works; the invited address only fills in the signup form. On the
invite page:

- someone signed in with an account presses Accept (`sa_acceptInvitation`)
  and goes on to `/stories/[id]/play` for a story, or `/home`;
- anyone else, a guest included, is offered Sign up
  (`/signup?redirectTo=/invite/<token>&email=<invited>`) or Log in, and comes
  back to the invite page to accept. Google's `callbackURL` carries the same
  `redirectTo`. There is no guest step, and one accept path serves every way
  of signing in;
- a used, withdrawn or expired link says it is no longer valid.

Accepting locks the row for its transaction, so one link opened in two tabs
is accepted once. A link lasts `INVITE_TTL_DAYS` (14 days); an administrator
can set a later day from the Edit dialog, which also brings an expired
invitation back. An accepted invitation cannot be edited. Deleting one
removes only the record; the seat or type it gave stays.

## AI apps (the MCP server)

A paid storyteller or an administrator can connect an AI app to their
account. What the app can then do is in [`mcp.md`](mcp.md); this section is
the sign-in.

Better Auth is also an OAuth 2.1 authorization server here, through three
plugins in [`auth.ts`](../src/lib/auth.ts): `mcp()` (the provider, with the
MCP endpoint bound in as the resource), `cimd()` and `jwt()`.

```
AI app ──► /.well-known/oauth-protected-resource/api/mcp      which server signs people in
       ──► /.well-known/oauth-authorization-server/api/auth   where its endpoints are
       ──► /api/auth/oauth2/authorize   (PKCE, client_id = the app's metadata document)
             └─► /login if signed out ─► /connect: Allow or Deny
       ◄── code ──► /api/auth/oauth2/token ──► access token + refresh token
       ──► POST /api/mcp   Authorization: Bearer <access token>
```

- **The app names itself with a document.** Its client id is the https
  address of a Client ID Metadata Document, fetched and checked when it first
  asks (`cimd`, profile `mcp-2026-07-28`); the fetch refuses any address not
  on the public internet. Only a document on an origin listed in
  `MCP_CLIENT_ORIGINS` ([`mcp-config.ts`](../src/lib/mcp-config.ts)) is
  fetched at all: asking to connect needs no sign-in and a fetched document
  is kept as a client row, so without the list a stranger could fill that
  table. Dynamic Client Registration is off, and so are the provider's
  client endpoints (`disabledPaths`: `/oauth2/create-client`,
  `update-client`, `delete-client`, `client/rotate-secret`,
  `client/rotate-keys`, `register`), which would let any signed-in account
  make a client of its own under any name. The consent hook and every MCP
  call (`mayActFor`) check the list again, so a client off it can neither be
  said yes to nor acted for.
- **The Gemini CLI is the one app with a row of our own.** It publishes no
  document, so `ensureGeminiClient`
  ([`mcp-clients.ts`](../src/db/mcp-clients.ts)) makes its public client
  (`gemini-cli`, loopback redirects only) when its sign-in begins, and
  `MCP_CLIENT_IDS` lets that id in. Setup is in [`mcp.md`](mcp.md).
- **A new password disconnects every app.** `onPasswordReset`, and a
  password change with "sign out my other devices" ticked, call
  `disconnectAllApps` ([`mcp-access.ts`](../src/db/mcp-access.ts)): an app
  connected by whoever held the old password would otherwise keep its
  refresh token for thirty days.
- **Scopes:** `stories:read`, `stories:write` and `offline_access`
  ([`mcp-config.ts`](../src/lib/mcp-config.ts)). No OpenID scopes: an app is
  given the stories, never the account's name or email.
- **Tokens:** the access token is a signed JWT (`at+jwt`) good for 15 minutes
  and bound to `<BETTER_AUTH_URL>/api/mcp` as its audience, so another
  deployment refuses it. The refresh token lasts 30 days and is rotated.
- **Login carries on to consent.** `loginPage` is `/login`; the auth client's
  `oauthProviderClient()` takes an email sign-in on to `/connect`, and the
  login form stands back when Better Auth answers a sign-in with a redirect.
- **Consent** is [`(nav)/connect/`](<../src/app/(app)/(nav)/connect/page.tsx>).
  It verifies the signed query, shows the app's name beside the host of its
  client id (the name is the app's own claim), and the scopes in plain words.
  An account that may not use the server sees why and can only Deny.
- **The yes is enforced where it is posted.** A `hooks.before` in `auth.ts`
  refuses `/oauth2/consent` with `accept: true` from an account `mcpAccess`
  ([`mcp-access.ts`](../src/db/mcp-access.ts)) refuses, so the page is not
  the only gate.
- **Every call checks again.** The token is verified in-process, then the
  consent must still exist and `mcpAccess` must still pass
  ([`serve.ts`](../src/app/api/mcp/serve.ts)). A status change or a
  downgrade therefore reaches a connected app on its next call, without
  waiting for its token to run out.
- **Connected apps** is a tab in the profile dialog, shown to accounts
  `canUseMcp` lets in: each app, what it was allowed, when, and when it last
  called a tool. Disconnect asks first, then `sa_disconnectApp` deletes the
  consent and every token that app holds for the account in one transaction.
  Deleting the consent alone would leave the refresh token.

`proxy.ts` leaves `/api/mcp` and `/.well-known/` alone: an AI app calls them
with no cookie and must get their own answers, not a redirect to `/login`.
The MCP endpoint, the upload link and the protected-resource document are
route handlers with no session gate;
[`guest-gate.test.ts`](../src/test/guest-gate.test.ts) lists each by name
with what stands in for one.

## Storage

Better Auth's four models map onto our own tables in the `irun` schema via
[`db/schema.ts`](../src/db/schema.ts): `s_users`, `s_sessions`, `s_accounts`,
`s_verifications`. The exported names stay singular because the Drizzle adapter
looks tables up by those keys; the SQL names are ours.

Primary keys are `uuidv7()` defaults generated by Postgres, not the app — v7 is
time-ordered, so inserts append to the right edge of the index. Password hashes
live in `accounts.password`; a Google-only user simply has no password there.

The OAuth plugins' models are named the same way: `s_oauth_clients`,
`s_oauth_resources`, `s_oauth_client_resources`, `s_oauth_refresh_tokens`,
`s_oauth_access_tokens`, `s_oauth_consents`, `s_oauth_client_assertions` and
`s_jwks` ([`create_oauth_tables.sql`](../../../db/custom/create_oauth_tables.sql)).

dbmate owns the schema (see [`db/README.md`](../../../db/README.md)).
`schema.ts` describes what dbmate already built — it is not the source of truth.

## Current gaps

- **An unverified email does not block sign-in.** Verification is mailed and
  offered ([Email verification](#email-verification)), but nothing requires
  it beyond Google joining an account with a password.
- **Google sign-in is optional per environment.** It needs
  `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` ([`.example.env`](../.example.env)).
  With no client id or secret, Better Auth refuses the Google sign-in when it is tried
  (`CLIENT_ID_AND_SECRET_REQUIRED`) and email sign-in is unaffected
  ([`auth.ts`](../src/lib/auth.ts)). The button is still drawn and shows the
  refusal under itself.

## Local setup

`DATABASE_URL` must use `options=-c search_path=irun`, **not** the
`search_path=irun` form that [`db/.env`](../../../db/.env) uses. dbmate's Go
driver understands the latter; node-postgres silently drops unknown connection
parameters and would resolve to the `public` schema and find no tables.

```
DATABASE_URL=postgres://localhost:5432/runner?sslmode=disable&options=-c%20search_path%3Dirun
```
