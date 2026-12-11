<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { get } from 'svelte/store';
	import { currentComic, currentFile, currentPageIndex } from '#lib/store/session.ts';
	import ArchiveManager from '#lib/archive/archiveManager.ts';
	import ReaderShell from '#lib/ui/ReaderShell.svelte';
	import { comicStorage } from '#lib/storage/comicStorage.ts';
	import { logger } from '#lib/services/logger.ts';
	import { createThumbnail } from '#lib/services/comicProcessor.ts';
	import { calculateHash } from '#lib/utils/hash.ts';
	import type { ComicBook } from '../../types/comic.js';

	let comic = $state.raw<ComicBook | null>(null);
	let libraryComic = $derived(comic?.id.startsWith('local:') ?? false);
	let returnRoute = $derived.by(() => {
		if (!libraryComic || page.state.readerReturnHome) return '/' as const;
		const fragment = page.state.readerLibraryFragment;
		return fragment?.startsWith('#')
			? (`/library#${fragment.slice(1)}` as const)
			: ('/library' as const);
	});
	let status = $state<'loading' | 'ready' | 'failed'>('loading');
	let failureMessage = $state('');
	let replacementInput = $state<HTMLInputElement>();
	let file: File | null = null;
	let archiveManager: ArchiveManager | undefined;
	let openAttempt = 0;
	let unsubscribePage: (() => void) | undefined;
	let latestProgressWrite = Promise.resolve();
	let exitThumbnailSaved = false;
	// In-flight extraction promises are only read by other extraction requests.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const pendingPages = new Map<number, Promise<Blob>>();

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
			if (attempt !== openAttempt) return;

			const savedPage = get(currentPageIndex);
			const pageIndex = Number.isSafeInteger(savedPage)
				? Math.min(pages.length - 1, Math.max(0, savedPage))
				: 0;
			const openedComic = {
				...selectedComic,
				pages,
				totalPages: pages.length,
				currentPage: pageIndex
			};

			comic = openedComic;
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
		} catch (error) {
			manager?.cleanup();
			if (attempt !== openAttempt) return;
			archiveManager = undefined;
			logger.error('Reader', 'Failed to load archive', error);
			failureMessage = error instanceof Error ? error.message : 'The archive could not be opened.';
			status = 'failed';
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
			const thumbnail = await createThumbnail(blob, 640, 960);
			await comicStorage.saveProgressThumbnail(id, index, thumbnail);
		} catch (error) {
			logger.warn('Reader', 'Failed to save last-read page thumbnail', error);
		}
	}

	function onExtractPage(index: number): Promise<Blob> {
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

	async function extractPage(manager: ArchiveManager, activeComic: ComicBook, index: number) {
		const page = activeComic.pages[index];
		if (!page) throw new Error('Comic page not found.');
		if (page.blob) return page.blob;

		const cachePages = !activeComic.id.startsWith('local:');
		if (cachePages) {
			try {
				const cachedBlob = await comicStorage.getPageBlob(activeComic.id, index);
				if (cachedBlob) return cachedBlob;
			} catch (error) {
				logger.warn('Reader', 'Failed to get cached page', error);
			}
		}

		if (manager !== archiveManager) throw new Error('The comic archive is closed.');
		await manager.loadPage(page);
		if (!page.blob) throw new Error('Failed to extract the comic page.');

		if (cachePages) {
			try {
				await comicStorage.savePageBlob(activeComic.id, index, page.blob);
			} catch (error) {
				logger.warn('Reader', 'Failed to cache page', error);
			}
		}

		return page.blob;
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
	<ReaderShell {comic} {onExtractPage} onExit={exitReader} />
{:else}
	<div class="reader-state">
		<section class="state-panel">
			{#if !comic}
				<h1>No comic selected</h1>
				<a href={resolve('/')}>Go Home</a>
			{:else if status === 'loading'}
				<div role="status">
					<div class="spinner" aria-hidden="true"></div>
					<p>Opening {comic.title}…</p>
				</div>
				<a href={resolve(returnRoute)}>{returnRoute === '/' ? 'Go Home' : 'Back to Library'}</a>
			{:else}
				<h1>Couldn’t open this comic</h1>
				<p role="alert">{failureMessage}</p>
				<div class="actions">
					<button type="button" onclick={() => loadArchive()}>Retry</button>
					<button type="button" onclick={() => replacementInput?.click()}>Choose archive</button>
					<a href={resolve(returnRoute)}>{returnRoute === '/' ? 'Go Home' : 'Back to Library'}</a>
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
		border-radius: 0.75rem;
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

	button,
	a {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 2.75rem;
		padding: 0.45rem 0.75rem;
		border: 1px solid var(--color-border);
		border-radius: 0.4rem;
		background: var(--color-bg-main);
		color: inherit;
		text-decoration: none;
		cursor: pointer;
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
