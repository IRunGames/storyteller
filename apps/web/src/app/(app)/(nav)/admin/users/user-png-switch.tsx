"use client";

import { Switch } from "@chakra-ui/react";
import { useOptimisticAction } from "@/hooks/use-optimistic-action";
import { sa_setUserPngAllowed } from "./actions";

type Props = {
  /** The account's primary key. */
  idUser: string;
  /** The account's name, for the switch's own name: every row has one. */
  name: string;
  /** Whether the account's PNG uploads are stored as they are. */
  isPngAllowed: boolean;
  /** The new value, once the action has taken it, so the table can keep up. */
  onChanged?: (isPngAllowed: boolean) => void;
};

/**
 * Whether an account's PNG uploads are kept, on the administrators' Users
 * page: on, a PNG is stored as it was picked; off, the account's browser
 * converts it to WebP first and the upload route refuses a PNG
 * (lib/image-uploads.ts).
 *
 * The change is shown before the action answers and put back if it refuses
 * (useOptimisticAction), as the chips beside it do.
 */
export function UserPngSwitch({ idUser, name, isPngAllowed, onChanged }: Props) {
  const [shown, choose] = useOptimisticAction(
    isPngAllowed,
    async (next) => {
      const result = await sa_setUserPngAllowed(idUser, next);
      if (!result.ok) return result;
      onChanged?.(result.isPngAllowed);
      return { ok: true, value: result.isPngAllowed };
    },
    { failed: "That could not be changed." },
  );

  return (
    <Switch.Root checked={shown} onCheckedChange={(details) => choose(details.checked)} size="sm">
      {/* Chakra renders a checkbox input; role="switch" is the ARIA pattern
          for an on/off toggle and what tests query. */}
      <Switch.HiddenInput role="switch" aria-label={`Keep PNG uploads, ${name}`} />
      <Switch.Control>
        <Switch.Thumb />
      </Switch.Control>
    </Switch.Root>
  );
}
