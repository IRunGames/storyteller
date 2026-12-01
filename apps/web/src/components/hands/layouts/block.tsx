import { GroupedCards, type LayoutProps } from "./layout-props";

/** A hand's cards in one row that scrolls sideways. */
export function BlockLayout(props: LayoutProps) {
  return <GroupedCards {...props} flow="row" />;
}
