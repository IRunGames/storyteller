import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

// Next 16 renamed Middleware to Proxy; `proxy.ts` is the current convention.
//
// This layer is an OPTIMISTIC filter, not a security boundary. getSessionCookie
// only checks that a session cookie is present and well-formed — it never
// reaches the database, because this runtime cannot: src/db/index.ts opens a pg
// Pool. A stale or forged cookie passes this check happily.
//
// The real guarantees live in the group layouts, which call
// auth.api.getSession() server-side. Everything here does is save a round trip
// to a page that would immediately redirect anyway.
//
// Only the signed-OUT direction is handled here. Bouncing a cookie-holder away
// from /login would loop whenever the cookie is stale (session row deleted or
// expired while the browser still has the token): (app)/layout sends them to
// /login, this layer would send them straight back. Better Auth tries to clear
// the stale cookie from getSession(), but a Server Component cannot set
// cookies, so it survives. (auth)/layout does the authoritative bounce instead.

/**
 * Reachable without a session. Everything else the matcher below lets through
 * needs one, so a new page under app/(app)/ is protected without touching this
 * file; a new public page must be added here. Keep in sync with app/(public)/
 * and app/(auth)/. /join is a story's join link, which a guest follows with
 * no account and no cookie, and /invite an invitation's link, which someone
 * follows before they have an account. /forgot-password and /reset-password
 * are for someone who cannot sign in.
 */
const PUBLIC_ROUTES = [
  "/",
  "/login",
  "/signup",
  "/forgot-password",
  "/reset-password",
  "/join",
  "/invite",
];

const SIGNED_OUT_HOME = "/login";

function isPublic(pathname: string) {
  return PUBLIC_ROUTES.some(
    (route) =>
      pathname === route ||
      // "/" is only itself: every path starts with "/".
      (route !== "/" && pathname.startsWith(`${route}/`)),
  );
}

export default function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSessionCookie = Boolean(getSessionCookie(request));

  if (!hasSessionCookie && !isPublic(pathname)) {
    const target = new URL(SIGNED_OUT_HOME, request.url);
    // Preserve where they were headed so login can return them there, query
    // and all: a link that names a tab or carries an error (a verification
    // link that has expired) means nothing without it. safeRedirect still
    // narrows it to this site when login reads it.
    target.searchParams.set("redirectTo", pathname + search);
    return NextResponse.redirect(target);
  }

  return NextResponse.next();
}

export const config = {
  // Skip /api/auth (the handler manages its own cookies), /api/cron (Vercel
  // calls it with no cookie at all, and each job checks CRON_SECRET itself,
  // so a redirect here would stop every run), the pictures in public/images
  // (the landing page paints one behind itself for visitors with no cookie,
  // and a redirect here would leave it blank), the window icons in
  // public/icons (lib/app-icons.ts; a browser asks for them on the login
  // page too, and would be handed the page instead) and Next internals.
  // Also /api/mcp and the OAuth discovery documents under /.well-known
  // (docs/mcp.md): an AI app calls them with no cookie, the first with a
  // bearer token the route checks itself and the others with nothing, and a
  // redirect to the login page would tell the app there is no MCP server
  // here.
  matcher: [
    "/((?!api/auth|api/cron|api/mcp|\\.well-known/|images/|icons/|_next/static|_next/image).*)",
  ],
};
