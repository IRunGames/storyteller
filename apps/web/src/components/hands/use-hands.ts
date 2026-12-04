"use client";

import { useEffect, useState } from "react";
import type { HandOwner } from "@/lib/hand-schemas";
import { sa_listHands, type Hand } from "./actions";

/** An owner's hands as read, and the change that keeps them. */
export type LoadedHands = {
  /** Undefined while they load, null when they could not be read. */
  hands: Hand[] | null | undefined;
  /** Changes the list as an action's answer says it now is: a hand added, changed or deleted. */
  update: (change: (list: Hand[]) => Hand[]) => void;
};

/**
 * Owners' hands, each read (sa_listHands) as this mounts and again when the
 * owners change, and kept by owner so each list is changed in place from
 * what an action returns. Read once for what is drawn and what is counted:
 * a hands section reads its owner's (HandsSection), and ElementHands its
 * owners' for its Hands line and the sections under it.
 */
export function useHandsOf(owners: HandOwner[]): (owner: HandOwner) => LoadedHands {
  const ownersKey = JSON.stringify(owners);
  const [loaded, setLoaded] = useState<{
    key: string;
    lists: Record<string, Hand[] | null>;
  } | null>(null);

  useEffect(() => {
    let current = true;
    // Each list kept as it comes, beside the others read for these owners.
    const keep = (ownerKey: string, hands: Hand[] | null) =>
      setLoaded((state) => ({
        key: ownersKey,
        lists: { ...(state?.key === ownersKey ? state.lists : {}), [ownerKey]: hands },
      }));
    for (const owner of JSON.parse(ownersKey) as HandOwner[]) {
      const ownerKey = JSON.stringify(owner);
      sa_listHands(owner).then(
        (hands) => current && keep(ownerKey, hands),
        () => current && keep(ownerKey, null),
      );
    }
    return () => {
      current = false;
    };
  }, [ownersKey]);

  const lists = loaded?.key === ownersKey ? loaded.lists : {};
  return (owner) => {
    const ownerKey = JSON.stringify(owner);
    return {
      hands: ownerKey in lists ? lists[ownerKey] : undefined,
      update: (change) =>
        setLoaded((state) => {
          const list = state?.lists[ownerKey];
          return state && list
            ? { ...state, lists: { ...state.lists, [ownerKey]: change(list) } }
            : state;
        }),
    };
  };
}
