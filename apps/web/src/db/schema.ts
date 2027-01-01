import { relations, sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  interval,
  jsonb,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { AnnotationOp } from "@/lib/annotation-schemas";
import type { AudioMode } from "@/lib/audio";
import type { UserPreferenceMap } from "@/lib/user-preference-schemas";
import type { UserStatus } from "@/lib/user-types";

// The exported names (user, session, account, verification) are Better Auth's
// model names and must stay singular — the Drizzle adapter looks the tables up
// by these keys. SQL table and column names are ours; the adapter only ever
// touches Drizzle Column objects, never bare identifier strings, so the two
// naming schemes are free to disagree.
//
// Primary keys carry no value from the app: `generateId: "uuid"` in auth.ts
// means Postgres generates them via DEFAULT uuidv7() (db/custom/
// create_auth_tables.sql). uuidv7 is time-ordered, so inserts append to the
// right edge of the primary key index instead of scattering across it.

export const user = pgTable("s_users", {
  // Better Auth field -> s_users column
  id: uuid("id_user")
    .primaryKey()
    .default(sql`uuidv7()`),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),

  // Columns the app owns. Better Auth ignores these; to read them off the
  // session user, declare them in `user.additionalFields` in auth.ts too.
  nickName: varchar("nick_name"),
  lastLogin: timestamp("last_login", { withTimezone: true }).defaultNow().notNull(),
  hoursPlayed: doublePrecision("hours_played").default(0).notNull(),
  idUserType: integer("id_user_type").default(-10).notNull(),
  tags: integer("tags"),
  // The Users Status Workflow's key (db/STATUS_WORKFLOWS.md, seeded in
  // db/seeds/seed_s_statuses.sql): ACTIVE, INACTIVE, SUSPENDED or LOCKED,
  // upper case as every workflow key is. The database's CHECK and
  // transition trigger guard it; v_users hands the app the lower-case word.
  status: varchar("status").default("ACTIVE").notNull(),
  // Added by the metatable (migrations/20261102183912). Null for a sign-up,
  // which has no author; id_updated_by_user is the administrator who last
  // changed the status, and the transition trigger copies it into the
  // activity log entry it writes for the change.
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
  // What the user writes about themselves on their profile; null until then.
  bio: text("bio"),
  // A guest who came in by a story's join link without an account, made and
  // read by Better Auth's anonymous plugin (lib/auth.ts). Such a user may only
  // be at the tables they joined; see docs/auth.md.
  isAnonymous: boolean("is_anonymous").default(false).notNull(),
  // Whether the user's PNG uploads are stored as they are; for everyone else
  // the browser converts a PNG to WebP first and the upload route refuses a
  // PNG (lib/image-uploads.ts allowedUploadTypes). Set by an administrator.
  isPngAllowed: boolean("is_png_allowed").default(false).notNull(),
  // name, email and nick_name joined for lookups, built by the database from
  // the search_fields recipe on the s_users row of _tables
  // (db/migrations/20260923181837_add_users_search_text.sql). Generated, so
  // an insert or update never names it.
  searchText: text("search_text").generatedAlwaysAs(
    sql`immutable_concat_ws(' ', name, email, nick_name)`,
  ),
});

// s_users with the name of each account's type and its status worked out
// (db/views/v_users.sql). What requireUser() reads, so every server action's
// user carries both, and what the administrators' Users page lists. The
// columns repeat the table's, with the same nullability, so DbUser keeps the
// types the table gave it; a column added to s_users is added here and the
// view rebuilt (`just view v_users`).
export const vUsers = pgView("v_users", {
  id: uuid("id_user").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
  nickName: varchar("nick_name"),
  lastLogin: timestamp("last_login", { withTimezone: true }).notNull(),
  hoursPlayed: doublePrecision("hours_played").notNull(),
  idUserType: integer("id_user_type").notNull(),
  tags: integer("tags"),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
  bio: text("bio"),
  isAnonymous: boolean("is_anonymous").notNull(),
  isPngAllowed: boolean("is_png_allowed").notNull(),
  searchText: text("search_text"),
  // The s_user_types name for idUserType.
  userTypeName: varchar("user_type_name").notNull(),
  // 'guest' for an anonymous user, else the row's workflow status in lower
  // case: 'active', 'inactive', 'suspended' or 'locked'.
  status: text("status").$type<UserStatus>().notNull(),
}).existing();

export const session = pgTable(
  "s_sessions",
  {
    id: uuid("id_session")
      .primaryKey()
      .default(sql`uuidv7()`),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: uuid("id_user")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("s_sessions_id_user_idx").on(table.userId),
    index("s_sessions_expires_at_idx").on(table.expiresAt),
  ],
);

export const account = pgTable(
  "s_accounts",
  {
    id: uuid("id_account")
      .primaryKey()
      .default(sql`uuidv7()`),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: uuid("id_user")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", {
      withTimezone: true,
    }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", {
      withTimezone: true,
    }),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("s_accounts_id_user_idx").on(table.userId)],
);

export const verification = pgTable(
  "s_verifications",
  {
    id: uuid("id_verification")
      .primaryKey()
      .default(sql`uuidv7()`),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("s_verifications_identifier_idx").on(table.identifier)],
);

// ---------------------------------------------------------------------------
// The MCP server's sign-in (docs/mcp.md): Better Auth's OAuth authorization
// server and the jwt plugin's keys, built by db/custom/create_oauth_tables.sql.
// Better Auth owns every column. The export names are the plugins' model
// names and the keys their field names, which is how the adapter finds them;
// only `id`, `userId` and `sessionId` map to columns named our way.
// ---------------------------------------------------------------------------

export const oauthClient = pgTable(
  "s_oauth_clients",
  {
    id: uuid("id_oauth_client")
      .primaryKey()
      .default(sql`uuidv7()`),
    clientId: text("client_id").notNull().unique(),
    clientSecret: text("client_secret"),
    clientDiscoveryId: text("client_discovery_id"),
    disabled: boolean("disabled").default(false),
    skipConsent: boolean("skip_consent"),
    enableEndSession: boolean("enable_end_session"),
    subjectType: text("subject_type"),
    scopes: text("scopes").array(),
    clientCredentialsScopes: text("client_credentials_scopes").array(),
    userId: uuid("id_user").references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
    name: text("name"),
    uri: text("uri"),
    icon: text("icon"),
    contacts: text("contacts").array(),
    tos: text("tos"),
    policy: text("policy"),
    softwareId: text("software_id"),
    softwareVersion: text("software_version"),
    softwareStatement: text("software_statement"),
    redirectUris: text("redirect_uris").array().notNull(),
    postLogoutRedirectUris: text("post_logout_redirect_uris").array(),
    backchannelLogoutUri: text("backchannel_logout_uri"),
    backchannelLogoutSessionRequired: boolean("backchannel_logout_session_required"),
    tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
    applicationType: text("application_type"),
    jwks: text("jwks"),
    jwksUri: text("jwks_uri"),
    grantTypes: text("grant_types").array(),
    responseTypes: text("response_types").array(),
    requirePKCE: boolean("require_pkce"),
    dpopBoundAccessTokens: boolean("dpop_bound_access_tokens").default(false),
    referenceId: text("reference_id"),
    metadata: jsonb("metadata"),
  },
  (table) => [index("s_oauth_clients_id_user_idx").on(table.userId)],
);

export const oauthResource = pgTable("s_oauth_resources", {
  id: uuid("id_oauth_resource")
    .primaryKey()
    .default(sql`uuidv7()`),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes").array(),
  customClaims: jsonb("custom_claims"),
  dpopBoundAccessTokensRequired: boolean("dpop_bound_access_tokens_required").default(false),
  disabled: boolean("disabled").default(false),
  createdAt: timestamp("created_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  policyVersion: integer("policy_version").default(1),
  metadata: jsonb("metadata"),
});

export const oauthClientResource = pgTable(
  "s_oauth_client_resources",
  {
    id: uuid("id_oauth_client_resource")
      .primaryKey()
      .default(sql`uuidv7()`),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    resourceId: text("resource_id")
      .notNull()
      .references(() => oauthResource.identifier, { onDelete: "cascade" }),
    metadata: jsonb("metadata"),
    createdAt: timestamp("created_at", { withTimezone: true }),
  },
  (table) => [
    index("s_oauth_client_resources_client_id_idx").on(table.clientId),
    index("s_oauth_client_resources_resource_id_idx").on(table.resourceId),
  ],
);

export const oauthRefreshToken = pgTable(
  "s_oauth_refresh_tokens",
  {
    id: uuid("id_oauth_refresh_token")
      .primaryKey()
      .default(sql`uuidv7()`),
    token: text("token").notNull().unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: uuid("id_session").references(() => session.id, { onDelete: "set null" }),
    userId: uuid("id_user")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }),
    revoked: timestamp("revoked", { withTimezone: true }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    rotationReplayResponse: text("rotation_replay_response"),
    rotationReplayExpiresAt: timestamp("rotation_replay_expires_at", { withTimezone: true }),
    authTime: timestamp("auth_time", { withTimezone: true }),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("s_oauth_refresh_tokens_client_id_idx").on(table.clientId),
    index("s_oauth_refresh_tokens_id_session_idx").on(table.sessionId),
    index("s_oauth_refresh_tokens_id_user_idx").on(table.userId),
    index("s_oauth_refresh_tokens_authorization_code_id_idx").on(table.authorizationCodeId),
  ],
);

export const oauthAccessToken = pgTable(
  "s_oauth_access_tokens",
  {
    id: uuid("id_oauth_access_token")
      .primaryKey()
      .default(sql`uuidv7()`),
    token: text("token").unique(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    sessionId: uuid("id_session").references(() => session.id, { onDelete: "set null" }),
    userId: uuid("id_user").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    authorizationCodeId: text("authorization_code_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    refreshId: uuid("refresh_id").references(() => oauthRefreshToken.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }),
    revoked: timestamp("revoked", { withTimezone: true }),
    confirmation: jsonb("confirmation"),
    scopes: text("scopes").array().notNull(),
  },
  (table) => [
    index("s_oauth_access_tokens_client_id_idx").on(table.clientId),
    index("s_oauth_access_tokens_id_session_idx").on(table.sessionId),
    index("s_oauth_access_tokens_id_user_idx").on(table.userId),
    index("s_oauth_access_tokens_authorization_code_id_idx").on(table.authorizationCodeId),
    index("s_oauth_access_tokens_refresh_id_idx").on(table.refreshId),
  ],
);

export const oauthConsent = pgTable(
  "s_oauth_consents",
  {
    id: uuid("id_oauth_consent")
      .primaryKey()
      .default(sql`uuidv7()`),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClient.clientId, { onDelete: "cascade" }),
    userId: uuid("id_user").references(() => user.id, { onDelete: "cascade" }),
    referenceId: text("reference_id"),
    resources: text("resources").array(),
    requestedUserInfoClaims: text("requested_user_info_claims").array(),
    scopes: text("scopes").array().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }),
  },
  (table) => [
    index("s_oauth_consents_client_id_idx").on(table.clientId),
    index("s_oauth_consents_id_user_idx").on(table.userId),
  ],
);

export const oauthClientAssertion = pgTable("s_oauth_client_assertions", {
  id: uuid("id_oauth_client_assertion")
    .primaryKey()
    .default(sql`uuidv7()`),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const jwks = pgTable("s_jwks", {
  id: uuid("id_jwk")
    .primaryKey()
    .default(sql`uuidv7()`),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  alg: text("alg"),
  crv: text("crv"),
});

// ---------------------------------------------------------------------------
// Story tables. Built by dbmate (db/custom/create_foundation_tables.sql and
// later migrations); described here so the app can query them with types.
// ---------------------------------------------------------------------------

// Each primary key below carries the same DB-generated default the live
// sequence/identity produces, so inserts may omit it (see the uuid PKs above,
// which do the same with `.default(sql\`uuidv7()\`)`).

export const systems = pgTable("systems", {
  idSystem: integer("id_system")
    .primaryKey()
    .default(sql`nextval('systems_id_system_seq'::regclass)`),
  systemName: varchar("system_name").notNull(),
  systemVersion: varchar("system_version"),
  variant: varchar("variant"),
  // The tags a new scene of a story run in this system starts with, when the
  // story has none of its own; see db/functions/standard_tags_for_story.sql.
  standardTags: text("standard_tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // The groups of stats an element run in this system can carry
  // (lib/stat-blocks.ts). Read through statBlockDefinitionSchema rather than
  // typed here, as chats.roll is, since a row's jsonb is only as sound as
  // what last wrote it.
  statBlockDefinition: jsonb("stat_block_definition")
    .default(sql`'{"groups":[]}'::jsonb`)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

export const stories = pgTable("stories", {
  idStory: integer("id_story")
    .primaryKey()
    .default(sql`nextval('stories_id_story_seq'::regclass)`),
  title: varchar("title").notNull(),
  summary: text("summary"),
  hoursPlayed: doublePrecision("hours_played").default(0).notNull(),
  idSystem: integer("id_system"),
  isActive: boolean("is_active").default(true).notNull(),
  isLookingForPlayers: boolean("is_looking_for_players").default(false).notNull(),
  // Anyone signed in may read its sessions and played scenes; otherwise only
  // the storyteller and its players (db/story-access.ts).
  isPublic: boolean("is_public").default(false).notNull(),
  lastPlayed: timestamp("last_played", { withTimezone: true }).defaultNow().notNull(),
  // The session currently at the table, if any; null between sessions.
  // story_sessions keeps the history, this is only the one in progress.
  idStorySession: integer("id_story_session"),
  // The tags each new scene of the story starts with, ahead of its system's;
  // see db/functions/standard_tags_for_story.sql.
  standardTags: text("standard_tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // A retired story is archived rather than deleted. The database stamps
  // archived_at as is_archived turns on and clears both it and
  // id_archived_by_user as it turns off (set_archived_at and
  // clear_archived_by_on_unarchive on stories); the app only sets the
  // archiver on the way in.
  isArchived: boolean("is_archived").default(false).notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  idArchivedByUser: uuid("id_archived_by_user"),
  // The code in the story's join link, /join/<code>; null until the
  // storyteller first asks for the link (sa_getOrCreateJoinLink).
  joinCode: text("join_code").unique(),
  // title, summary and standard_tags joined for the Stories page's search,
  // built by the database from the search_fields recipe on the stories row
  // of _tables (db/migrations/..._add_stories_search_text.sql). Generated,
  // so an insert or update never names it.
  searchText: text("search_text").generatedAlwaysAs(
    sql`immutable_concat_ws(' ', title, summary, immutable_array_to_string(standard_tags, ' '))`,
  ),
  // The story's own copy of its system's statBlockDefinition, read in its
  // place wherever the story's elements are (db/stat-block-systems.ts); null
  // reads the system's. Untyped for the reason systems.statBlockDefinition is.
  statBlockDefinition: jsonb("stat_block_definition"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// id_story is bigint on the child tables but integer on stories itself; mode
// "number" keeps both sides comparable in the query builder.
export const storyPlayers = pgTable("story_players", {
  idStoryPlayer: integer("id_story_player")
    .primaryKey()
    .default(sql`nextval('story_players_id_story_player_seq'::regclass)`),
  idStory: bigint("id_story", { mode: "number" }).notNull(),
  idUser: uuid("id_user").notNull(),
  idCharacter: bigint("id_character", { mode: "number" }),
  hoursPlayed: doublePrecision("hours_played"),
  joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
  // Seated through the story's join link; the storyteller's plan caps how
  // many of these a story has (lib/join.ts).
  isFromLink: boolean("is_from_link").default(false).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

export const storyFavorites = pgTable("story_favorites", {
  idStoryFavorite: integer("id_story_favorite").primaryKey().generatedByDefaultAsIdentity(),
  idStory: bigint("id_story", { mode: "number" }).notNull(),
  idUser: uuid("id_user").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A link between two scenes of a story, listed from either end in the Linked
// scenes dropdown beside a scene's title. A pair is stored once, the lower id
// as idStorySceneA (story_scene_links_ordered and story_scene_links_pair in
// db/custom/create_story_scene_links_table.sql), so a read looks at both
// columns and a write orders the pair first (db/scene-links.ts).
export const storySceneLinks = pgTable("story_scene_links", {
  idStorySceneLink: integer("id_story_scene_link").primaryKey().generatedByDefaultAsIdentity(),
  idStorySceneA: integer("id_story_scene_a").notNull(),
  idStorySceneB: integer("id_story_scene_b").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// The kinds of account a user can hold (db/seeds/seed_s_user_types.sql),
// read here only for their names. The ids are ranked, smaller is more
// powerful; USER_TYPES in lib/user-types.ts names them in code.
export const userTypes = pgTable("s_user_types", {
  idUserType: bigint("id_user_type", { mode: "number" }).primaryKey(),
  userTypeName: varchar("user_type_name").notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
});

// An invitation into the app, sent by email and/or copied as a link,
// /invite/<token>. A storyteller's names a story (idStory) and seats whoever
// accepts it there; an administrator's names a user type (idUserType) and
// raises the accepting account to it. Live until accepted, revoked or past
// expiresAt; partial unique indexes allow one live invitation per email per
// story, and one app invitation per email
// (db/custom/create_invitations_table.sql). The sender is idCreatedByUser.
export const invitations = pgTable("invitations", {
  idInvitation: integer("id_invitation").primaryKey().generatedByDefaultAsIdentity(),
  email: text("email").notNull(),
  token: text("token").notNull().unique(),
  idStory: integer("id_story"),
  idUserType: integer("id_user_type"),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  acceptedAt: timestamp("accepted_at", { withTimezone: true }),
  idAcceptedByUser: uuid("id_accepted_by_user"),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// One sitting of a story. status runs through the story_sessions workflow,
// which lives in s_statuses and nowhere else: a CHECK built from it limits
// the values, a trigger rejects any move it does not list, and a trigger
// stamps the <status>_at columns as the row enters each status, appending the
// change to activityLog. The column is a plain varchar here rather than a
// union of the values as they stand today; what a session may be, and what it
// may become, is read from the database through sa_listStatusOptions.
// pausedTime is the sum of the row's suspended stretches, added to by a
// trigger as each one ends, and length is generated in Postgres as the whole
// minutes from openAt to doneAt less pausedTime, so it is null until the
// session is done. Neither is ever written from here.
export const storySessions = pgTable("story_sessions", {
  idStorySession: integer("id_story_session").primaryKey().generatedByDefaultAsIdentity(),
  idStory: integer("id_story").notNull(),
  // sql`DEFAULT` is not the default value, it says there is one: Drizzle
  // renders an omitted column as DEFAULT and lets Postgres supply whatever
  // the workflow's starting status is, which is the one place it is written.
  status: varchar("status")
    .notNull()
    .default(sql`DEFAULT`),
  openAt: timestamp("open_at", { withTimezone: true }),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  resumedAt: timestamp("resumed_at", { withTimezone: true }),
  doneAt: timestamp("done_at", { withTimezone: true }),
  pausedTime: interval("paused_time").default("0").notNull(),
  length: integer("length").generatedAlwaysAs(
    sql`round(EXTRACT(EPOCH FROM (done_at - open_at - paused_time)) / 60)::integer`,
  ),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  // What the storyteller keeps about the sitting afterwards, all optional:
  // a session that has just opened has none of them yet.
  title: text("title"),
  notes: text("notes"),
  summary: text("summary"),
  lingeringQuestions: text("lingering_questions"),
  link: text("link"),
  // The scene at the table right now, if any; null before the first scene
  // and between scenes. storyScenes.idStorySession keeps which scenes the
  // sitting ran, this is only the current one, as stories.idStorySession is
  // for sessions.
  idStoryScene: integer("id_story_scene"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A player's presence at a story's sessions; see
// db/custom/create_session_players_table.sql. The player is idCreatedByUser
// and updatedAt is their page's last heartbeat. idStorySession is null while
// they wait for a table that has not opened, and is filled in when it does.
// status runs through the session players workflow (WAITING, PRESENT, AWAY,
// LEFT) in s_statuses, so it is a plain varchar for the same reason
// story_scenes.status is; waitingAt is restamped each time the row re-enters
// WAITING, and is what the waiting room's clock counts from.
export const sessionPlayers = pgTable("session_players", {
  idSessionPlayer: integer("id_session_player").primaryKey().generatedByDefaultAsIdentity(),
  idStory: integer("id_story").notNull(),
  idStorySession: integer("id_story_session"),
  // See storySessions.status for why sql`DEFAULT`.
  status: varchar("status")
    .notNull()
    .default(sql`DEFAULT`),
  waitingAt: timestamp("waiting_at", { withTimezone: true }),
  presentAt: timestamp("present_at", { withTimezone: true }),
  awayAt: timestamp("away_at", { withTimezone: true }),
  leftAt: timestamp("left_at", { withTimezone: true }),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// db/views/v_story_scenes.sql: a scene with everything the board asks about
// it. The scene's own columns, then three the view works out so the app does
// not have to know the shape of a status workflow — when the row entered the
// status it holds, where that status sits in its workflow, and the sitting it
// was played in, numbered the way the Timeline numbers it.
//
// .existing() because dbmate builds it; Drizzle only selects from it. Only
// the columns the app reads are declared, as with every table here.
export const vStoryScenes = pgView("v_story_scenes", {
  idStoryScene: integer("id_story_scene"),
  idStory: integer("id_story"),
  idStorySession: integer("id_story_session"),
  status: varchar("status"),
  sceneTitle: text("scene_title"),
  sceneDescription: text("scene_description"),
  searchText: text("search_text"),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  // When the row entered the status it holds, read out of the <status>_at
  // column named after that status. Null when nothing stamped it.
  statusAt: timestamp("status_at", { withTimezone: true }),
  // When the scene reached the last status of its workflow, and which
  // finished scene of its sitting it was, in that order. Both null until it
  // is finished.
  completedAt: timestamp("completed_at", { withTimezone: true }),
  sceneNumber: bigint("scene_number", { mode: "number" }),
  // Minutes in play, once finished; see storyScenes.length.
  length: integer("length"),
  // When the scene last went into play: the workflow restamps it each time.
  activeAt: timestamp("active_at", { withTimezone: true }),
  // STANDARD or INTRO; an intro is scene 0 of its session (sceneNumber).
  kind: varchar("kind"),
  // The status's place in its workflow. The seed numbers statuses downwards,
  // so this descends through the workflow's own order.
  idStatus: bigint("s_status_id", { mode: "number" }),
  statusDescription: varchar("status_description"),
  sessionTitle: text("session_title"),
  sessionUpdatedAt: timestamp("session_updated_at", { withTimezone: true }),
  sessionNumber: bigint("session_number", { mode: "number" }),
}).existing();

// A session with which session of its story it was and how many came, as
// db/views/v_story_sessions.sql works them out: every list of sessions reads
// from here, so the Timeline, its info panel and the Play page's picker number
// and count them alike. The session's own columns, as far as the app reads
// them, then the two the view adds.
//
// .existing() because dbmate builds it; Drizzle only selects from it.
export const vStorySessions = pgView("v_story_sessions", {
  idStorySession: integer("id_story_session"),
  idStory: integer("id_story"),
  status: varchar("status"),
  length: integer("length"),
  title: text("title"),
  notes: text("notes"),
  summary: text("summary"),
  lingeringQuestions: text("lingering_questions"),
  idStoryScene: integer("id_story_scene"),
  createdAt: timestamp("created_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  // 1 for the story's first session, in the order they were opened.
  sessionNumber: bigint("session_number", { mode: "number" }),
  // The players who came, counted from session_players.
  playerCount: bigint("player_count", { mode: "number" }),
}).existing();

// The status-workflow metatables, seeded in db/seeds. A workflow is a named
// set of statuses and the moves between them; the database builds the CHECK
// constraint, the <status>_at columns and the transition trigger on every
// table mapped to one, so what is written here is what the database will
// actually allow. The status pill reads them to know what a row may become.
export const sStatusWorkflows = pgTable("s_status_workflows", {
  idStatusWorkflow: bigint("s_status_workflow_id", {
    mode: "number",
  }).primaryKey(),
  name: varchar("name"),
  statusColumnName: varchar("status_column_name"),
});

export const sStatuses = pgTable("s_statuses", {
  idStatus: bigint("s_status_id", { mode: "number" }).primaryKey(),
  idStatusWorkflow: bigint("s_status_workflow_id", { mode: "number" }),
  statusKey: varchar("status_key"),
  description: varchar("description"),
  // The statuses a row may arrive FROM. Empty means nothing leads here; null
  // means the database does not check, so anything may.
  transitionFromStatusKeys: text("transition_from_status_keys").array(),
});

// The _tables metatable, which drives the migrations in db/. Only the three
// columns the app has any business reading are declared: the table's name and
// the workflows mapped to it. Everything else on the row is the database's own
// bookkeeping (the needs_* / has_* flags, the search recipe, the cull rules),
// and nothing in the web app should be reading or writing it.
export const tablesMeta = pgTable("_tables", {
  idTable: integer("_id_table").primaryKey(),
  tableName: text("table_name"),
  idStatusWorkflows: bigint("s_status_workflow_ids", {
    mode: "number",
  }).array(),
});

// The story_scenes_kind enum the database builds from kind_values, declared
// here rather than with the other kind enums below because the table uses it.
export const storyScenesKind = pgEnum("story_scenes_kind", ["STANDARD", "INTRO"]);

// A scene of a story: a card in the Scenes column of the Prep Work board,
// written during prep and run at the table. status runs through the
// story_scenes workflow, which lives in s_statuses and nowhere else: a CHECK
// built from it limits the values, a trigger rejects any move it does not
// list, and a trigger stamps the <status>_at columns as the row enters each
// status, appending the change to activityLog. The column is therefore a
// plain varchar here rather than a union of the values as they stand today;
// what a scene may be, and what it may become, is read from the database
// through sa_listStatusOptions.
export const storyScenes = pgTable("story_scenes", {
  idStoryScene: integer("id_story_scene").primaryKey().generatedByDefaultAsIdentity(),
  idStory: integer("id_story").notNull(),
  // The sitting the scene was played in: null while it waits on the board,
  // and null again if that session is ever deleted.
  idStorySession: integer("id_story_session"),
  // sql`DEFAULT` is not the default value, it says there is one: Drizzle
  // renders an omitted column as DEFAULT and lets Postgres supply whatever
  // the workflow's starting status is, which is the one place it is written.
  status: varchar("status")
    .notNull()
    .default(sql`DEFAULT`),
  sceneTitle: text("scene_title").notNull(),
  sceneDescription: text("scene_description"),
  // Free text beside the description, kept at the table from the panel
  // behind the scene's title (db/migrations/..._add_story_scenes_notes.sql).
  notes: text("notes"),
  // status, scene_title and scene_description joined for lookups, built by
  // the database from the search_fields recipe on the story_scenes row of
  // _tables. Generated, so an insert or update never names it.
  searchText: text("search_text").generatedAlwaysAs(
    sql`immutable_concat_ws(' ', status, scene_title, scene_description)`,
  ),
  // The standard tags feature from _tables. A new scene starts with its
  // story's standard tags, which the database fills in
  // (tr_bi_story_scenes_standard_tags) when an insert leaves this empty.
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // The stacks the storyteller has widened to the whole play space, by tag,
  // with "" for the Default stack (lib/scene-elements.ts stackKey); every table draws
  // them wide (db/migrations/..._add_story_scenes_wide_tags.sql).
  wideTags: text("wide_tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // How the scene's elements are drawn in the play space, PILL or CARD, and
  // how large the cards are, SMALL, MEDIUM, LARGE or XLARGE, each held by a CHECK
  // (lib/element-view.ts). The storyteller's choice for the scene, which a
  // player is shown until they choose a view of their own.
  elementView: varchar("element_view").notNull().default("PILL"),
  cardSize: varchar("card_size").notNull().default("MEDIUM"),
  // STANDARD or INTRO, the story_scenes_kind enum the database builds from
  // kind_values (SCENE_KINDS in lib/scenes.ts). A session takes one INTRO, a
  // partial unique index, and it is scene 0 of the session.
  kind: storyScenesKind("kind").notNull().default("STANDARD"),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  pendingAt: timestamp("pending_at", { withTimezone: true }),
  activeAt: timestamp("active_at", { withTimezone: true }),
  completeAt: timestamp("complete_at", { withTimezone: true }),
  // playedTime is the sum of the row's stretches in active, added to by a
  // trigger as each one ends (functions/tr_add_story_scenes_played_time.sql),
  // and length is that in whole minutes once the scene has been finished,
  // null before. Generated, so an insert or update never names it.
  playedTime: interval("played_time").default("0").notNull(),
  length: integer("length").generatedAlwaysAs(
    sql`CASE WHEN complete_at IS NOT NULL THEN round(EXTRACT(EPOCH FROM played_time) / 60)::integer END`,
  ),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A file a story owns. Which of the story's parts show it (the story's own
// cover, a session, a scene, an element) is attachmentUses, one row per
// holder. status runs through the attachments workflow in s_statuses, so it
// is a plain varchar here for the same reason story_scenes.status is.
export const attachments = pgTable("attachments", {
  idAttachment: integer("id_attachment").primaryKey().generatedByDefaultAsIdentity(),
  // The story that owns the file: the pool a story's lists read. Written on
  // create, or by tr_attachment_uses_same_story on a first use when a create
  // form uploaded before its story existed. Null until then.
  idStory: integer("id_story"),
  status: varchar("status")
    .notNull()
    .default(sql`DEFAULT`),
  url: text("url"),
  isUploaded: boolean("is_uploaded").notNull().default(false),
  fileName: text("file_name"),
  contentType: varchar("content_type"),
  byteSize: bigint("byte_size", { mode: "number" }),
  // A story resource, listed in the story's resources menu; a PDF is made
  // one as it is uploaded. shared_with_players lets the players see it as
  // well, and only a resource is shared (attachments_shared_is_resource).
  // preview_url is a picture of a PDF's first page, drawn at upload.
  // (db/migrations/20261203230546_add_attachments_story_resources.sql)
  storyResource: boolean("story_resource").notNull().default(false),
  sharedWithPlayers: boolean("shared_with_players").notNull().default(false),
  previewUrl: text("preview_url"),
  // The standard tags feature from _tables: the file's own tags, searched
  // through search_text. Which holder shows the file as its cover is the
  // use's tags, not these.
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // url, file_name and every tag joined for lookups, built by the database
  // from the search_fields recipe on the attachments row of _tables
  // (db/migrations/20261001182236_add_attachments_search_text.sql).
  // Generated, so an insert or update never names it.
  searchText: text("search_text").generatedAlwaysAs(
    sql`immutable_concat_ws(' ', url, file_name, immutable_array_to_string(tags, ' '))`,
  ),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  uploadingAt: timestamp("uploading_at", { withTimezone: true }),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  errorAt: timestamp("error_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// Where an attachment is used: by the story itself (its cover), a session, a
// scene or an element, one row per holder, so one file can serve several.
// `kind` says which table and `external_id` which row -- not a foreign key,
// because Postgres cannot point one column at four tables;
// tr_biu_attachment_uses_external_exists stands in for the constraint. `kind`
// is the attachment_uses_kind enum, a plain varchar here as elements.kind is.
export const attachmentUses = pgTable("attachment_uses", {
  idAttachmentUse: integer("id_attachment_use").primaryKey().generatedByDefaultAsIdentity(),
  idAttachment: integer("id_attachment").notNull(),
  // The attachment's story, copied and checked by tr_attachment_uses_same_story,
  // never written by the app. Declared with a DEFAULT so an insert leaves it
  // out: the column has no default of its own, the trigger fills it before
  // NOT NULL is checked.
  idStory: integer("id_story")
    .notNull()
    .default(sql`DEFAULT`),
  kind: varchar("kind").notNull(),
  idExternal: integer("external_id").notNull(),
  // The holder's order for its pictures; left out of an insert the same way,
  // and tr_attachment_uses_sort_order gives it 1000 + the row's id.
  sortOrder: integer("sort_order")
    .notNull()
    .default(sql`DEFAULT`),
  // The standard tags feature from _tables. 'cover' is the one the app reads:
  // it marks the picture the holder shows, and a partial unique index allows
  // at most one per holder (COVER_TAG in lib/attachments).
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// db/views/v_attachment_uses.sql: each attachment_uses row with the
// attachment it shows, for reading a holder's pictures by kind and
// external_id. The use's columns keep their names; the attachment's that
// clash are prefixed attachment_, so tags is the use's and attachmentTags
// the file's. The view orders by sort_order, then updated_at newest first,
// but a query repeats that, since a view's order is not promised to the
// query around it.
//
// .existing() because dbmate builds it; Drizzle only selects from it.
export const vAttachmentUses = pgView("v_attachment_uses", {
  idAttachmentUse: integer("id_attachment_use"),
  idAttachment: integer("id_attachment"),
  idStory: integer("id_story"),
  kind: varchar("kind"),
  idExternal: integer("external_id"),
  sortOrder: integer("sort_order"),
  tags: text("tags").array(),
  isCover: boolean("is_cover"),
  createdAt: timestamp("created_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
  status: varchar("status"),
  url: text("url"),
  isUploaded: boolean("is_uploaded"),
  fileName: text("file_name"),
  contentType: varchar("content_type"),
  byteSize: bigint("byte_size", { mode: "number" }),
  storyResource: boolean("story_resource"),
  sharedWithPlayers: boolean("shared_with_players"),
  previewUrl: text("preview_url"),
  attachmentTags: text("attachment_tags").array(),
  searchText: text("search_text"),
  uploadingAt: timestamp("uploading_at", { withTimezone: true }),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  errorAt: timestamp("error_at", { withTimezone: true }),
  attachmentCreatedAt: timestamp("attachment_created_at", {
    withTimezone: true,
  }),
  attachmentUpdatedAt: timestamp("attachment_updated_at", {
    withTimezone: true,
  }),
}).existing();

// Something a story keeps track of: a person, a place, a thing, a piece of
// ephemera, or anything else. `kind` is the elements_kind enum the database
// builds from kind_values on the elements row of _tables, a plain varchar
// here as it is for attachments. status runs through the elements workflow
// in s_statuses, so it is a plain varchar for the same reason
// story_scenes.status is.
export const elements = pgTable("elements", {
  idElement: integer("id_element").primaryKey().generatedByDefaultAsIdentity(),
  idStory: integer("id_story").notNull(),
  kind: varchar("kind").notNull(),
  status: varchar("status")
    .notNull()
    .default(sql`DEFAULT`),
  initialName: text("initial_name"),
  name: text("name").notNull(),
  title: text("title"),
  description: text("description"),
  notes: text("notes"),
  // The storyteller's own notes, which no player is ever sent: notes above
  // is the players' field, written at the table. Read by the storyteller's
  // actions alone; see db/migrations/..._add_private_notes.sql.
  privateNotes: text("private_notes"),
  // An external link and the words to show for it; see
  // db/migrations/..._add_element_urls.sql.
  url: text("url"),
  urlText: text("url_text"),
  // The standard tags feature from _tables.
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // status, every text column and every tag joined for lookups, built by the
  // database from the search_fields recipe on the elements row of _tables
  // (db/migrations/20261002192226_add_elements_search_text.sql). Generated,
  // so an insert or update never names it.
  searchText: text("search_text").generatedAlwaysAs(
    sql`immutable_concat_ws(' ', status, initial_name, name, title, description, notes, immutable_array_to_string(tags, ' '))`,
  ),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  // The element's stat values per system, keyed by id_system, filling in
  // that system's statBlockDefinition (lib/stat-blocks.ts). Untyped for the
  // reason statBlockDefinition is.
  statBlocks: jsonb("stat_blocks")
    .default(sql`'{}'::jsonb`)
    .notNull(),
  // How an AUDIO element plays, EFFECT or BACKGROUND; NULL for every other
  // kind (20261214182552_add_audio_elements.sql).
  audioMode: varchar("audio_mode").$type<AudioMode>(),
  pendingAt: timestamp("pending_at", { withTimezone: true }),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  inactiveAt: timestamp("inactive_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// The storyteller's drawing over one of the story's pictures, fog of war and
// pen marks, one per file (db/custom/create_attachment_annotations_table.sql
// says what each column is for). ops is typed from its zod schema, the one
// it is read and written through (lib/annotation-schemas.ts), as
// user_preferences.preferences is.
export const attachmentAnnotations = pgTable("attachment_annotations", {
  idAttachmentAnnotation: integer("id_attachment_annotation")
    .primaryKey()
    .generatedByDefaultAsIdentity(),
  idAttachment: integer("id_attachment").notNull().unique(),
  isActive: boolean("is_active").notNull().default(true),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  ops: jsonb("ops")
    .$type<AnnotationOp[]>()
    .default(sql`'[]'::jsonb`)
    .notNull(),
  revision: integer("revision").notNull().default(0),
  fogOpacityPlayers: smallint("fog_opacity_players").notNull().default(100),
  fogColor: text("fog_color").notNull().default("#1b1d23"),
  playerUrl: text("player_url"),
  playerRevision: integer("player_revision"),
  renderToken: uuid("render_token"),
  renderClaimedAt: timestamp("render_claimed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// Deck designs and the stories' decks (db/migrations/..._rename_decks_to_deck_stocks.sql
// and the migrations after it, ..._rename_deck_stocks_to_deck_designs.sql among them,
// db/custom/create_decks_table.sql and
// create_deck_cards_table.sql). A deck design (deckDesigns, its cards
// cardDesigns) belongs to the application: administrators keep it, a system's
// set lists it (systemDeckDesigns), and it is never dealt from. A story's deck
// (decks, its cards deckCards) is the story's own copy of a design, or one
// made from nothing; dealing draws from it (cards, hands). A card type
// (sCardTypes) belongs to one design or one story deck.
//
// The kind columns are the database's <table>_kind enums, which
// _p_update_tables_kinds builds from the kind_values on each table's _tables
// row; the pgEnums below mirror them so a kind reads as its values. Nothing
// here creates them: dbmate owns the schema (drizzle.config.ts).
export const deckDesignsKind = pgEnum("deck_designs_kind", ["STANDARD", "SUPPLY"]);
export const decksKind = pgEnum("decks_kind", ["STANDARD", "SUPPLY"]);
export const cardDesignsKind = pgEnum("card_designs_kind", ["STATIC", "SPENDABLE", "TAPPABLE"]);
export const deckCardsKind = pgEnum("deck_cards_kind", ["STATIC", "SPENDABLE", "TAPPABLE"]);

// A deck design. version counts its saves from 1 and editedAt is when the
// last was made; a trigger keeps both (spec Schema 11).
export const deckDesigns = pgTable("deck_designs", {
  idDeckDesign: integer("id_deck_design").primaryKey().generatedByDefaultAsIdentity(),
  name: text("name").notNull(),
  description: text("description"),
  kind: deckDesignsKind("kind").notNull().default("STANDARD"),
  spentReturnsDirectly: boolean("spent_returns_directly").notNull().default(false),
  // The groupings its cards are shown under, in order: card_type, kind or
  // property:<key>, at most three (deck_group_by_valid). sortColumn is a
  // built-in field or property:<key>; the order itself is lib/decks.ts's.
  groupBy: text("group_by")
    .array()
    .notNull()
    .default(sql`'{}'`),
  sortColumn: varchar("sort_column").notNull().default("title"),
  sortDescending: boolean("sort_descending").notNull().default(false),
  // The stat blocks the deck reads its cards' rolls from, as
  // [{ idSystem, group }]; always an array (..._stat_block_needs_array).
  // Untyped, like rolls: reads go through readStatBlockNeeds.
  statBlockNeeds: jsonb("stat_block_needs")
    .notNull()
    .default(sql`'[]'::jsonb`),
  // Where the design comes from: a name (a book, a site) and the address to
  // read it at. A story's copy takes both, as it takes the other settings.
  sourceText: text("source_text"),
  sourceLink: text("source_link"),
  version: integer("version").notNull().default(1),
  editedAt: timestamp("edited_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A card of a design. addedInVersion is the design's version the card was
// added in, which tells Update a card new in the design since a copy.
export const cardDesigns = pgTable("card_designs", {
  idCardDesign: integer("id_card_design").primaryKey().generatedByDefaultAsIdentity(),
  idDeckDesign: integer("id_deck_design").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  kind: cardDesignsKind("kind").notNull().default("STATIC"),
  idCardType: integer("id_card_type"),
  isSelectable: boolean("is_selectable").notNull().default(false),
  faceImageUrl: text("face_image_url"),
  copies: integer("copies"),
  counterMax: integer("counter_max"),
  rolls: jsonb("rolls")
    .notNull()
    .default(sql`'[]'::jsonb`),
  // Whatever else the card carries, as one JSON object; the database refuses
  // anything but an object (card_designs_properties_is_object).
  properties: jsonb("properties")
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  sortOrder: integer("sort_order"),
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // title, description, tags and the values in properties (not their keys,
  // nor web addresses) joined for the deck editor's filter and Pick's search,
  // built by the database from the search_fields recipe on the card_designs
  // row of _tables (db/migrations/..._update_card_designs_search.sql). Generated, so an
  // insert or update never names it.
  searchText: text("search_text").generatedAlwaysAs(
    sql`immutable_concat_ws(' ', title, description, immutable_array_to_string(tags, ' '), immutable_jsonb_search_text(properties))`,
  ),
  addedInVersion: integer("added_in_version").notNull().default(1),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A system's set of designs: a new story of the system gets a copy of each.
// One row per design in the set; sortOrder is the order the set lists them.
export const systemDeckDesigns = pgTable(
  "system_deck_designs",
  {
    idSystem: integer("id_system").notNull(),
    idDeckDesign: integer("id_deck_design").notNull(),
    sortOrder: integer("sort_order"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
    idCreatedByUser: uuid("id_created_by_user"),
    idUpdatedByUser: uuid("id_updated_by_user"),
  },
  (table) => [primaryKey({ columns: [table.idSystem, table.idDeckDesign] })],
);

// One of a story's decks: a copy of a design, or made from nothing. It has a
// design's columns, plus the design it was copied from and that design's
// version then (both null when made from nothing; idDeckDesign alone is
// cleared when the design is deleted), and sourceSnapshot, the design's
// settings as they stood then, which Update compares against.
export const decks = pgTable("decks", {
  idDeck: integer("id_deck").primaryKey().generatedByDefaultAsIdentity(),
  idStory: integer("id_story").notNull(),
  idDeckDesign: integer("id_deck_design"),
  deckDesignVersion: integer("deck_design_version"),
  name: text("name").notNull(),
  description: text("description"),
  kind: decksKind("kind").notNull().default("STANDARD"),
  spentReturnsDirectly: boolean("spent_returns_directly").notNull().default(false),
  // The groupings its cards are shown under, in order: card_type, kind or
  // property:<key>, at most three (deck_group_by_valid). sortColumn is a
  // built-in field or property:<key>; the order itself is lib/decks.ts's.
  groupBy: text("group_by")
    .array()
    .notNull()
    .default(sql`'{}'`),
  sortColumn: varchar("sort_column").notNull().default("title"),
  sortDescending: boolean("sort_descending").notNull().default(false),
  // The stat blocks the deck reads its cards' rolls from, as
  // [{ idSystem, group }]; always an array (..._stat_block_needs_array).
  // Untyped, like rolls: reads go through readStatBlockNeeds.
  statBlockNeeds: jsonb("stat_block_needs")
    .notNull()
    .default(sql`'[]'::jsonb`),
  // As deckDesigns.sourceText and sourceLink: copied from the design.
  sourceText: text("source_text"),
  sourceLink: text("source_link"),
  version: integer("version").notNull().default(1),
  editedAt: timestamp("edited_at", { withTimezone: true }).notNull().defaultNow(),
  sourceSnapshot: jsonb("source_snapshot").$type<Record<string, unknown>>(),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A card of a story's deck, with a design card's columns. idCardDesign is the
// design card it was copied from, kept (not a foreign key) when the design
// deletes it; sourceSnapshot is that card's content as it stood then. Both
// are null for a card the storyteller made.
export const deckCards = pgTable("deck_cards", {
  idDeckCard: integer("id_deck_card").primaryKey().generatedByDefaultAsIdentity(),
  idDeck: integer("id_deck").notNull(),
  idCardDesign: integer("id_card_design"),
  title: text("title").notNull(),
  description: text("description"),
  kind: deckCardsKind("kind").notNull().default("STATIC"),
  idCardType: integer("id_card_type"),
  isSelectable: boolean("is_selectable").notNull().default(false),
  faceImageUrl: text("face_image_url"),
  copies: integer("copies"),
  counterMax: integer("counter_max"),
  rolls: jsonb("rolls")
    .notNull()
    .default(sql`'[]'::jsonb`),
  // As cardDesigns.properties (deck_cards_properties_is_object).
  properties: jsonb("properties")
    .$type<Record<string, unknown>>()
    .notNull()
    .default(sql`'{}'::jsonb`),
  sortOrder: integer("sort_order"),
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // As cardDesigns.searchText, from the deck_cards row of _tables (its
  // columns in the table's own order).
  searchText: text("search_text").generatedAlwaysAs(
    sql`immutable_concat_ws(' ', title, description, immutable_jsonb_search_text(properties), immutable_array_to_string(tags, ' '))`,
  ),
  sourceSnapshot: jsonb("source_snapshot").$type<Record<string, unknown>>(),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// One copy of a deck card dealt in its story, in a hand or not.
export const cards = pgTable("cards", {
  idCard: integer("id_card").primaryKey().generatedByDefaultAsIdentity(),
  idDeckCard: integer("id_deck_card").notNull(),
  idStory: integer("id_story").notNull(),
  idHand: integer("id_hand"),
  isTapped: boolean("is_tapped").notNull().default(false),
  isSelected: boolean("is_selected").notNull().default(false),
  slot: text("slot"),
  counter: integer("counter"),
  sortOrder: integer("sort_order"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A hand belongs to exactly one of an element, a scene element or a story
// player (hands_one_owner). idHandType names an s_hand_types row; -1 is the
// default type. idDeck, its home deck, is one of its story's decks.
// idHandTemplate is the hand template it follows, one of its home deck's
// (tr_hands_template_rules), on an element's hand only
// (hands_template_on_element), once per element (hands_one_per_template).
export const hands = pgTable("hands", {
  idHand: integer("id_hand").primaryKey().generatedByDefaultAsIdentity(),
  idStory: integer("id_story").notNull(),
  name: text("name").notNull(),
  idHandType: integer("id_hand_type").notNull().default(-1),
  handState: text("hand_state"),
  slots: text("slots")
    .array()
    .notNull()
    .default(sql`'{}'`),
  sortOrder: integer("sort_order").notNull().default(0),
  idElement: integer("id_element"),
  idSceneElement: integer("id_scene_element"),
  idStoryPlayer: integer("id_story_player"),
  idDeck: integer("id_deck"),
  idHandTemplate: integer("id_hand_template"),
  // A template's hand keeps the layout it was given rather than its
  // template's (hands.own_layout); meaningless for a hand with no template.
  ownLayout: boolean("own_layout").notNull().default(false),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A deck's hand templates, the hands it deals into: a design's (idDeckDesign)
// or a story deck's (idDeck), exactly one (hand_templates_one_owner), a name
// once per deck. idHandType is the layout, slots an Equipment hand's slots,
// startingDraw (0 to 20) the cards a hand made from it is dealt. The copy
// bookkeeping is as on sCardTypes: addedInVersion, and a copied template's
// source (idHandTemplateSource, not a foreign key) and its content then
// (sourceSnapshot), for Update.
export const handTemplates = pgTable("hand_templates", {
  idHandTemplate: integer("id_hand_template").primaryKey().generatedByDefaultAsIdentity(),
  idDeckDesign: integer("id_deck_design"),
  idDeck: integer("id_deck"),
  name: text("name").notNull(),
  idHandType: integer("id_hand_type").notNull().default(-1),
  slots: text("slots")
    .array()
    .notNull()
    .default(sql`'{}'`),
  startingDraw: integer("starting_draw").notNull().default(0),
  addedInVersion: integer("added_in_version").notNull().default(1),
  idHandTemplateSource: integer("id_hand_template_source"),
  sourceSnapshot: jsonb("source_snapshot").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// A deck's own card types, which its cards may be filed under: a design's
// (idDeckDesign) or a story deck's (idDeck), exactly one (s_card_types_one_owner),
// a title once per deck. addedInVersion is as on cardDesigns; a story deck's
// type copied from a design's keeps that type's id (idCardTypeSource, not a
// foreign key) and its content then (sourceSnapshot), for Update.
export const sCardTypes = pgTable("s_card_types", {
  idCardType: integer("id_card_type").primaryKey().generatedByDefaultAsIdentity(),
  idDeckDesign: integer("id_deck_design"),
  idDeck: integer("id_deck"),
  typeTitle: text("type_title").notNull(),
  details: text("details"),
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  addedInVersion: integer("added_in_version").notNull().default(1),
  idCardTypeSource: integer("id_card_type_source"),
  sourceSnapshot: jsonb("source_snapshot").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// Seed-only (ids -1 to -8): rows are never inserted by the app, so the key
// declares no default here on purpose.
export const sHandTypes = pgTable("s_hand_types", {
  idHandType: integer("id_hand_type").primaryKey(),
  typeTitle: text("type_title").notNull(),
  details: text("details"),
  customProperties: jsonb("custom_properties"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
});

// An element brought into a scene, once per scene (UNIQUE on the pair). status
// runs through the scene elements workflow in s_statuses -- how the element
// stands in this scene, apart from its own status in the story -- so it is a
// plain varchar for the same reason story_scenes.status is. Nothing in the
// database holds the scene and the element to the same story: the action
// that links them checks it.
export const sceneElements = pgTable("scene_elements", {
  idSceneElement: integer("id_scene_element").primaryKey().generatedByDefaultAsIdentity(),
  idStoryScene: integer("id_story_scene").notNull(),
  idElement: integer("id_element").notNull(),
  status: varchar("status")
    .notNull()
    .default(sql`DEFAULT`),
  // The standard tags feature from _tables: how the element is filed within
  // this scene, apart from its own tags.
  tags: text("tags")
    .array()
    .notNull()
    .default(sql`'{}'`),
  // Which of the element's fields its pill shows in this scene: initial_name,
  // name or title, held by a CHECK. The link's own, despite the prefix.
  // An external link for the element in this scene, standing in front of
  // the element's own at the players' table; see the same migration.
  url: text("url"),
  urlText: text("url_text"),
  elementShowing: varchar("element_showing").notNull().default("initial_name"),
  // The link's own words for its pill, in place of the field elementShowing
  // names: a copy of an element already in the scene is named with a
  // counter ("Goblin 2") as it is made. Null to show the field.
  label: text("label"),
  // The storyteller's own notes on the element in this scene, which no
  // player is ever sent, as the element's privateNotes are not.
  privateNotes: text("private_notes"),
  // Whether the players' table shows the element's description in this
  // scene: true unless the storyteller keeps it back.
  showInfo: boolean("show_info").notNull().default(true),
  // Whether the players' table opens the element's picture full size in
  // this scene: off unless the storyteller pins it from the pill, and on
  // for one link of a scene at a time (sa_setSceneElementShowImage).
  showImage: boolean("show_image").notNull().default(false),
  // This link's copy of the element's statBlocks, taken when the link was
  // made and changed in play; see the migration. Untyped as the element's is.
  statBlocks: jsonb("stat_blocks")
    .default(sql`'{}'::jsonb`)
    .notNull(),
  // The saved playback of the element's audio in this scene, one object, or
  // NULL for a link never played (20261214182552_add_audio_elements.sql).
  // Untyped as statBlocks is.
  playbackInfo: jsonb("playback_info"),
  activityLog: jsonb("activity_log")
    .default(sql`'[]'::jsonb`)
    .notNull(),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  invisibleAt: timestamp("invisible_at", { withTimezone: true }),
  tappedAt: timestamp("tapped_at", { withTimezone: true }),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// db/views/v_scene_elements.sql: each scene_elements row with the element it
// brings in, for reading a scene's elements by id_story_scene. The link's
// columns keep their names; the element's that clash are prefixed element_,
// so status is the element's standing in the scene and elementStatus its
// standing in the story.
//
// .existing() because dbmate builds it; Drizzle only selects from it.
export const vSceneElements = pgView("v_scene_elements", {
  idSceneElement: integer("id_scene_element"),
  idStoryScene: integer("id_story_scene"),
  idElement: integer("id_element"),
  status: varchar("status"),
  readyAt: timestamp("ready_at", { withTimezone: true }),
  invisibleAt: timestamp("invisible_at", { withTimezone: true }),
  tappedAt: timestamp("tapped_at", { withTimezone: true }),
  disabledAt: timestamp("disabled_at", { withTimezone: true }),
  // How the storyteller files the element in this scene; the element's own
  // tags are elementTags.
  tags: text("tags").array(),
  elementShowing: varchar("element_showing"),
  showInfo: boolean("show_info"),
  showImage: boolean("show_image"),
  url: text("url"),
  urlText: text("url_text"),
  label: text("label"),
  playbackInfo: jsonb("playback_info"),
  createdAt: timestamp("created_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
  idStory: integer("id_story"),
  kind: varchar("kind"),
  audioMode: varchar("audio_mode").$type<AudioMode>(),
  elementStatus: varchar("element_status"),
  initialName: text("initial_name"),
  name: text("name"),
  title: text("title"),
  description: text("description"),
  notes: text("notes"),
  elementUrl: text("element_url"),
  elementUrlText: text("element_url_text"),
  elementTags: text("element_tags").array(),
  elementSearchText: text("element_search_text"),
  elementUpdatedAt: timestamp("element_updated_at", { withTimezone: true }),
}).existing();

export type Story = typeof stories.$inferSelect;
export type System = typeof systems.$inferSelect;

// Feedback left from the menu bar's feedback popover. status is the kind, the
// button picked: THUMBS_UP, THUMBS_DOWN or IDEA, run by the feedback workflow
// in s_statuses, so it is a plain varchar for the same reason
// storySessions.status is (FEEDBACK_STATUSES in lib/feedback-schemas.ts lists
// the three the form sends). The submitter is id_created_by_user, the
// standard audit column, rather than a column of its own.
export const feedback = pgTable("feedback", {
  idFeedback: integer("id_feedback").primaryKey().generatedByDefaultAsIdentity(),
  // See storySessions.status for why sql`DEFAULT`.
  status: varchar("status")
    .notNull()
    .default(sql`DEFAULT`),
  thumbsUpAt: timestamp("thumbs_up_at", { withTimezone: true }),
  thumbsDownAt: timestamp("thumbs_down_at", { withTimezone: true }),
  ideaAt: timestamp("idea_at", { withTimezone: true }),
  pagePath: text("page_path").notNull(),
  feedback: text("feedback"),
  ipAddress: text("ip_address"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// One line of a story's table chat (db/custom/create_chats_table.sql). The
// sender is id_created_by_user, the standard audit column. idStoryScene is
// the scene the table was on when the line was said, null while it was on
// none. isSystem marks a line the table put there itself rather than a
// person: the divider when the storyteller moves to another scene, a card
// untapped. roll is a /roll's dice and total (lib/roll.ts), null for any
// other line; it is read through rollSchema rather than typed here, since a
// row's jsonb is only as sound as what last wrote it.
export const chats = pgTable("chats", {
  idChat: integer("id_chat").primaryKey().generatedByDefaultAsIdentity(),
  idStory: integer("id_story").notNull(),
  idStoryScene: integer("id_story_scene"),
  chatText: text("chat_text").notNull(),
  isEdited: boolean("is_edited").notNull().default(false),
  isSystem: boolean("is_system").notNull().default(false),
  roll: jsonb("roll"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// One row per user, every preference in one jsonb object. idUser is the
// upsert key (unique in the database); the audit columns below carry the same
// user but are the metatable's, so the constraint could not sit on them.
export const userPreferences = pgTable("user_preferences", {
  idUserPreference: integer("id_user_preference").primaryKey().generatedByDefaultAsIdentity(),
  idUser: uuid("id_user").notNull().unique(),
  preferences: jsonb("preferences")
    .$type<UserPreferenceMap>()
    .default(sql`'{}'::jsonb`)
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// The systems a user likes, shown on their profile. idUser owns the list and
// is half of its unique key, which is why it sits beside the metatable's
// idCreatedByUser carrying the same user.
export const userSystems = pgTable("user_systems", {
  idUserSystem: integer("id_user_system").primaryKey().generatedByDefaultAsIdentity(),
  idUser: uuid("id_user").notNull(),
  idSystem: integer("id_system").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// Announcements for the home page, written on the administrators' News page.
// Shown from startsAt until expiresAt (null = never). The three archive
// columns and their triggers come from the metatable's needs_archival flag:
// archiving takes an item down and keeps it, and the News page can also
// delete one outright.
export const news = pgTable("news", {
  idNews: integer("id_news").primaryKey().generatedByDefaultAsIdentity(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  isArchived: boolean("is_archived").default(false).notNull(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  idArchivedByUser: uuid("id_archived_by_user"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// Which news items a user has read: opened the story, or pressed Read on
// it. The row existing is the whole fact; there is no dismissed flag.
// id_user is the reader as the row's subject, as on story_favorites.
export const newsReads = pgTable("news_reads", {
  idNewsRead: integer("id_news_read").primaryKey().generatedByDefaultAsIdentity(),
  idNews: integer("id_news").notNull(),
  idUser: uuid("id_user").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

// One tool call an AI app made through the MCP server
// (db/custom/create_mcp_tool_calls_table.sql, docs/mcp.md). The storyteller
// the app acted for is id_created_by_user, the standard audit column;
// clientId is the app as its token names it, and deliberately no foreign
// key, so the record outlives the app's row.
export const mcpToolCalls = pgTable("mcp_tool_calls", {
  idMcpToolCall: integer("id_mcp_tool_call").primaryKey().generatedByDefaultAsIdentity(),
  clientId: text("client_id").notNull(),
  tool: text("tool").notNull(),
  idStory: integer("id_story"),
  outcome: text("outcome", { enum: ["ok", "refused", "error"] }).notNull(),
  durationMs: integer("duration_ms").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow(),
  idCreatedByUser: uuid("id_created_by_user"),
  idUpdatedByUser: uuid("id_updated_by_user"),
});

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const systemsRelations = relations(systems, ({ many }) => ({
  deckDesigns: many(systemDeckDesigns),
}));

export const storiesRelations = relations(stories, ({ one, many }) => ({
  system: one(systems, {
    fields: [stories.idSystem],
    references: [systems.idSystem],
  }),
  players: many(storyPlayers),
  favorites: many(storyFavorites),
  sessions: many(storySessions),
  scenes: many(storyScenes),
  elements: many(elements),
  decks: many(decks),
  currentSession: one(storySessions, {
    fields: [stories.idStorySession],
    references: [storySessions.idStorySession],
  }),
}));

export const storyPlayersRelations = relations(storyPlayers, ({ one }) => ({
  story: one(stories, {
    fields: [storyPlayers.idStory],
    references: [stories.idStory],
  }),
  user: one(user, { fields: [storyPlayers.idUser], references: [user.id] }),
}));

export const storyFavoritesRelations = relations(storyFavorites, ({ one }) => ({
  story: one(stories, {
    fields: [storyFavorites.idStory],
    references: [stories.idStory],
  }),
  user: one(user, { fields: [storyFavorites.idUser], references: [user.id] }),
}));

export const storySceneLinksRelations = relations(storySceneLinks, ({ one }) => ({
  sceneA: one(storyScenes, {
    fields: [storySceneLinks.idStorySceneA],
    references: [storyScenes.idStoryScene],
  }),
  sceneB: one(storyScenes, {
    fields: [storySceneLinks.idStorySceneB],
    references: [storyScenes.idStoryScene],
  }),
}));

export const storySessionsRelations = relations(storySessions, ({ one, many }) => ({
  story: one(stories, {
    fields: [storySessions.idStory],
    references: [stories.idStory],
  }),
  storyteller: one(user, {
    fields: [storySessions.idCreatedByUser],
    references: [user.id],
  }),
  scenes: many(storyScenes),
  currentScene: one(storyScenes, {
    fields: [storySessions.idStoryScene],
    references: [storyScenes.idStoryScene],
  }),
}));

export const sessionPlayersRelations = relations(sessionPlayers, ({ one }) => ({
  story: one(stories, {
    fields: [sessionPlayers.idStory],
    references: [stories.idStory],
  }),
  session: one(storySessions, {
    fields: [sessionPlayers.idStorySession],
    references: [storySessions.idStorySession],
  }),
  player: one(user, {
    fields: [sessionPlayers.idCreatedByUser],
    references: [user.id],
  }),
}));

export const storyScenesRelations = relations(storyScenes, ({ one }) => ({
  story: one(stories, {
    fields: [storyScenes.idStory],
    references: [stories.idStory],
  }),
  session: one(storySessions, {
    fields: [storyScenes.idStorySession],
    references: [storySessions.idStorySession],
  }),
  storyteller: one(user, {
    fields: [storyScenes.idCreatedByUser],
    references: [user.id],
  }),
}));

export const elementsRelations = relations(elements, ({ one }) => ({
  story: one(stories, {
    fields: [elements.idStory],
    references: [stories.idStory],
  }),
  storyteller: one(user, {
    fields: [elements.idCreatedByUser],
    references: [user.id],
  }),
}));

export const attachmentAnnotationsRelations = relations(attachmentAnnotations, ({ one }) => ({
  attachment: one(attachments, {
    fields: [attachmentAnnotations.idAttachment],
    references: [attachments.idAttachment],
  }),
}));

export const feedbackRelations = relations(feedback, ({ one }) => ({
  user: one(user, {
    fields: [feedback.idCreatedByUser],
    references: [user.id],
  }),
}));

export const chatsRelations = relations(chats, ({ one }) => ({
  story: one(stories, {
    fields: [chats.idStory],
    references: [stories.idStory],
  }),
  scene: one(storyScenes, {
    fields: [chats.idStoryScene],
    references: [storyScenes.idStoryScene],
  }),
  sender: one(user, { fields: [chats.idCreatedByUser], references: [user.id] }),
}));

export const newsRelations = relations(news, ({ one, many }) => ({
  author: one(user, { fields: [news.idCreatedByUser], references: [user.id] }),
  archivedBy: one(user, {
    fields: [news.idArchivedByUser],
    references: [user.id],
  }),
  reads: many(newsReads),
}));

export const newsReadsRelations = relations(newsReads, ({ one }) => ({
  news: one(news, { fields: [newsReads.idNews], references: [news.idNews] }),
  user: one(user, { fields: [newsReads.idUser], references: [user.id] }),
}));

export const userPreferencesRelations = relations(userPreferences, ({ one }) => ({
  user: one(user, {
    fields: [userPreferences.idUser],
    references: [user.id],
  }),
}));

export const userSystemsRelations = relations(userSystems, ({ one }) => ({
  user: one(user, { fields: [userSystems.idUser], references: [user.id] }),
  system: one(systems, {
    fields: [userSystems.idSystem],
    references: [systems.idSystem],
  }),
}));

export const invitationsRelations = relations(invitations, ({ one }) => ({
  story: one(stories, {
    fields: [invitations.idStory],
    references: [stories.idStory],
  }),
  userType: one(userTypes, {
    fields: [invitations.idUserType],
    references: [userTypes.idUserType],
  }),
  sender: one(user, {
    fields: [invitations.idCreatedByUser],
    references: [user.id],
  }),
  acceptedBy: one(user, {
    fields: [invitations.idAcceptedByUser],
    references: [user.id],
  }),
}));

export const deckDesignsRelations = relations(deckDesigns, ({ many }) => ({
  cardDesigns: many(cardDesigns),
  cardTypes: many(sCardTypes),
  handTemplates: many(handTemplates),
  systemSets: many(systemDeckDesigns),
  copies: many(decks),
}));

export const cardDesignsRelations = relations(cardDesigns, ({ one }) => ({
  deckDesign: one(deckDesigns, {
    fields: [cardDesigns.idDeckDesign],
    references: [deckDesigns.idDeckDesign],
  }),
  cardType: one(sCardTypes, {
    fields: [cardDesigns.idCardType],
    references: [sCardTypes.idCardType],
  }),
}));

export const systemDeckDesignsRelations = relations(systemDeckDesigns, ({ one }) => ({
  system: one(systems, {
    fields: [systemDeckDesigns.idSystem],
    references: [systems.idSystem],
  }),
  deckDesign: one(deckDesigns, {
    fields: [systemDeckDesigns.idDeckDesign],
    references: [deckDesigns.idDeckDesign],
  }),
}));

export const decksRelations = relations(decks, ({ one, many }) => ({
  story: one(stories, {
    fields: [decks.idStory],
    references: [stories.idStory],
  }),
  deckDesign: one(deckDesigns, {
    fields: [decks.idDeckDesign],
    references: [deckDesigns.idDeckDesign],
  }),
  deckCards: many(deckCards),
  cardTypes: many(sCardTypes),
  handTemplates: many(handTemplates),
  hands: many(hands),
}));

export const deckCardsRelations = relations(deckCards, ({ one, many }) => ({
  deck: one(decks, { fields: [deckCards.idDeck], references: [decks.idDeck] }),
  cardType: one(sCardTypes, {
    fields: [deckCards.idCardType],
    references: [sCardTypes.idCardType],
  }),
  cards: many(cards),
}));

export const sCardTypesRelations = relations(sCardTypes, ({ one, many }) => ({
  deckDesign: one(deckDesigns, {
    fields: [sCardTypes.idDeckDesign],
    references: [deckDesigns.idDeckDesign],
  }),
  deck: one(decks, { fields: [sCardTypes.idDeck], references: [decks.idDeck] }),
  cardDesigns: many(cardDesigns),
  deckCards: many(deckCards),
}));

export const handTemplatesRelations = relations(handTemplates, ({ one, many }) => ({
  deckDesign: one(deckDesigns, {
    fields: [handTemplates.idDeckDesign],
    references: [deckDesigns.idDeckDesign],
  }),
  deck: one(decks, { fields: [handTemplates.idDeck], references: [decks.idDeck] }),
  hands: many(hands),
}));

export const handsRelations = relations(hands, ({ one, many }) => ({
  deck: one(decks, { fields: [hands.idDeck], references: [decks.idDeck] }),
  template: one(handTemplates, {
    fields: [hands.idHandTemplate],
    references: [handTemplates.idHandTemplate],
  }),
  cards: many(cards),
}));

export const cardsRelations = relations(cards, ({ one }) => ({
  deckCard: one(deckCards, {
    fields: [cards.idDeckCard],
    references: [deckCards.idDeckCard],
  }),
  hand: one(hands, { fields: [cards.idHand], references: [hands.idHand] }),
}));

// attachmentUses deliberately has no relations() block to its holders. A
// relation needs one fixed pair of columns to join on, and a use's holder is
// named by two columns together -- `kind` chooses the table, `external_id`
// the row -- so there is no single `references` Drizzle could be given. Any
// block written here would have to hard-code one of the four tables and
// would then silently match rows of the other three. The joins live in the
// actions instead, where the kind is already known.
