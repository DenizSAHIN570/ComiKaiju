export type PageLayout = "single" | "double";

export function getPageRange(index: number, count: number, layout: PageLayout) {
  const page = Math.max(0, Math.min(index, count - 1));
  const first = layout === "double" ? page - (page % 2) : page;
  const last = layout === "double" ? Math.min(first + 1, count - 1) : page;
  return { first, last };
}

/** Use the last page that will be visible as the reading position after a turn. */
export function getPageTurn(
  index: number,
  count: number,
  layout: PageLayout,
  direction: -1 | 1,
): number | null {
  if (count <= 0) return null;
  const { first, last } = getPageRange(index, count, layout);
  if (direction === -1) return first > 0 ? first - 1 : null;
  return last + 1 < count ? getPageRange(last + 1, count, layout).last : null;
}
