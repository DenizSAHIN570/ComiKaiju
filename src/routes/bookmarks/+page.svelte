<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import ArchiveManager from '#lib/archive/archiveManager.ts';
	import { openImportedComic, openReader, type CoverSource } from '#lib/services/comicProcessor.ts';
	import { directoryService, type LinkedFolder } from '#lib/services/directoryService.ts';
	import { logger } from '#lib/services/logger.ts';
	import { comicStorage, type BookmarkedComic } from '#lib/storage/comicStorage.ts';
	import { downloadFile } from '#lib/utils/download.ts';
	import { calculateHash } from '#lib/utils/hash.ts';
	import AppBar from '#lib/ui/AppBar.svelte';
	import CoverArt from '#lib/ui/CoverArt.svelte';
	import SiteFooter from '#lib/ui/SiteFooter.svelte';

	type PageAction = 'open' | 'download' | 'remove';
	type PageOperation = { archiveHash: string; index: number; action: PageAction };

	let comics = $state.raw<BookmarkedComic[]>([]);
	let folder = $state.raw<LinkedFolder | null>(null);
	let loading = $state(true);
	let loadError = $state(false);
	let query = $state('');
	let operation = $state<PageOperation>();
	let operationError = $state<{ archiveHash: string; index: number; message: string }>();
	let announcement = $state('');
	let heading: HTMLHeadingElement;
	const totalPages = $derived(comics.reduce((total, comic) => total + comic.pages.length, 0));
	const results = $derived.by(() => {
		const search = query.trim().toLocaleLowerCase();
		return comics.filter((comic) => comic.title?.toLocaleLowerCase().includes(search) || !search);
	});

	onMount(() => {
		void loadBookmarks();
	});

	async function loadBookmarks() {
		loading = true;
		loadError = false;
		try {
			const [saved, linked] = await Promise.all([
				comicStorage.getBookmarkedComics(),
				directoryService.getFolder()
			]);
			comics = saved.sort((a, b) =>
				(a.title ?? '').localeCompare(b.title ?? '', undefined, { numeric: true })
			);
			folder = linked;
		} catch (error) {
			logger.warn('Bookmarks', 'Could not load bookmarks', error);
			loadError = true;
		} finally {
			loading = false;
		}
	}

	function canUseArchive(comic: BookmarkedComic) {
		return Boolean(
			comic.imported ||
			(folder &&
				comic.linkedSource?.folderId === folder.id &&
				(folder.kind === 'persistent' || folder.files))
		);
	}

	function coverSource(comic: BookmarkedComic): CoverSource | undefined {
		if (comic.imported) return { kind: 'imported', id: comic.imported.id };
		if (comic.linkedSource) {
			return {
				kind: 'linked',
				folderId: comic.linkedSource.folderId,
				path: comic.linkedSource.path,
				contentHash: comic.archiveHash
			};
		}
	}

	async function getBookmarkFile(comic: BookmarkedComic): Promise<File> {
		if (comic.imported) {
			const file = await comicStorage.getFile(comic.imported.id);
			if (file) return file;
		}
		const source = comic.linkedSource;
		if (!source || folder?.id !== source.folderId) {
			throw new Error('Open the original archive from Library to use this bookmark.');
		}
		if (
			folder.kind === 'persistent' &&
			!(await directoryService.requestPermission(folder.handle))
		) {
			throw new Error('Reconnect the folder in Library to use this bookmark.');
		}

		const file = await directoryService.getComicFile(folder, source.path);
		if (!file) throw new Error('This archive is missing. Open it again from Library.');
		if ((await calculateHash(file)) !== comic.archiveHash) {
			throw new Error('This archive has changed. Open the original archive from Library.');
		}
		return file;
	}

	async function downloadPage(file: File, title: string, index: number) {
		const archive = new ArchiveManager();
		try {
			const pages = await archive.openArchive(file);
			const page = pages[index];
			if (!page) throw new Error('The bookmarked page is missing from this archive.');
			const blob = await archive.extractPage(page);
			const extension = page.filename.slice(page.filename.lastIndexOf('.'));
			const base = title.replace(/[<>:"/\\|?*]/g, '-').slice(0, 100);
			downloadFile(
				new File([blob], `${base} - Page ${index + 1}${extension}`, { type: blob.type })
			);
		} finally {
			archive.cleanup();
		}
	}

	async function useBookmark(comic: BookmarkedComic, index: number, action: 'open' | 'download') {
		if (operation) return;
		operation = { archiveHash: comic.archiveHash, index, action };
		operationError = undefined;
		announcement = '';
		try {
			const options = { pageIndex: index, returnToBookmarks: true };
			if (action === 'open' && comic.imported) {
				await openImportedComic(comic.imported, options);
				return;
			}

			const file = await getBookmarkFile(comic);
			if (action === 'download') {
				await downloadPage(file, comic.title ?? file.name, index);
				announcement = `Download started for page ${index + 1}.`;
			} else {
				const book = await comicStorage.getComicMetadata('local:' + comic.archiveHash);
				if (!book) throw new Error('Open this comic from Library before using its bookmark.');
				await openReader({ ...book, filename: file.name }, file, options);
			}
		} catch (error) {
			logger.warn('Bookmarks', 'Could not use bookmarked page', error);
			operationError = {
				archiveHash: comic.archiveHash,
				index,
				message: error instanceof Error ? error.message : 'Could not open the bookmarked page.'
			};
		} finally {
			operation = undefined;
		}
	}

	async function removeBookmark(comic: BookmarkedComic, index: number, source: HTMLButtonElement) {
		if (operation) return;
		operation = { archiveHash: comic.archiveHash, index, action: 'remove' };
		operationError = undefined;
		announcement = '';
		try {
			const pages = await comicStorage.setPageBookmarked(
				comic.archiveHash,
				index,
				false,
				comic.title
			);
			if (document.activeElement === source) {
				const entry = source.closest('li');
				const neighbor = entry?.nextElementSibling ?? entry?.previousElementSibling;
				(neighbor?.querySelector<HTMLButtonElement>('[data-remove]') ?? heading).focus();
			}
			comics = comics.flatMap((book) =>
				book.archiveHash !== comic.archiveHash ? [book] : pages.length ? [{ ...book, pages }] : []
			);
			announcement = `Removed the bookmark for page ${index + 1}${comic.title ? ' of ' + comic.title : ''}.`;
		} catch (error) {
			logger.warn('Bookmarks', 'Could not remove bookmarked page', error);
			operationError = {
				archiveHash: comic.archiveHash,
				index,
				message: 'Could not remove the bookmark. Try again.'
			};
		} finally {
			operation = undefined;
		}
	}
</script>

<svelte:head>
	<title>Bookmarks - ComiKaiju</title>
</svelte:head>

<AppBar active="bookmarks" />

<div class="bookmarks">
	<header class="page-head">
		<div>
			<h1 tabindex="-1" bind:this={heading}>Bookmarks</h1>
			{#if totalPages}
				<p>
					{totalPages} saved {totalPages === 1 ? 'page' : 'pages'} across {comics.length}
					{comics.length === 1 ? 'comic' : 'comics'}
				</p>
			{/if}
		</div>
		{#if comics.length > 1 || query}
			<label class="search">
				<span>Find a bookmarked comic</span>
				<input type="search" bind:value={query} placeholder="Comic title" />
			</label>
		{/if}
	</header>

	<p class="feedback" role="status">{announcement}</p>

	{#if loading}
		<p class="empty" role="status">Loading bookmarks…</p>
	{:else if loadError}
		<div class="empty">
			<p role="alert">Couldn’t load bookmarks.</p>
			<button type="button" class="btn btn-secondary" onclick={loadBookmarks}>Try again</button>
		</div>
	{:else if !comics.length}
		<div class="empty">
			<h2>No bookmarks yet</h2>
			<p>Open a comic and use Pages and bookmarks to save a page here.</p>
			<a href={resolve('/library')} class="btn btn-primary">Browse library</a>
		</div>
	{:else if !results.length}
		<div class="empty">
			<p>No bookmarked comics match “{query}”.</p>
			<button type="button" class="btn btn-secondary" onclick={() => (query = '')}>
				Clear search
			</button>
		</div>
	{:else}
		{#each results as comic (comic.archiveHash)}
			{@const title = comic.title ?? 'Unavailable comic'}
			{@const available = canUseArchive(comic)}
			<section class="comic" aria-labelledby={'comic-' + comic.archiveHash}>
				<header class="comic-head">
					{#if comic.thumbnail || available}
						<div class="cover" aria-hidden="true">
							<CoverArt
								{title}
								thumbnail={comic.thumbnail}
								thumbnailVersion={comic.thumbnailVersion}
								coverSource={coverSource(comic)}
							/>
						</div>
					{/if}
					<div>
						<h2 id={'comic-' + comic.archiveHash}>{title}</h2>
						{#if !available}
							<p>
								{comic.linkedSource ? 'Reconnect its folder' : 'Open the original archive'}
								in <a href={resolve('/library')}>Library</a> to read or download these pages.
							</p>
						{/if}
					</div>
				</header>

				<ul>
					{#each comic.pages as index (index)}
						{@const running =
							operation?.archiveHash === comic.archiveHash && operation.index === index
								? operation.action
								: undefined}
						<li>
							<div class="page-row">
								<span class="page-number">Page {index + 1}</span>
								<div class="actions">
									{#if available}
										<button
											type="button"
											class="btn btn-primary"
											aria-label={'Open page ' + (index + 1) + ' of ' + title}
											aria-disabled={Boolean(operation)}
											onclick={() => useBookmark(comic, index, 'open')}
										>
											{running === 'open' ? 'Opening…' : 'Open'}
										</button>
										<button
											type="button"
											class="btn btn-secondary"
											aria-label={'Download page ' + (index + 1) + ' of ' + title}
											aria-disabled={Boolean(operation)}
											onclick={() => useBookmark(comic, index, 'download')}
										>
											{running === 'download' ? 'Preparing…' : 'Download'}
										</button>
									{/if}
									<button
										type="button"
										data-remove
										class="btn btn-secondary"
										aria-label={'Remove bookmark for page ' + (index + 1) + ' of ' + title}
										aria-disabled={Boolean(operation)}
										onclick={(event) => removeBookmark(comic, index, event.currentTarget)}
									>
										{running === 'remove' ? 'Removing…' : 'Remove'}
									</button>
								</div>
							</div>
							{#if operationError?.archiveHash === comic.archiveHash && operationError.index === index}
								<p class="row-error" role="alert">{operationError.message}</p>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	{/if}
</div>

<SiteFooter />

<style>
	.bookmarks {
		width: min(100% - 2rem, 55rem);
		margin: clamp(2rem, 6vw, 4.5rem) auto;
	}

	.page-head {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: end;
		gap: 1rem 2rem;
		padding-bottom: 1.25rem;
		border-bottom: 1px solid var(--color-border);
	}

	h1,
	h2,
	p {
		margin: 0;
	}

	h1 {
		font-size: clamp(2.2rem, 6vw, 3.8rem);
		line-height: 1;
		font-weight: 850;
		letter-spacing: -0.035em;
	}

	.page-head p {
		margin-top: 0.6rem;
		color: var(--color-text-secondary);
	}

	.search {
		display: grid;
		gap: 0.3rem;
		min-width: min(100%, 16rem);
		color: var(--color-text-secondary);
		font-size: var(--font-size-small);
	}

	.search input {
		padding: 0.65rem 0.75rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg-surface);
		color: var(--color-text-main);
		font: inherit;
	}

	.comic,
	.empty {
		margin-top: 1.2rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg-surface);
		overflow-wrap: anywhere;
	}

	.empty {
		padding: clamp(1rem, 5vw, 2rem);
		display: grid;
		justify-items: start;
		gap: 0.6rem;
	}

	.comic-head {
		display: flex;
		align-items: center;
		gap: 0.85rem;
		padding: 0.85rem 1rem;
	}

	.comic-head h2,
	.empty h2 {
		font-size: 1.15rem;
		line-height: 1.25;
		font-weight: 800;
	}

	.comic-head p {
		margin-top: 0.25rem;
		color: var(--color-text-secondary);
		font-size: var(--font-size-small);
	}

	.comic-head a {
		color: var(--color-text-main);
		text-decoration: underline;
	}

	.cover {
		width: 2.85rem;
		height: 3.8rem;
		flex: none;
		position: relative;
		overflow: hidden;
		border-radius: var(--radius);
	}

	ul {
		list-style: none;
		padding: 0;
		margin: 0;
	}

	li {
		border-top: 1px solid var(--color-border);
		background: var(--color-bg-main);
		padding: 0.65rem 1rem;
	}

	.page-row,
	.actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.4rem;
	}

	.page-row {
		justify-content: space-between;
		gap: 0.4rem 1rem;
	}

	.page-number {
		font-weight: 700;
		font-variant-numeric: tabular-nums;
	}

	.actions .btn {
		min-height: 2.75rem;
		padding-inline: clamp(0.65rem, 2vw, 1rem);
	}

	.actions [aria-disabled='true'] {
		cursor: wait;
		opacity: 0.65;
	}

	.row-error,
	.feedback:not(:empty) {
		margin-top: 0.5rem;
		color: var(--color-text-secondary);
		font-size: var(--font-size-small);
	}
</style>
