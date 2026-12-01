import { GroupedCards, type LayoutProps } from "./layout-props";

/** A hand's cards in wrapping. */
export function GridLayout(props: LayoutProps) {
  return <GroupedCards {...props} flow="wrap" />;
}
