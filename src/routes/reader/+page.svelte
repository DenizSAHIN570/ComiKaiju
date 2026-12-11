<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { get } from 'svelte/store';
	import {
		currentComic,
		currentFile,
		currentPageIndex,
		setComic,
		viewSettings
	} from '#lib/store/session.ts';
	import ArchiveManager from '#lib/archive/archiveManager.ts';
	import ReaderShell from '#lib/ui/ReaderShell.svelte';
	import { comicStorage } from '#lib/storage/comicStorage.ts';
	import { logger } from '#lib/services/logger.ts';
	import {
		createReadingPreview,
		createThumbnail,
		findNextLinkedComic,
		prepareLinkedComic,
		readSeriesMetadata,
		READING_PREVIEW_VERSION
	} from '#lib/services/comicProcessor.ts';
	import { directoryService } from '#lib/services/directoryService.ts';
	import { calculateHash } from '#lib/utils/hash.ts';
	import { readerSettings } from '#lib/reader/readerSettings.ts';
	import type { SpreadAlignment } from '#lib/reader/pageLayout.ts';
	import type { ComicBook, ComicSeriesMetadata } from '../../types/comic.js';

	let comic = $state.raw<ComicBook | null>(null);
	let libraryComic = $derived(comic?.id.startsWith('local:') ?? false);
	let returnRoute = $derived.by(() => {
		if (page.state.readerReturnToBookmarks) return '/bookmarks' as const;
		if (!libraryComic || page.state.readerReturnHome) return '/' as const;
		const fragment = page.state.readerLibraryFragment;
		return fragment?.startsWith('#')
			? (`/library#${fragment.slice(1)}` as const)
			: ('/library' as const);
	});
	let returnLabel = $derived(
		returnRoute === '/bookmarks'
			? 'Back to Bookmarks'
			: returnRoute === '/'
				? 'Go Home'
				: 'Back to Library'
	);
	let status = $state<'loading' | 'ready' | 'failed'>('loading');
	let failureMessage = $state('');
	let replacementInput = $state<HTMLInputElement>();
	let nextIssue = $state.raw<Awaited<ReturnType<typeof findNextLinkedComic>>>();
	let nextIssueScan: AbortController | undefined;
	let openingNextIssue = $state(false);
	let nextIssueError = $state('');
	let file: File | null = null;
	let archiveManager: ArchiveManager | undefined;
	let openAttempt = 0;
	let unsubscribePage: (() => void) | undefined;
	let latestProgressWrite = Promise.resolve();
	let exitThumbnailSaved = false;
	type PageBlob = { blob: Blob; needsCaching: boolean };
	// In-flight extraction promises are only read by other extraction requests.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const pendingPages = new Map<number, Promise<PageBlob>>();

	onMount(() => {
		comic = get(currentComic);
		file = get(currentFile);

		if (!comic) {
			void goto(resolve('/'));
			return;
		}

		void loadArchive();
	});

	onDestroy(() => {
		openAttempt++;
		nextIssueScan?.abort();
		unsubscribePage?.();
		if (!exitThumbnailSaved) void saveReadingThumbnail();
		archiveManager?.cleanup();
		archiveManager = undefined;
		pendingPages.clear();
	});

	async function loadArchive(replacement?: File) {
		const selectedComic = comic;
		if (!selectedComic) return;

		const attempt = ++openAttempt;
		status = 'loading';
		failureMessage = '';
		nextIssueScan?.abort();
		nextIssue = undefined;
		nextIssueError = '';
		unsubscribePage?.();
		unsubscribePage = undefined;
		archiveManager?.cleanup();
		archiveManager = undefined;
		pendingPages.clear();

		let manager: ArchiveManager | undefined;
		try {
			const source = replacement ?? file ?? (await comicStorage.getFile(selectedComic.id));
			if (!source) {
				throw new Error('The comic file is unavailable. Choose the original archive to continue.');
			}
			if (replacement) {
				const expectedHash =
					selectedComic.contentHash ?? (await comicStorage.getItem(selectedComic.id))?.contentHash;
				if (!expectedHash || (await calculateHash(replacement)) !== expectedHash) {
					throw new Error(
						'This file differs from the original archive. Choose the original file to resume.'
					);
				}
			}
			if (attempt !== openAttempt) return;

			manager = new ArchiveManager();
			archiveManager = manager;
			const pages = await manager.openArchive(source);
			const [contentHash, seriesMetadata] = await Promise.all([
				selectedComic.contentHash ?? calculateHash(source),
				readSeriesMetadata(manager)
			]);
			const [alignment] = await Promise.all([
				comicStorage
					.getSetting<SpreadAlignment>('readerAlignment:' + contentHash)
					.catch((error) => {
						logger.warn('Reader', 'Could not load spread alignment', error);
						return null;
					}),
				readerSettings.init().catch((error) => {
					logger.warn('Reader', 'Could not load global reader defaults', error);
				})
			]);
			if (attempt !== openAttempt) return;

			const savedPage = get(currentPageIndex);
			const pageIndex = Number.isSafeInteger(savedPage)
				? Math.min(pages.length - 1, Math.max(0, savedPage))
				: 0;
			const openedComic = {
				...selectedComic,
				contentHash,
				pages,
				totalPages: pages.length,
				currentPage: pageIndex
			};

			comic = openedComic;
			viewSettings.update((s) => ({ ...s, spreadAlignment: alignment ?? 'paired' }));
			file = source;
			currentFile.set(source);
			currentPageIndex.set(pageIndex);
			status = 'ready';
			unsubscribePage = currentPageIndex.subscribe((index) => {
				openedComic.currentPage = index;
				latestProgressWrite = comicStorage
					.updateProgress(openedComic.id, index, openedComic.totalPages)
					.catch((error) => logger.error('Reader', 'Failed to save reading position', error));
			});
			void loadNextIssue(openedComic, seriesMetadata);
		} catch (error) {
			manager?.cleanup();
			if (attempt !== openAttempt) return;
			archiveManager = undefined;
			logger.error('Reader', 'Failed to load archive', error);
			failureMessage = error instanceof Error ? error.message : 'The archive could not be opened.';
			status = 'failed';
		}
	}

	async function loadNextIssue(
		openedComic: ComicBook,
		metadata: ComicSeriesMetadata | null | undefined
	) {
		if (!openedComic.linkedSource) return;
		const scan = new AbortController();
		nextIssueScan = scan;
		try {
			const result = await findNextLinkedComic(openedComic, metadata, scan.signal);
			if (!scan.signal.aborted) nextIssue = result;
		} catch (error) {
			if (!scan.signal.aborted) {
				logger.warn('Reader', 'Could not load the next issue from the linked folder', error);
			}
		}
	}

	async function openNextIssue() {
		const entry = nextIssue?.entry;
		if (!entry || !comic || openingNextIssue) return;

		const attempt = openAttempt;
		openingNextIssue = true;
		nextIssueError = '';
		try {
			const folder = await directoryService.getFolder();
			if (folder?.id !== entry.folderId) throw new Error('Reconnect the linked folder in Library.');
			const source = await directoryService.getComicFile(folder, entry.path);
			if (!source) throw new Error('This issue is missing. Refresh the linked folder in Library.');
			const nextComic = await prepareLinkedComic(source, entry);
			if (attempt !== openAttempt || exitThumbnailSaved) return;

			currentPageIndex.set(comic.totalPages - 1);
			await saveReadingThumbnail();
			if (attempt !== openAttempt || exitThumbnailSaved) return;
			unsubscribePage?.();
			unsubscribePage = undefined;
			comic = nextComic;
			file = source;
			setComic(nextComic, source);
			await loadArchive();
		} catch (error) {
			if (attempt !== openAttempt) return;
			logger.warn('Reader', 'Could not open the next issue', error);
			nextIssueError =
				error instanceof DOMException && error.name === 'NotAllowedError'
					? 'Reconnect the linked folder in Library.'
					: error instanceof Error
						? error.message
						: 'Could not open the next issue.';
		} finally {
			openingNextIssue = false;
		}
	}

	async function saveReadingThumbnail() {
		if (status !== 'ready' || !comic) return;

		const { id, pages } = comic;
		const index = get(currentPageIndex);
		const loadedBlob = pages[index]?.blob;

		try {
			await latestProgressWrite;
			const blob = loadedBlob ?? (libraryComic ? null : await comicStorage.getPageBlob(id, index));
			if (!blob) return;
			const thumbnail = await createReadingPreview(blob);
			await comicStorage.saveProgressThumbnail(id, index, thumbnail, READING_PREVIEW_VERSION);
		} catch (error) {
			logger.warn('Reader', 'Failed to save last-read page thumbnail', error);
		}
	}

	function getPageBlob(index: number): Promise<PageBlob> {
		const manager = archiveManager;
		const activeComic = comic;
		if (!manager || !activeComic) {
			return Promise.reject(new Error('No comic archive is open.'));
		}

		const pending = pendingPages.get(index);
		if (pending) return pending;

		const extraction = extractPage(manager, activeComic, index).finally(() => {
			if (pendingPages.get(index) === extraction) pendingPages.delete(index);
		});
		pendingPages.set(index, extraction);
		return extraction;
	}

	async function extractPage(
		manager: ArchiveManager,
		activeComic: ComicBook,
		index: number
	): Promise<PageBlob> {
		const page = activeComic.pages[index];
		if (!page) throw new Error('Comic page not found.');
		if (page.blob) return { blob: page.blob, needsCaching: false };

		const cachePages = !activeComic.id.startsWith('local:');
		if (cachePages) {
			try {
				const cachedBlob = await comicStorage.getPageBlob(activeComic.id, index);
				if (cachedBlob) return { blob: cachedBlob, needsCaching: false };
			} catch (error) {
				logger.warn('Reader', 'Failed to get cached page', error);
			}
		}

		if (manager !== archiveManager) throw new Error('The comic archive is closed.');
		return { blob: await manager.extractPage(page), needsCaching: cachePages };
	}

	async function onExtractPage(index: number): Promise<Blob> {
		const activeComic = comic;
		const { blob, needsCaching } = await getPageBlob(index);
		if (!activeComic || activeComic !== comic) return blob;

		const page = activeComic.pages[index];
		if (page.blob) return page.blob;
		page.blob = blob;

		if (needsCaching) {
			try {
				await comicStorage.savePageBlob(activeComic.id, index, blob);
			} catch (error) {
				logger.warn('Reader', 'Failed to cache page', error);
			}
		}

		return blob;
	}

	async function onLoadThumbnail(index: number) {
		const { blob } = await getPageBlob(index);
		return createThumbnail(blob, 256, 320, 0.86);
	}

	function handleFileReload(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const chosenFile = input.files?.[0];
		input.value = '';
		if (chosenFile) void loadArchive(chosenFile);
	}

	async function exitReader() {
		await saveReadingThumbnail();
		exitThumbnailSaved = true;
		await goto(resolve(returnRoute));
	}
</script>

<svelte:head>
	<title>{comic?.title ?? 'Reading'} - ComiKaiju</title>
	<meta name="description" content="Read your comic books in ComiKaiju’s offline reader." />
</svelte:head>

{#if comic && status === 'ready'}
	<ReaderShell
		{comic}
		nextIssueLabel={nextIssue?.label}
		{openingNextIssue}
		{nextIssueError}
		onOpenNextIssue={openNextIssue}
		{onExtractPage}
		{onLoadThumbnail}
		onExit={exitReader}
	/>
{:else}
	<div class="reader-state">
		<section class="state-panel">
			{#if !comic}
				<h1>No comic selected</h1>
				<a class="btn btn-secondary" href={resolve('/')}>Go Home</a>
			{:else if status === 'loading'}
				<div role="status">
					<div class="spinner" aria-hidden="true"></div>
					<p>Opening {comic.title}…</p>
				</div>
				<a class="btn btn-secondary" href={resolve(returnRoute)}>
					{returnLabel}
				</a>
			{:else}
				<h1>Couldn’t open this comic</h1>
				<p role="alert">{failureMessage}</p>
				<div class="actions">
					<button type="button" class="btn btn-primary" onclick={() => loadArchive()}>Retry</button>
					<button type="button" class="btn btn-secondary" onclick={() => replacementInput?.click()}>
						Choose archive
					</button>
					<a class="btn btn-secondary" href={resolve(returnRoute)}>
						{returnLabel}
					</a>
				</div>
				<input type="file" hidden bind:this={replacementInput} onchange={handleFileReload} />
			{/if}
		</section>
	</div>
{/if}

<style>
	.reader-state {
		display: grid;
		place-items: center;
		min-height: 100dvh;
		padding: 1rem;
		color: var(--color-text-main);
	}

	.state-panel {
		width: min(100%, 28rem);
		padding: 1.5rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg-surface);
		text-align: center;
	}

	h1 {
		margin: 0 0 0.75rem;
		font-size: 1.25rem;
	}

	p {
		margin: 0 0 1rem;
		overflow-wrap: anywhere;
	}

	.actions {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 0.5rem;
	}

	.spinner {
		width: 2rem;
		height: 2rem;
		margin: 0 auto 1rem;
		border: 3px solid var(--color-border);
		border-top-color: var(--color-primary);
		border-radius: 50%;
		animation: spin 0.9s linear infinite;
	}

	@keyframes spin {
		to {
			transform: rotate(360deg);
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.spinner {
			animation: none;
		}
	}
</style>
