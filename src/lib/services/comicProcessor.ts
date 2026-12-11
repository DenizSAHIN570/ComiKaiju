import { goto } from '$app/navigation';
import { resolve } from '$app/paths';
import { writable } from 'svelte/store';
import ArchiveManager, { detectArchiveType } from '#lib/archive/archiveManager.ts';
import { comicStorage } from '#lib/storage/comicStorage.ts';
import {
	setComic,
	setLoading,
	setError,
	clearError,
	setDownloadProgress
} from '#lib/store/session.ts';
import { logger } from './logger.js';
import { titleFromFileName } from '#lib/utils/format.ts';
import { calculateHash } from '#lib/utils/hash.ts';
import {
	getNextLinkedIssue,
	getReaderIssue,
	isLinkedSibling,
	parseSeriesMetadata
} from '#lib/reader/readerSeries.ts';
import { directoryService } from './directoryService.js';
import type {
	ComicBook,
	ComicSeriesMetadata,
	FileSystemItem,
	LinkedComic
} from '../../types/comic.js';

type ArchiveType = 'zip' | 'rar';
type RefreshLibrary = () => Promise<void> | void;

export type BatchImportResult =
	| { name: string; status: 'imported' | 'already-in-library' }
	| { name: string; status: 'failed'; message: string };

export const batchImportResults = writable<BatchImportResult[] | null>(null);

let importing = false;

export function isHttpUrl(value: string): boolean {
	try {
		const parsed = new URL(value.trim());
		return parsed.protocol === 'http:' || parsed.protocol === 'https:';
	} catch {
		return false;
	}
}

function decodeFilename(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

function filenameFromDisposition(header: string): string | undefined {
	const encoded = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(header)?.[1];
	if (encoded) return decodeFilename(encoded.trim());

	const plain = /(?:^|;)\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(header);
	return plain?.[1]?.replace(/\\(["\\])/g, '$1') ?? plain?.[2]?.trim();
}

export function deriveDownloadFilename(
	url: string,
	disposition: string | null,
	format: ArchiveType
): string {
	const nameFromUrl = () => {
		const lastSegment = new URL(url).pathname.split('/').filter(Boolean).at(-1);
		return lastSegment ? decodeFilename(lastSegment) : '';
	};
	const suggestedName = filenameFromDisposition(disposition ?? '') || nameFromUrl();
	const basename = suggestedName.split(/[\\/]/).at(-1)?.trim();
	const name = basename && !/^[.]+$/.test(basename) ? basename : 'comic';
	return /\.(cbz|cbr|zip|rar)$/i.test(name) ? name : name + (format === 'zip' ? '.cbz' : '.cbr');
}

export async function createThumbnail(
	blob: Blob,
	maxWidth: number,
	maxHeight: number,
	quality: number,
	fit: 'contain' | 'cover' = 'contain'
): Promise<string> {
	const img = new Image();
	const url = URL.createObjectURL(blob);
	try {
		img.src = url;
		await img.decode();

		const { naturalWidth, naturalHeight } = img;
		const aspectRatio = maxWidth / maxHeight;
		const width =
			fit === 'cover' ? Math.min(naturalWidth, naturalHeight * aspectRatio) : naturalWidth;
		const height =
			fit === 'cover' ? Math.min(naturalHeight, naturalWidth / aspectRatio) : naturalHeight;
		const scale = Math.min(1, maxWidth / width, maxHeight / height);
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.round(width * scale));
		canvas.height = Math.max(1, Math.round(height * scale));

		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('Failed to get canvas context');
		ctx.imageSmoothingQuality = 'high';
		ctx.drawImage(
			img,
			(naturalWidth - width) / 2,
			(naturalHeight - height) / 2,
			width,
			height,
			0,
			0,
			canvas.width,
			canvas.height
		);
		return canvas.toDataURL('image/jpeg', quality);
	} finally {
		URL.revokeObjectURL(url);
	}
}

export const COVER_THUMBNAIL_VERSION = 1;
export const READING_PREVIEW_VERSION = 1;

export function createReadingPreview(blob: Blob): Promise<string> {
	return createThumbnail(blob, 2048, 3072, 0.86);
}

export async function readSeriesMetadata(archive: ArchiveManager) {
	try {
		return parseSeriesMetadata(await archive.readComicInfo());
	} catch (error) {
		logger.warn('ComicProcessor', 'Could not read ComicInfo.xml', error);
		return undefined;
	}
}

export async function inspectComic(file: File, addThumbnail: boolean, signal?: AbortSignal) {
	const archiveManager = new ArchiveManager();
	const close = () => archiveManager.cleanup();
	try {
		signal?.throwIfAborted();
		signal?.addEventListener('abort', close, { once: true });
		const pages = await archiveManager.openArchive(file);
		let thumbnail: string | undefined;

		if (addThumbnail) {
			try {
				const first = pages[0];
				await archiveManager.loadPage(first);
				if (first.blob) thumbnail = await createThumbnail(first.blob, 960, 1440, 0.88, 'cover');
			} catch (error) {
				logger.warn('ComicProcessor', 'Could not read the cover thumbnail', error);
			}
		}

		const seriesMetadata = await readSeriesMetadata(archiveManager);
		signal?.throwIfAborted();
		return {
			pages: pages.map(({ filename, index }) => ({ filename, index })),
			thumbnail,
			seriesMetadata
		};
	} finally {
		signal?.removeEventListener('abort', close);
		close();
	}
}

export type CoverSource =
	| { kind: 'imported'; id: string }
	| { kind: 'linked'; folderId: string; path: string; contentHash: string };

// Limit archive extraction when many legacy covers enter the viewport together.
let coverQueue = Promise.resolve();

export function refreshCover(source: CoverSource, signal: AbortSignal) {
	const request = coverQueue.then(async () => {
		signal.throwIfAborted();
		if (source.kind === 'imported') {
			const item = await comicStorage.getItem(source.id);
			if (item?.thumbnailVersion === COVER_THUMBNAIL_VERSION && item.thumbnail) {
				return item.thumbnail;
			}
			const file = await comicStorage.getFile(source.id);
			if (!file) return;
			const { thumbnail } = await inspectComic(file, true, signal);
			if (thumbnail)
				await comicStorage.saveImportedCover(source.id, thumbnail, COVER_THUMBNAIL_VERSION);
			return thumbnail;
		}

		const folder = await directoryService.getFolder();
		if (folder?.id !== source.folderId) return;
		if (folder.kind === 'persistent' && !(await directoryService.hasPermission(folder.handle)))
			return;
		const entry = await comicStorage.getLinkedComic(source.folderId, source.path);
		if (!entry || signal.aborted) return;
		const file = await directoryService.getComicFile(folder, source.path);
		if (!file) return;
		if (
			entry.thumbnail &&
			entry.thumbnailVersion === COVER_THUMBNAIL_VERSION &&
			entry.size === file.size &&
			entry.lastModified === file.lastModified
		) {
			return entry.thumbnail;
		}
		if (signal.aborted || (await calculateHash(file)) !== source.contentHash) return;

		const { thumbnail, pages, seriesMetadata } = await inspectComic(file, true, signal);
		if (thumbnail) {
			await comicStorage.saveLinkedComic(entry, {
				...entry,
				size: file.size,
				lastModified: file.lastModified,
				thumbnail,
				thumbnailVersion: COVER_THUMBNAIL_VERSION,
				totalPages: pages.length,
				seriesMetadata
			});
		}
		return thumbnail;
	});
	coverQueue = request.then(
		() => undefined,
		() => undefined
	);
	return request;
}

export async function findNextLinkedComic(
	comic: ComicBook,
	metadata: ComicSeriesMetadata | null | undefined,
	signal: AbortSignal
) {
	const source = comic.linkedSource;
	if (!source || !getReaderIssue(comic.filename, metadata)) return;
	const folder = await directoryService.getFolder();
	if (folder?.id !== source.folderId) return;
	const catalog = await comicStorage.getLinkedComics(source.folderId);
	const siblings: LinkedComic[] = [];

	// Read one archive at a time and reuse indexed ComicInfo for unchanged files.
	for (const entry of catalog) {
		signal.throwIfAborted();
		if (!isLinkedSibling(source, entry)) continue;
		try {
			const file = await directoryService.getComicFile(folder, entry.path);
			signal.throwIfAborted();
			if (!file) continue;

			const unchanged = entry.size === file.size && entry.lastModified === file.lastModified;
			if (unchanged && entry.seriesMetadata !== undefined) {
				siblings.push(entry);
				continue;
			}

			const { pages, seriesMetadata } = await inspectComic(file, false, signal);
			const updated = {
				...entry,
				size: file.size,
				lastModified: file.lastModified,
				thumbnail: unchanged ? entry.thumbnail : undefined,
				thumbnailVersion: unchanged ? entry.thumbnailVersion : undefined,
				totalPages: pages.length,
				seriesMetadata
			};
			siblings.push(updated);
			if (seriesMetadata !== undefined) await comicStorage.saveLinkedComic(entry, updated);
		} catch (error) {
			signal.throwIfAborted();
			logger.warn('ComicProcessor', 'Could not inspect a linked issue', error);
		}
	}
	return getNextLinkedIssue(source, siblings, metadata);
}

export async function prepareLinkedComic(source: File, entry: LinkedComic, cachedCover = entry) {
	const contentHash = await calculateHash(source);
	// Identical bytes can resume after a rename. Changed files have their own reading progress.
	const id = 'local:' + contentHash;
	const title = titleFromFileName(entry.name);
	const linkedSource = {
		folderId: entry.folderId,
		path: entry.path,
		size: source.size,
		lastModified: source.lastModified
	};
	let comic = await comicStorage.getComicMetadata(id);
	if (!comic?.pages?.length) {
		const cover =
			cachedCover.size === source.size &&
			cachedCover.lastModified === source.lastModified &&
			cachedCover.thumbnailVersion === COVER_THUMBNAIL_VERSION
				? cachedCover.thumbnail
				: undefined;
		const { pages, thumbnail } = await inspectComic(source, !cover);
		comic = await comicStorage.getOrCreateComicMetadata({
			id,
			title,
			filename: entry.name,
			contentHash,
			linkedSource,
			pages,
			currentPage: 0,
			totalPages: pages.length,
			coverThumbnail: cover ?? thumbnail
		});
	}
	await comicStorage.updateLastAccessed(id, { linkedSource });
	return { ...comic, filename: entry.name, title, contentHash, linkedSource };
}

function initialMetadata(item: FileSystemItem, pages: ComicBook['pages']): ComicBook {
	return {
		id: item.id,
		contentHash: item.contentHash,
		title: titleFromFileName(item.name),
		filename: item.name,
		pages,
		currentPage: 0,
		totalPages: pages.length
	};
}

async function importFile(file: File) {
	const existingItem = await comicStorage.findDuplicate(file);
	if (existingItem) {
		const metadata = await comicStorage.getComicMetadata(existingItem.id);
		if (metadata?.totalPages && metadata.pages?.length) {
			return { comic: metadata, existing: true };
		}
	}

	const { pages, thumbnail } = await inspectComic(file, !existingItem);
	const item =
		existingItem ??
		(await comicStorage.saveFile(file, {
			thumbnail,
			thumbnailVersion: thumbnail ? COVER_THUMBNAIL_VERSION : undefined
		}));
	const comic = await comicStorage.getOrCreateComicMetadata(initialMetadata(item, pages));
	return { comic, existing: Boolean(existingItem) };
}

interface ReaderOpenOptions {
	pageIndex?: number;
	returnToBookmarks?: boolean;
}

export async function openReader(comic: ComicBook, file: File, options?: ReaderOpenOptions) {
	await comicStorage.updateLastAccessed(comic.id);
	setComic(
		options?.pageIndex === undefined ? comic : { ...comic, currentPage: options.pageIndex },
		file
	);
	await goto(resolve('/reader'), {
		state: { readerReturnToBookmarks: options?.returnToBookmarks }
	});
}

export async function openImportedComic(
	item: FileSystemItem,
	options?: ReaderOpenOptions
): Promise<void> {
	const file = await comicStorage.getFile(item.id);
	if (!file) throw new Error('Comic data was not found in storage.');

	let comic = await comicStorage.getComicMetadata(item.id);
	if (!comic?.totalPages || !comic.pages?.length) {
		const { pages } = await inspectComic(file, false);
		comic = await comicStorage.getOrCreateComicMetadata(initialMetadata(item, pages));
	}

	await openReader(comic, file, options);
}

async function importAndOpen(file: File, refreshLibrary: RefreshLibrary) {
	const { comic } = await importFile(file);
	await refreshLibrary();
	await openReader(comic, file);
}

async function runImport(message: string, work: () => Promise<void>) {
	if (importing) return;
	importing = true;
	clearError();
	setLoading(true, message);
	try {
		await work();
	} catch (error) {
		logger.error('ComicProcessor', 'Import failed', error);
		const failure = error instanceof Error ? error.message : "Couldn't import the comic.";
		setError(failure);
		return failure;
	} finally {
		setDownloadProgress(null);
		setLoading(false);
		importing = false;
	}
}

export async function handleFile(file: File, refreshLibrary: RefreshLibrary) {
	return runImport('Processing archive…', () => importAndOpen(file, refreshLibrary));
}

export async function handleFiles(
	files: File[],
	refreshLibrary: RefreshLibrary,
	onProgress: (current: number, total: number) => void
) {
	if (files.length < 2) {
		return files.length ? handleFile(files[0], refreshLibrary) : undefined;
	}

	return runImport('Importing comics…', async () => {
		const results: BatchImportResult[] = [];
		for (const [index, file] of files.entries()) {
			onProgress(index + 1, files.length);
			setLoading(true, 'Importing comic ' + (index + 1) + ' of ' + files.length + '…');
			try {
				const { existing } = await importFile(file);
				results.push({
					name: file.name,
					status: existing ? 'already-in-library' : 'imported'
				});
			} catch (error) {
				results.push({
					name: file.name,
					status: 'failed',
					message: error instanceof Error ? error.message : "Couldn't import this file."
				});
			}
		}

		try {
			await refreshLibrary();
		} finally {
			batchImportResults.set(results);
		}
	});
}

export async function handleUrlImport(url: string, refreshLibrary: RefreshLibrary) {
	return runImport('Downloading…', async () => {
		let response: Response;
		try {
			response = await fetch(url);
			if (!response.ok) {
				throw new Error('Request failed with status ' + response.status);
			}
		} catch (error) {
			throw new Error(
				"Couldn't download from that link. The site may not allow direct downloads.",
				{ cause: error }
			);
		}

		const declaredLength = Number(response.headers.get('Content-Length'));
		const total = declaredLength > 0 && Number.isFinite(declaredLength) ? declaredLength : null;
		const reader = response.body?.getReader();
		const chunks: Uint8Array<ArrayBuffer>[] = [];
		let loaded = 0;
		try {
			if (reader) {
				while (true) {
					const { done, value } = await reader.read();
					if (done) break;
					chunks.push(Uint8Array.from(value));
					loaded += value.byteLength;
					setDownloadProgress({ loaded, total });
				}
			}
		} catch (error) {
			throw new Error('The download stopped before the file was complete.', {
				cause: error
			});
		} finally {
			reader?.releaseLock();
		}

		const blob = reader ? new Blob(chunks) : await response.blob();
		const format = await detectArchiveType(blob);
		if (format === 'unknown') {
			throw new Error('The download is not a CBZ, CBR, ZIP, or RAR archive.');
		}

		const filename = deriveDownloadFilename(
			response.url || url,
			response.headers.get('Content-Disposition'),
			format
		);
		const type = format === 'zip' ? 'application/zip' : 'application/vnd.rar';
		setDownloadProgress(null);
		setLoading(true, 'Processing archive…');
		await importAndOpen(new File([blob], filename, { type }), refreshLibrary);
	});
}
