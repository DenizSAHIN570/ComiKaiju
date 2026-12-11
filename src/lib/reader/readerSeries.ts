import { titleFromFileName } from '#lib/utils/format.ts';
import type { ComicSeriesMetadata, LinkedComic, LinkedComicSource } from '../../types/comic.js';

function numberedIssue(filename: string) {
	const title = titleFromFileName(filename);
	const match =
		/^(.+?)(?:\s*#\s*|[ ._-]+(?:(?:issue|chapter|ch|volume|vol|v)\.?\s*)?)([0-9]+(?:\.[0-9]+)?)(?:\s*\([^)]*\))*$/i.exec(
			title
		);
	if (!match) return;
	return { series: match[1].replace(/[ ._-]+$/, ''), number: Number(match[2]) };
}

export function parseSeriesMetadata(comicInfo?: string): ComicSeriesMetadata | null {
	if (!comicInfo) return null;
	const root = new DOMParser().parseFromString(comicInfo, 'application/xml').documentElement;
	if (root.localName !== 'ComicInfo') return null;
	const fields = new Map(
		Array.from(root.children, (element) => [element.localName, element.textContent?.trim()])
	);
	const series = fields.get('Series') || undefined;
	const number = [fields.get('Number'), fields.get('Issue')]
		.map((value) => Number(value?.match(/^#?(\d+(?:\.\d+)?)$/)?.[1]))
		.find(Number.isFinite);
	const volume = Number(fields.get('Volume'));
	return {
		series,
		number,
		volume: Number.isSafeInteger(volume) && volume > 0 ? volume : undefined
	};
}

function normalizeSeriesName(series: string): string {
	return series.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function getReaderIssue(filename: string, metadata?: ComicSeriesMetadata | null) {
	const fromName =
		metadata?.series && metadata.number !== undefined ? undefined : numberedIssue(filename);
	const series = metadata?.series ?? fromName?.series;
	const number = metadata?.number ?? fromName?.number;
	if (!series || number === undefined) return;
	return { series, seriesKey: normalizeSeriesName(series), number, volume: metadata?.volume };
}

function parentPath(path: string) {
	return path.slice(0, path.lastIndexOf('/') + 1);
}

export function isLinkedSibling(source: LinkedComicSource, entry: LinkedComic) {
	return (
		entry.folderId === source.folderId &&
		entry.path !== source.path &&
		parentPath(entry.path) === parentPath(source.path)
	);
}

export function getNextLinkedIssue(
	source: LinkedComicSource,
	catalog: readonly LinkedComic[],
	metadata?: ComicSeriesMetadata | null
) {
	const current = getReaderIssue(source.path.slice(parentPath(source.path).length), metadata);
	if (!current) return;

	let next: { entry: LinkedComic; label: string } | undefined;
	let nextNumber = Number.POSITIVE_INFINITY;
	for (const entry of catalog) {
		if (!isLinkedSibling(source, entry)) continue;

		const issue = getReaderIssue(entry.name, entry.seriesMetadata);
		if (
			!issue ||
			issue.seriesKey !== current.seriesKey ||
			(current.volume !== undefined &&
				issue.volume !== undefined &&
				current.volume !== issue.volume) ||
			issue.number <= current.number ||
			issue.number >= nextNumber
		) {
			continue;
		}
		next = { entry, label: `${current.series} #${issue.number}` };
		nextNumber = issue.number;
	}
	return next;
}
