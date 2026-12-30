-- migrate:up
-- The tables behind the MCP server's sign-in (apps/web/docs/mcp.md): Better
-- Auth's OAuth 2.1 authorization server (@better-auth/mcp, which is its
-- oauth-provider plugin with the MCP endpoint bound in as the resource) and
-- the jwt plugin's signing keys. An AI app a storyteller connects is a row
-- in s_oauth_clients, their yes is a row in s_oauth_consents, and what the
-- app then holds are rows in s_oauth_refresh_tokens and
-- s_oauth_access_tokens.
--
-- Better Auth owns every column here, as it does on s_sessions, s_accounts
-- and s_verifications: it writes them itself, so they carry its field names
-- in snake_case and none of the audit columns the story tables have. The
-- columns are the ones `npm run auth:generate` lists for these plugins at
-- Better Auth 1.7.32. Two things are ours, both as on the other auth tables:
-- the primary key is id_<singular table>, which apps/web/src/db/schema.ts
-- maps back to Better Auth's `id`, and the references to the user and the
-- session are id_user and id_session.
--
-- This file and schema.ts are one contract: renaming a column here without
-- updating the matching declaration there breaks every query on that table.
--
-- Better Auth runs with advanced.database.generateId = "uuid", so it leaves
-- `id` out of every INSERT and depends on DEFAULT uuidv7() below.
--
-- Re-executable: every statement is IF NOT EXISTS, and nothing is dropped.

-- An AI app (or any OAuth client). One that names itself with a Client ID
-- Metadata Document has that document's address as its client_id, and the
-- row is what was read from it.
create table if not exists s_oauth_clients
(
    id_oauth_client                     uuid default uuidv7() not null
        constraint s_oauth_clients_pk
            primary key,
    client_id                           text                  not null
        constraint s_oauth_clients_client_id_uindex
            unique,
    client_secret                       text,
    client_discovery_id                 text,
    disabled                            boolean default false,
    skip_consent                        boolean,
    enable_end_session                  boolean,
    subject_type                        text,
    scopes                              text[],
    client_credentials_scopes           text[],
    -- The account that registered the client, when one did. A client read
    -- from a metadata document has none.
    id_user                             uuid
        constraint fk_s_oauth_clients_id_user
            references s_users (id_user) on delete cascade,
    created_at                          timestamp with time zone,
    updated_at                          timestamp with time zone,
    name                                text,
    uri                                 text,
    icon                                text,
    contacts                            text[],
    tos                                 text,
    policy                              text,
    software_id                         text,
    software_version                    text,
    software_statement                  text,
    redirect_uris                       text[]                not null,
    post_logout_redirect_uris           text[],
    backchannel_logout_uri              text,
    backchannel_logout_session_required boolean,
    token_endpoint_auth_method          text,
    application_type                    text,
    jwks                                text,
    jwks_uri                            text,
    grant_types                         text[],
    response_types                      text[],
    require_pkce                        boolean,
    dpop_bound_access_tokens            boolean default false,
    reference_id                        text,
    metadata                            jsonb
);

create index if not exists s_oauth_clients_id_user_idx
    on s_oauth_clients (id_user);

-- What a token can be issued for. The plugin writes one row itself: the MCP
-- endpoint's address.
create table if not exists s_oauth_resources
(
    id_oauth_resource                 uuid default uuidv7() not null
        constraint s_oauth_resources_pk
            primary key,
    identifier                        text                  not null
        constraint s_oauth_resources_identifier_uindex
            unique,
    name                              text                  not null,
    access_token_ttl                  integer,
    refresh_token_ttl                 integer,
    signing_algorithm                 text,
    signing_key_id                    text,
    allowed_scopes                    text[],
    custom_claims                     jsonb,
    dpop_bound_access_tokens_required boolean default false,
    disabled                          boolean default false,
    created_at                        timestamp with time zone,
    updated_at                        timestamp with time zone,
    policy_version                    integer default 1,
    metadata                          jsonb
);

-- Which clients may ask for which resources.
create table if not exists s_oauth_client_resources
(
    id_oauth_client_resource uuid default uuidv7() not null
        constraint s_oauth_client_resources_pk
            primary key,
    client_id                text                  not null
        constraint fk_s_oauth_client_resources_client_id
            references s_oauth_clients (client_id) on delete cascade,
    resource_id              text                  not null
        constraint fk_s_oauth_client_resources_resource_id
            references s_oauth_resources (identifier) on delete cascade,
    metadata                 jsonb,
    created_at               timestamp with time zone
);

create index if not exists s_oauth_client_resources_client_id_idx
    on s_oauth_client_resources (client_id);

create index if not exists s_oauth_client_resources_resource_id_idx
    on s_oauth_client_resources (resource_id);

-- What an app trades for a new access token. Replaced on each use; the
-- rotation_ columns let a retried refresh get the same answer back for a
-- few seconds instead of being taken for a stolen token.
create table if not exists s_oauth_refresh_tokens
(
    id_oauth_refresh_token     uuid default uuidv7() not null
        constraint s_oauth_refresh_tokens_pk
            primary key,
    token                      text                  not null
        constraint s_oauth_refresh_tokens_token_uindex
            unique,
    client_id                  text                  not null
        constraint fk_s_oauth_refresh_tokens_client_id
            references s_oauth_clients (client_id) on delete cascade,
    id_session                 uuid
        constraint fk_s_oauth_refresh_tokens_id_session
            references s_sessions (id_session) on delete set null,
    id_user                    uuid                  not null
        constraint fk_s_oauth_refresh_tokens_id_user
            references s_users (id_user) on delete cascade,
    reference_id               text,
    authorization_code_id      text,
    resources                  text[],
    requested_user_info_claims text[],
    expires_at                 timestamp with time zone,
    created_at                 timestamp with time zone,
    revoked                    timestamp with time zone,
    rotated_at                 timestamp with time zone,
    rotation_replay_response   text,
    rotation_replay_expires_at timestamp with time zone,
    auth_time                  timestamp with time zone,
    confirmation               jsonb,
    scopes                     text[]                not null
);

create index if not exists s_oauth_refresh_tokens_client_id_idx
    on s_oauth_refresh_tokens (client_id);

create index if not exists s_oauth_refresh_tokens_id_session_idx
    on s_oauth_refresh_tokens (id_session);

create index if not exists s_oauth_refresh_tokens_id_user_idx
    on s_oauth_refresh_tokens (id_user);

create index if not exists s_oauth_refresh_tokens_authorization_code_id_idx
    on s_oauth_refresh_tokens (authorization_code_id);

-- Access tokens Better Auth keeps a row for. The MCP endpoint's tokens are
-- signed JWTs checked against s_jwks, so most of them never land here.
create table if not exists s_oauth_access_tokens
(
    id_oauth_access_token      uuid default uuidv7() not null
        constraint s_oauth_access_tokens_pk
            primary key,
    token                      text
        constraint s_oauth_access_tokens_token_uindex
            unique,
    client_id                  text                  not null
        constraint fk_s_oauth_access_tokens_client_id
            references s_oauth_clients (client_id) on delete cascade,
    id_session                 uuid
        constraint fk_s_oauth_access_tokens_id_session
            references s_sessions (id_session) on delete set null,
    id_user                    uuid
        constraint fk_s_oauth_access_tokens_id_user
            references s_users (id_user) on delete cascade,
    reference_id               text,
    authorization_code_id      text,
    resources                  text[],
    requested_user_info_claims text[],
    refresh_id                 uuid
        constraint fk_s_oauth_access_tokens_refresh_id
            references s_oauth_refresh_tokens (id_oauth_refresh_token) on delete cascade,
    expires_at                 timestamp with time zone,
    created_at                 timestamp with time zone,
    revoked                    timestamp with time zone,
    confirmation               jsonb,
    scopes                     text[]                not null
);

create index if not exists s_oauth_access_tokens_client_id_idx
    on s_oauth_access_tokens (client_id);

create index if not exists s_oauth_access_tokens_id_session_idx
    on s_oauth_access_tokens (id_session);

create index if not exists s_oauth_access_tokens_id_user_idx
    on s_oauth_access_tokens (id_user);

create index if not exists s_oauth_access_tokens_authorization_code_id_idx
    on s_oauth_access_tokens (authorization_code_id);

create index if not exists s_oauth_access_tokens_refresh_id_idx
    on s_oauth_access_tokens (refresh_id);

-- A person's yes to one app, with the scopes they allowed. The profile's
-- Connected apps tab lists these rows, and the MCP endpoint refuses a token
-- whose row is gone, which is what makes Disconnect take effect at once.
create table if not exists s_oauth_consents
(
    id_oauth_consent           uuid default uuidv7() not null
        constraint s_oauth_consents_pk
            primary key,
    client_id                  text                  not null
        constraint fk_s_oauth_consents_client_id
            references s_oauth_clients (client_id) on delete cascade,
    id_user                    uuid
        constraint fk_s_oauth_consents_id_user
            references s_users (id_user) on delete cascade,
    reference_id               text,
    resources                  text[],
    requested_user_info_claims text[],
    scopes                     text[]                not null,
    created_at                 timestamp with time zone,
    updated_at                 timestamp with time zone
);

create index if not exists s_oauth_consents_client_id_idx
    on s_oauth_consents (client_id);

create index if not exists s_oauth_consents_id_user_idx
    on s_oauth_consents (id_user);

-- Signed client assertions already used, kept until they expire so one
-- cannot be sent twice.
create table if not exists s_oauth_client_assertions
(
    id_oauth_client_assertion uuid default uuidv7() not null
        constraint s_oauth_client_assertions_pk
            primary key,
    expires_at                timestamp with time zone not null
);

-- The key pairs the jwt plugin signs access tokens with. The private key is
-- stored encrypted with BETTER_AUTH_SECRET.
create table if not exists s_jwks
(
    id_jwk      uuid default uuidv7()    not null
        constraint s_jwks_pk
            primary key,
    public_key  text                     not null,
    private_key text                     not null,
    created_at  timestamp with time zone not null,
    expires_at  timestamp with time zone,
    alg         text,
    crv         text
);

-- migrate:down

