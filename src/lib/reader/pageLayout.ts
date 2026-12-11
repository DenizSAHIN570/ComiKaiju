export type PageLayout = 'single' | 'double';
export type SpreadAlignment = 'paired' | 'cover-alone';

export function getPageRange(
	index: number,
	count: number,
	layout: PageLayout,
	alignment: SpreadAlignment = 'paired'
) {
	const page = Math.max(0, Math.min(index, count - 1));
	const offset = alignment === 'cover-alone' ? 1 : 0;
	if (layout === 'single' || page < offset) return { first: page, last: page };
	const first = page - ((page - offset) % 2);
	return { first, last: Math.min(first + 1, count - 1) };
}

/** Use the last page that will be visible as the reading position after a turn. */
export function getPageTurn(
	index: number,
	count: number,
	layout: PageLayout,
	direction: -1 | 1,
	alignment: SpreadAlignment = 'paired'
): number | null {
	if (count <= 0) return null;
	const { first, last } = getPageRange(index, count, layout, alignment);
	if (direction === -1) return first > 0 ? first - 1 : null;
	return last + 1 < count ? getPageRange(last + 1, count, layout, alignment).last : null;
}
