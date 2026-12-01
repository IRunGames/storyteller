import { GroupedCards, type LayoutProps } from "./layout-props";

/** A hand's cards in one column. */
export function BlockVerticalLayout(props: LayoutProps) {
  return <GroupedCards {...props} flow="column" />;
}
