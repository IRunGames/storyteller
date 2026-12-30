# ADR 0004: MCP tools act as the token's user, through the server actions the pages call

Date: 2026-12-29. Status: accepted.

## Context

A paid storyteller can connect an AI app to their account through an MCP
server, to prepare a story and write it up: sessions, scenes, elements,
placements, hands and files, on their own stories only
(`apps/web/docs/mcp.md`).

Every read and write in the web app is a server action that begins with a
gate (`requireAccount()` or `requireUser()`), then checks the story is the
caller's, validates with a zod schema, and publishes to the players' tables
where a change shows there. Those checks have been built up page by page and
are held by the database tests. The gate reads the session cookie. An MCP
request has no cookie: it carries an OAuth access token.

The AI is also a different kind of caller from a person at a page. It can
act on text it read some time ago, it can be steered by what it reads in a
story, and it runs commands on a machine our server never sees.

## Decision

- **Tools call the existing server actions.** A tool is the actions it calls
  and what it makes of their answers; it has no queries of its own beyond
  placing a thing in its story. Every rule an action enforces for a page it
  enforces for the AI, and a rule added to an action later reaches both.
- **The token's user is carried to the gate, not passed to the actions.**
  The endpoint verifies the token, then runs the tools inside
  `runAsUser({ idUser, clientId, scopes })`, an `AsyncLocalStorage`.
  `requireUser()` takes the user from it when it is set, in place of the
  session, and goes on as before. No action's signature changed. Only code
  under `src/app/api/mcp/` may call `runAsUser`, which an architecture test
  holds.
- **What a token cannot say is read on every call:** the person's consent to
  the app still exists, and the account is still active and a paid
  storyteller or an administrator. Disconnecting an app or downgrading an
  account takes effect on the next call, inside the access token's fifteen
  minutes.
- **The limits that are about the AI sit in the tools,** in front of the
  actions:
  - the story must be the caller's own, since several read actions also
    answer a story's players;
  - a text field is replaced only if it still reads as the AI last read it;
  - the scene at the table takes changes to its text only, and no tool
    changes a session's status;
  - a delete runs only after the person answers a question our server asks
    through the app, with a signed state binding the answer to that user,
    app and arguments. An app that cannot ask is refused;
  - nothing that plays the game is reachable: an architecture test fails if
    a tool imports one of those actions.
- **Files go around the AI's token.** A small file is PUT to a single-use
  link we sign; a large one goes straight to Blob with a token for one path,
  type and size. The shell that sends the file never holds the access token.
  Either way the file must begin as its declared type begins and end up in
  our own store before it is marked ready.
- **The AI app names itself with a Client ID Metadata Document**, and only
  apps on a short list of origins are let in. Dynamic Client Registration is
  off. Asking to connect needs no sign-in and a document fetched is kept as
  a client row, so the list is what stops a stranger filling that table.
- **Text the players wrote is marked as theirs.** The tools say which fields
  a player can have written and the instructions say such text is never an
  instruction. This lowers the chance a model acts on it; it does not remove
  it, so what a tool can do without the person stays small.

## Considered options

- A separate REST or service layer under both the pages and the tools: the
  cleanest boundary, but every action would be rewritten onto it and its
  checks moved, for no change a storyteller would see.
- Tools with their own queries: quick to write, and every ownership check,
  status rule and publish would exist twice and drift.
- Passing the user to each action as an argument: explicit, but it changes
  every in-scope action's signature, and an exported server action that takes
  a user id is one a browser could call with someone else's.
- Trusting the AI app's own confirmation before a delete: the app decides
  whether to ask, and text in a story could talk it into not asking. Asking
  from our server means the delete waits on a yes to a question we worded,
  for exactly the arguments sent. The app still shows it: an app that
  answered for the person would not be caught.
- Opaque access tokens looked up on each call: revocation would be exact,
  but the consent lookup already gives that, and a signed token bound to the
  endpoint's address is what the MCP specification asks for.

## Consequences

- An action reached by a tool must stay free of `cookies()`, `headers()`,
  `redirect()` and `revalidatePath`. The in-scope ones are; a new tool must
  check the actions it calls.
- A tool that calls several actions is not one transaction: `update_scene`
  and `update_placement` can save some parts and refuse the rest, and say
  which.
- The stale-text check reads and then writes, so a browser edit landing
  between the two is overwritten. That window is accepted.
- Deletes do not work from an app that cannot show a form, and from any app
  on the 2025-era protocol. The board remains the way.
- A change made by the AI is recorded on the rows as the storyteller's own
  (`id_updated_by_user`); that an app made it is in `mcp_tool_calls`, by
  call, not by row.
- An access token works only on the deployment that issued it, so a preview
  deployment needs its own connection.
- Live play through an AI would need its own decision: the table guard and
  the import ban would have to be reopened, not worked around.
