import { MissingEnvError } from "@/lib/env";

const STARTUP_SEED = "oauth-provider: could not seed";

/**
 * Whether a Better Auth log line is the OAuth provider's startup read of
 * `s_oauth_resources` failing because there is no database to read: a unit
 * test or `next build`, where DATABASE_URL is not set. The plugin reads the
 * table as soon as `auth` is built and reads it again on first use, so the
 * line reports nothing that will not be reported again by whatever does need
 * the database. Any other failure of that read is still logged.
 */
export function isSeedWithoutDatabase(message: string, args: readonly unknown[]): boolean {
  if (!message.startsWith(STARTUP_SEED)) return false;
  return args.some((arg) => {
    let current: unknown = arg;
    for (let depth = 0; current instanceof Error && depth < 5; depth++) {
      if (current instanceof MissingEnvError && current.variable === "DATABASE_URL") return true;
      current = current.cause;
    }
    return false;
  });
}
