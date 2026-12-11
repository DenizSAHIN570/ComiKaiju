<script lang="ts">
	import { onMount } from 'svelte';
	import { comicStorage } from '#lib/storage/comicStorage.ts';
	import { clearError, setComic, setLoading, setError } from '#lib/store/session.ts';
	import { handleUrlImport, isHttpUrl, openImportedComic } from '#lib/services/comicProcessor.ts';
	import { logger } from '#lib/services/logger.ts';
	import { directoryService, type LinkedFolder } from '#lib/services/directoryService.ts';
	import { calculateHash } from '#lib/utils/hash.ts';
	import { readingTimestamp } from '#lib/storage/progressBackup.ts';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { resolve } from '$app/paths';
	import type { ComicBook, FileSystemItem, LinkedComic } from '../types/comic';
	import AppBar from '#lib/ui/AppBar.svelte';
	import ContinueBand from '#lib/ui/ContinueBand.svelte';
	import ComicShelf from '#lib/ui/ComicShelf.svelte';
	import FeatureColophon from '#lib/ui/FeatureColophon.svelte';
	import SiteFooter from '#lib/ui/SiteFooter.svelte';
	import AddSheet from '#lib/ui/AddSheet.svelte';
	import ImportPanel from '#lib/ui/ImportPanel.svelte';
	import HeroCoverWall from '#lib/ui/HeroCoverWall.svelte';
	import UrlImportConfirm from '#lib/ui/UrlImportConfirm.svelte';
	import PageSeo from '#lib/ui/PageSeo.svelte';
	import RenameDialog from '#lib/ui/RenameDialog.svelte';
	import FolderReconnectDialog from '#lib/ui/FolderReconnectDialog.svelte';
	import type { MenuAction } from '#lib/ui/ActionMenu.svelte';
	import { downloadFile } from '#lib/utils/download.ts';
	import { titleFromFileName } from '#lib/utils/format.ts';

	type RecentImport = FileSystemItem & { kind: 'imported'; metadata?: ComicBook };
	type RecentLink = {
		kind: 'linked';
		entry: LinkedComic;
		metadata: ComicBook;
		id: string;
		name: string;
		size?: number;
		thumbnail?: string;
		updatedAt?: number;
	};

	let renaming = $state<RecentImport | null>(null);
	let addOpen = $state(false);
	let showCoverWall = $state(false);
	let pendingImportUrl = $state<string | null>(null);
	let recentImports = $state.raw<RecentImport[]>([]);
	let recentLinks = $state.raw<RecentLink[]>([]);
	let linkedFolder = $state.raw<LinkedFolder | null>(null);
	let resumePicker = $state<HTMLInputElement>();
	let pendingResume: RecentLink | undefined;
	let reconnecting = $state<RecentLink | null>(null);
	const folderName = $derived(linkedFolder?.name ?? null);
	const recentComics = $derived(
		[...recentImports, ...recentLinks]
			.sort(
				(a, b) =>
					(readingTimestamp(b.metadata?.lastRead) ?? -1) -
						(readingTimestamp(a.metadata?.lastRead) ?? -1) ||
					(b.updatedAt ?? 0) - (a.updatedAt ?? 0)
			)
			.slice(0, 12)
	);

	onMount(async () => {
		showCoverWall = true;
		const urlParam = new URL(window.location.href).searchParams.get('url');
		if (urlParam && isHttpUrl(urlParam)) {
			pendingImportUrl = urlParam;
			const cleanUrl = new URL(window.location.href);
			cleanUrl.searchParams.delete('url');
			// The current URL already includes the configured base path.
			// eslint-disable-next-line svelte/no-navigation-without-resolve
			void goto(cleanUrl, { shallow: true, replace: true, state: page.state }).catch((error) =>
				logger.warn('Home', 'Could not clear the import link from the address bar', error)
			);
		}

		try {
			await comicStorage.init();
			await Promise.all([loadComics(), loadFolder()]);
		} catch (error) {
			logger.error('Home', 'Failed to initialize', error);
			setError('Failed to initialize application', 'error');
		}
	});

	async function loadComics() {
		try {
			recentImports = (await comicStorage.getRecentComics()).map((item) => ({
				...item,
				kind: 'imported'
			}));
		} catch (err) {
			logger.error('Home', 'Failed to load comics', err);
		}
	}

	async function loadFolder() {
		const folder = await directoryService.getFolder();
		linkedFolder = folder;
		recentLinks = folder
			? (await comicStorage.getRecentLinkedComics(folder.id)).map(({ entry, metadata }) => ({
					kind: 'linked',
					entry,
					metadata,
					id: metadata.id,
					name: entry.name,
					size: entry.size,
					thumbnail: entry.thumbnail,
					updatedAt: entry.lastModified
				}))
			: [];
	}

	async function openLinkedFolder() {
		addOpen = false;
		await goto(resolve('/library'));
	}

	async function openRecentComic(item: RecentImport) {
		setLoading(true, 'Opening comic…');
		try {
			await openImportedComic(item);
		} catch (error) {
			logger.error('Home', 'Failed to open comic', error);
			setError(
				'Failed to open comic: ' + (error instanceof Error ? error.message : 'Unknown error'),
				'error'
			);
		} finally {
			setLoading(false);
		}
	}

	async function resumeLinkedComic(item: RecentLink, folder: LinkedFolder) {
		clearError();
		setLoading(true, 'Opening linked comic…');
		try {
			if (
				folder.kind === 'persistent' &&
				!(await directoryService.requestPermission(folder.handle))
			) {
				throw new Error('Reconnect the folder in Library to resume this comic.');
			}
			const file = await directoryService.getComicFile(folder, item.entry.path);
			if (!file)
				throw new Error(
					'This comic is missing from the linked folder. Browse the folder to find it.'
				);
			const hash = await calculateHash(file);
			if (item.metadata.id !== 'local:' + hash) {
				throw new Error('This file has changed. Open it from Library to start reading it.');
			}
			await comicStorage.updateLastAccessed(item.id, {
				linkedSource: {
					folderId: folder.id,
					path: item.entry.path,
					size: file.size,
					lastModified: file.lastModified
				}
			});
			setComic(item.metadata, file);
			await goto(resolve('/reader'), { state: { readerReturnHome: true } });
		} catch (error) {
			logger.warn('Home', 'Failed to resume linked comic', error);
			setError(error instanceof Error ? error.message : 'Failed to resume the comic.');
		} finally {
			setLoading(false);
		}
	}

	async function reconnectForResume(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const item = pendingResume;
		pendingResume = undefined;
		try {
			if (!item || !input.files?.length) return;
			if (!(await directoryService.linkFileSelection(input.files, item.entry.folderId))) {
				setError('Select the original linked folder to resume this comic.');
				return;
			}
			const folder = await directoryService.getFolder();
			if (folder?.id !== item.entry.folderId) return;
			linkedFolder = folder;
			await resumeLinkedComic(item, folder);
		} catch (error) {
			logger.warn('Home', 'Failed to reconnect folder', error);
			setError('Could not reconnect the folder.');
		} finally {
			input.value = '';
		}
	}

	async function deleteComic(item: FileSystemItem, event?: MouseEvent) {
		event?.stopPropagation();
		event?.preventDefault();

		if (confirm(`Delete "${item.name}" from library?`)) {
			try {
				await comicStorage.deleteComic(item.id);
				await loadComics();
				logger.info('Home', `Deleted comic: ${item.name}`);
			} catch (error) {
				logger.error('Home', 'Failed to delete comic', error);
				setError('Failed to delete comic', 'error');
			}
		}
	}

	function openById(id: string) {
		const item = recentComics.find((c) => c.id === id);
		if (item?.kind === 'imported') void openRecentComic(item);
		if (item?.kind !== 'linked' || linkedFolder?.id !== item.entry.folderId) return;
		if (linkedFolder.kind === 'selection' && !linkedFolder.files) {
			if (directoryService.supportsFolderSelection) {
				reconnecting = item;
			} else {
				void goto(resolve('/library'));
			}
			return;
		}
		void resumeLinkedComic(item, linkedFolder);
	}

	function displayTitle(item: RecentImport): string {
		return item.metadata?.title ?? titleFromFileName(item.name);
	}

	async function renameComic(item: RecentImport, title: string) {
		try {
			await comicStorage.renameComic(item.id, title);
			await loadComics();
		} catch (error) {
			logger.error('Home', 'Failed to rename comic', error);
			setError('Failed to rename comic', 'error');
		} finally {
			renaming = null;
		}
	}

	async function downloadComic(item: RecentImport) {
		try {
			const file = await comicStorage.getFile(item.id);
			if (!file) {
				setError('This comic’s file is missing from storage.', 'error');
				return;
			}
			downloadFile(file);
		} catch (error) {
			logger.error('Home', 'Failed to download comic', error);
			setError('Failed to download comic', 'error');
		}
	}

	function actionsFor(comic: { id: string }): MenuAction[] {
		const item = recentComics.find((c) => c.id === comic.id);
		if (item?.kind !== 'imported') return [];
		return [
			{ label: 'Rename', onselect: () => (renaming = item) },
			{ label: 'Download', onselect: () => void downloadComic(item) },
			{ label: 'Delete', danger: true, onselect: () => void deleteComic(item) }
		];
	}

	async function confirmUrlImport() {
		const url = pendingImportUrl;
		pendingImportUrl = null;
		if (url) {
			await handleUrlImport(url, loadComics);
		}
	}

	function cancelUrlImport() {
		pendingImportUrl = null;
	}

	const hasComics = $derived(recentComics.length > 0);

	const lastRead = $derived(recentComics.find((item) => item.metadata?.lastRead));

	const shelfComics = $derived(
		lastRead ? recentComics.filter((c) => c.id !== lastRead.id) : recentComics
	);

	const lastReadComic = $derived(
		lastRead
			? {
					title: lastRead.metadata?.title ?? titleFromFileName(lastRead.name),
					currentPage: lastRead.metadata?.currentPage ?? 0,
					totalPages: lastRead.metadata?.totalPages ?? 0,
					updatedAt: lastRead.metadata?.lastRead
						? new Date(lastRead.metadata.lastRead).getTime()
						: lastRead.updatedAt
				}
			: null
	);

	const lastReadPageImage = $derived(
		lastRead?.metadata?.lastReadThumbnail ??
			lastRead?.metadata?.coverThumbnail ??
			lastRead?.thumbnail
	);
</script>

<PageSeo path="/" />

<div class="page">
	<AppBar
		active="home"
		showLibrary={hasComics || folderName !== null}
		onadd={() => (addOpen = true)}
	/>

	<div class="home-main">
		{#if hasComics || folderName !== null}
			{#if lastRead && lastReadComic}
				<ContinueBand
					comic={lastReadComic}
					pageImage={lastReadPageImage}
					onresume={() => openById(lastRead.id)}
					onlibrary={() => goto(resolve('/library'))}
				/>
			{/if}
			{#if folderName !== null}
				<section class="linked-folder" aria-label="Linked comic folder">
					<h2>{folderName}</h2>
					<a href={resolve('/library')}>Browse folder <span aria-hidden="true">→</span></a>
				</section>
			{/if}
			{#if shelfComics.length > 0}
				<ComicShelf comics={shelfComics} autoOpenFirst onopen={openById} {actionsFor} />
			{/if}
		{:else}
			<section class="home-hero">
				{#if showCoverWall}<HeroCoverWall />{/if}
				<div class="hero-scrim"></div>
				<div class="hero-inner">
					<h1 class="hero-title">
						<span style="color:var(--color-secondary)">Read</span> your
						<span style="color:var(--color-secondary)">comics</span> right in your browser
					</h1>
					<p class="hero-lead">
						Open CBZ, CBR, ZIP, and RAR comic books, build a local library, and pick up where you
						left off. ComiKaiju keeps your library and reading progress in your browser and works
						offline.
					</p>
					<ImportPanel oncomplete={loadComics} onfolderlinked={openLinkedFolder} />
				</div>
			</section>
		{/if}
	</div>

	<!-- Colophon + footer ride together at the bottom: home-main fills the free
	     space above, pinning this group to the bottom like the footer alone was. -->
	<div class="tail">
		<FeatureColophon />
		<SiteFooter />
	</div>
</div>

<AddSheet
	open={addOpen}
	onclose={() => (addOpen = false)}
	oncomplete={loadComics}
	onfolderlinked={openLinkedFolder}
/>

<input
	type="file"
	webkitdirectory
	multiple
	hidden
	bind:this={resumePicker}
	onchange={reconnectForResume}
	oncancel={() => (pendingResume = undefined)}
/>

{#if reconnecting}
	{@const target = reconnecting}
	<FolderReconnectDialog
		folderName={linkedFolder?.name ?? 'your comics folder'}
		comicTitle={target.metadata?.title ?? titleFromFileName(target.name)}
		onConfirm={() => {
			pendingResume = target;
			reconnecting = null;
			resumePicker?.click();
		}}
		onCancel={() => (reconnecting = null)}
	/>
{/if}

{#if renaming}
	{@const target = renaming}
	<RenameDialog
		currentTitle={displayTitle(target)}
		onConfirm={(title) => renameComic(target, title)}
		onCancel={() => (renaming = null)}
	/>
{/if}

{#if pendingImportUrl}
	<UrlImportConfirm
		url={pendingImportUrl}
		onConfirm={confirmUrlImport}
		onCancel={cancelUrlImport}
	/>
{/if}

<style>
	.page {
		/* Fills <main>'s flex column so SiteFooter's auto margin reaches the bottom. */
		flex: 1;
		display: flex;
		flex-direction: column;
		background-color: var(--color-bg-main);
		color: var(--color-text-main);
		font-family: var(--font-base);
	}

	/* Sections keep their natural height instead of being squashed to fit the column. */
	.page > :global(*) {
		flex-shrink: 0;
	}

	/* Main content fills the free space, so the colophon + footer group is pinned
	   to the bottom (the sticky-footer treatment, extended to the colophon). */
	.home-main {
		flex-grow: 1;
		display: flex;
		flex-direction: column;
	}
	.home-main > :global(*) {
		flex-shrink: 0;
	}

	.linked-folder {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		margin: clamp(12px, 3vw, 30px);
		padding: 0.75rem 1rem;
		background: var(--color-bg-surface);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
	}

	.linked-folder h2 {
		margin: 0;
		font-size: 1rem;
		overflow-wrap: anywhere;
	}

	.linked-folder a {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		min-height: 44px;
		color: var(--color-text-main);
		white-space: nowrap;
	}

	/* Empty-state hero: drop a background photo (e.g. scattered comics on a table) via
	   --home-hero-bg without touching markup. A theme-safe scrim keeps the headline and
	   import panel legible over any photo, in either theme. It grows to fill home-main
	   so the cover wall fills the viewport and the content sits centred. */
	.home-hero {
		flex-grow: 1;
		display: flex;
		flex-direction: column;
		justify-content: center;
		position: relative;
		overflow: hidden;
		padding: 76px 30px 80px;
		border-bottom: 1px solid var(--color-border);
		text-align: center;
		background-image: var(--home-hero-bg, none);
		background-size: cover;
		background-position: center;
	}

	/* Radial scrim: most opaque at the centre so the headline and import panel
	   stay crisp, lighter at the edges so the blurred cover wall breathes.
	   Derived from --color-bg-main, so it tints correctly in every theme. */
	.hero-scrim {
		position: absolute;
		inset: 0;
		z-index: 1;
		background: radial-gradient(
			ellipse 70% 75% at center,
			color-mix(in srgb, var(--color-bg-main) 90%, transparent) 0%,
			color-mix(in srgb, var(--color-bg-main) 78%, transparent) 52%,
			color-mix(in srgb, var(--color-bg-main) 62%, transparent) 100%
		);
	}

	.hero-inner {
		position: relative;
		z-index: 2;
		max-width: 640px;
		margin: 0 auto;
	}

	.hero-title {
		margin: 0 0 14px;
		font-size: 2.7rem;
		font-weight: 900;
		letter-spacing: -0.04em;
		line-height: 1.02;
		font-family: var(--font-base);
		color: var(--color-text-main);
	}

	.hero-lead {
		margin: 0 auto 30px;
		font-size: 1rem;
		line-height: 1.6;
		color: var(--color-text-secondary);
		max-width: 44ch;
		font-family: var(--font-base);
	}

	@media (max-width: 640px) {
		.hero-title {
			font-size: 2.1rem;
		}
	}
</style>
