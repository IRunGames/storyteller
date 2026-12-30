/**
 * The s_user_types rows (db/seeds/seed_s_user_types.sql) by name. The smaller
 * the id, the more the account may do: a player is -10, an administrator -100.
 * Each tier is its unpaid type then its paid one, five apart.
 * isUserTypeShown leans on that order rather than on this list, so a type
 * added later between two of these ranks by its id alone.
 */
export const USER_TYPES = {
  unpaidPlayer: -10,
  paidPlayer: -15,
  unpaidStoryteller: -20,
  paidStoryteller: -25,
  administrator: -100,
} as const;

/** Whether the type is an administrator's: the rank requireAdmin lets through. */
export function isAdministrator(idUserType: number): boolean {
  return idUserType <= USER_TYPES.administrator;
}

/**
 * Whether an account of this type may connect an AI app through the MCP
 * server (docs/mcp.md): a paid storyteller or an administrator, and nobody
 * else. The two types are named rather than compared with `<=`, as
 * activeStoryLimit does, because that comparison would also let in any type
 * seeded later between them, and connecting an app is something a type is
 * given on purpose. Asked on the consent page and again on every call, so an
 * account that is downgraded stops on its next one.
 */
export function canUseMcp(idUserType: number): boolean {
  return idUserType === USER_TYPES.paidStoryteller || idUserType === USER_TYPES.administrator;
}

/**
 * The one-word states v_users gives an account (db/views/v_users.sql): the
 * four statuses of the Users Status Workflow (db/seeds/seed_s_statuses.sql)
 * in lower case, and 'guest' for an anonymous user who came in by a join
 * link, which the view puts in front of whatever the row's status says. In
 * the order the Users page lists them.
 */
export const USER_STATUSES = ["active", "inactive", "suspended", "locked", "guest"] as const;

export type UserStatus = (typeof USER_STATUSES)[number];

/**
 * The statuses that refuse the app: requireUser() throws for any of them, so
 * the account's pages and actions all answer the same way on its next
 * request. Active and guest pass. The three differ only in what the
 * administrator who set them meant, which the workflow's descriptions say.
 */
export const USER_BLOCKED_STATUSES = ["inactive", "suspended", "locked"] as const;

export function isBlockedStatus(status: UserStatus): boolean {
  return (USER_BLOCKED_STATUSES as readonly UserStatus[]).includes(status);
}

/**
 * Who something is shown to, by s_user_types id: strictly below one type,
 * strictly above one, or between. "Above" is more powerful, so a smaller id.
 */
export type UserTypeRule = { showBelow?: number; showAbove?: number };

/**
 * Whether an account of type `idUserType` passes `rule`. Both bounds are
 * strict, so showAbove unpaidPlayer is every type but the player. A rule
 * with neither bound shows nothing: hidden is the default, as with
 * isShownIn in lib/environment.ts.
 */
export function isUserTypeShown(idUserType: number, rule: UserTypeRule): boolean {
  if (rule.showBelow === undefined && rule.showAbove === undefined) return false;
  if (rule.showBelow !== undefined && idUserType <= rule.showBelow) return false;
  if (rule.showAbove !== undefined && idUserType >= rule.showAbove) return false;
  return true;
}
