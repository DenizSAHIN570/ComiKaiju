<script lang="ts">
	import { onDestroy, onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { SvelteMap } from 'svelte/reactivity';
	import { comicStorage } from '#lib/storage/comicStorage.ts';
	import { formatProgressBackup, parseProgressBackup } from '#lib/storage/progressBackup.ts';
	import type { ComicBook, FileSystemItem, LinkedComic } from '../../types/comic';
	import { setComic, setLoading, setError, clearError } from '#lib/store/session.ts';
	import {
		COVER_THUMBNAIL_VERSION,
		inspectComic,
		openImportedComic,
		prepareLinkedComic
	} from '#lib/services/comicProcessor.ts';
	import { logger } from '#lib/services/logger.ts';
	import {
		directoryService,
		type DirectoryFile,
		type LinkedFolder
	} from '#lib/services/directoryService.ts';
	import { formatBytes, titleFromFileName } from '#lib/utils/format.ts';
	import AppBar from '#lib/ui/AppBar.svelte';
	import SiteFooter from '#lib/ui/SiteFooter.svelte';
	import AddSheet from '#lib/ui/AddSheet.svelte';
	import CoverCard from '#lib/ui/CoverCard.svelte';
	import RenameDialog from '#lib/ui/RenameDialog.svelte';
	import type { MenuAction } from '#lib/ui/ActionMenu.svelte';
	import { downloadFile } from '#lib/utils/download.ts';

	type LibraryComic = FileSystemItem & { metadata?: ComicBook };
	type FolderStatus = 'loading' | 'ready' | 'needsAccess' | 'error';
	const LINKED_PAGE_SIZE = 48;

	let items = $state<LibraryComic[]>([]);
	let loading = $state(true);
	let renaming = $state<LibraryComic | null>(null);
	let addOpen = $state(false);
	let sort = $state<'recent' | 'name' | 'size'>('recent');
	const libraryFragment = $derived(page.state.libraryFragment ?? page.url.hash);
	const location = $derived(new URLSearchParams(libraryFragment.slice(1)));
	const search = $derived(location.get('search') ?? '');
	const query = $derived(search.trim().toLocaleLowerCase());

	let folder = $state.raw<LinkedFolder | null>(null);
	let catalog = $state.raw<LinkedComic[]>([]);
	const covers = new SvelteMap<string, LinkedComic>();
	const folderFiles = new SvelteMap<string, DirectoryFile>();
	let folderStatus = $state<FolderStatus>('loading');
	const folderPath = $derived(location.get('folder') ?? '');
	let folderInput = $state<HTMLInputElement>();
	let folderScan: AbortController | null = null;
	let selectingFolder = $state(false);
	let indexingCovers = $state(false);
	let coverIndexError = $state(false);
	let visibleLinkedLimit = $state(LINKED_PAGE_SIZE);

	let backupInput = $state<HTMLInputElement>();
	let backupBusy = $state(false);
	let backupMessage = $state('');

	let supportsPersistentFolder = $state(false);
	let supportsFolderSelection = $state(false);

	const sortedItems = $derived.by(() => {
		const results = items.filter(
			(item) =>
				(item.metadata?.title ?? item.name).toLocaleLowerCase().includes(query) ||
				item.name.toLocaleLowerCase().includes(query)
		);
		if (sort === 'name')
			results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
		if (sort === 'size') results.sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
		return results;
	});

	const visibleFolder = $derived.by(() => {
		// The set is rebuilt from the active folder and search each time.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const children = new Set<string>();
		const files: LinkedComic[] = [];
		for (const file of catalog) {
			if (query) {
				if (file.path.toLocaleLowerCase().includes(query)) files.push(file);
				continue;
			}
			if (!file.path.startsWith(folderPath)) continue;
			const relativePath = file.path.slice(folderPath.length);
			const separator = relativePath.indexOf('/');
			if (separator === -1 || !folderPath) files.push(file);
			if (separator !== -1) children.add(relativePath.slice(0, separator));
		}
		return {
			children: [...children].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
			files
		};
	});

	const breadcrumbs = $derived(folderPath.split('/').filter(Boolean));

	onMount(() => {
		supportsPersistentFolder = directoryService.supportsPersistentFolder;
		supportsFolderSelection = directoryService.supportsFolderSelection;
		void loadLibrary();
		void checkStoredFolder();
	});
	onDestroy(() => folderScan?.abort());

	async function browse(params: URLSearchParams, replace = false) {
		const serialized = params.toString();
		const fragment = serialized ? '#' + serialized : '';
		if (fragment === libraryFragment) return;
		const destination: '/library' | `/library#${string}` = serialized
			? `/library#${serialized}`
			: '/library';
		const state = { ...page.state, libraryFragment: fragment };
		await goto(resolve(destination), { shallow: true, replace, state });
	}

	function updateBrowseParameter(name: 'folder' | 'search', value: string, replace = false) {
		visibleLinkedLimit = LINKED_PAGE_SIZE;
		// Edit a detached copy before updating the navigation state.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity
		const params = new URLSearchParams(location);
		if (value) params.set(name, value);
		else params.delete(name);
		return browse(params, replace);
	}

	function browseFolder(path: string, replace = false) {
		return updateBrowseParameter('folder', path, replace);
	}

	function showCatalog(files: LinkedComic[]) {
		catalog = [...files].sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
		covers.clear();
		for (const file of files) covers.set(file.path, file);
	}

	async function indexCovers(comics: LinkedComic[], signal: AbortSignal) {
		indexingCovers = comics.length > 0;
		try {
			for (const comic of comics) {
				signal.throwIfAborted();
				const entry = folderFiles.get(comic.path);
				if (!entry) continue;
				let file: File;
				try {
					file = await entry.getFile();
				} catch (error) {
					logger.warn('Library', 'Failed to read a linked file', error);
					continue;
				}
				signal.throwIfAborted();
				const unchanged = comic.size === file.size && comic.lastModified === file.lastModified;
				if (
					unchanged &&
					comic.thumbnail &&
					comic.thumbnailVersion === COVER_THUMBNAIL_VERSION &&
					comic.seriesMetadata !== undefined
				)
					continue;
				const updated: LinkedComic = {
					folderId: comic.folderId,
					path: comic.path,
					name: file.name,
					size: file.size,
					lastModified: file.lastModified,
					thumbnail: unchanged ? comic.thumbnail : undefined,
					thumbnailVersion: unchanged ? comic.thumbnailVersion : undefined,
					totalPages: unchanged ? comic.totalPages : undefined,
					seriesMetadata: unchanged ? comic.seriesMetadata : undefined
				};
				try {
					const { thumbnail, pages, seriesMetadata } = await inspectComic(
						file,
						!updated.thumbnail || updated.thumbnailVersion !== COVER_THUMBNAIL_VERSION,
						signal
					);
					if (thumbnail) {
						updated.thumbnail = thumbnail;
						updated.thumbnailVersion = COVER_THUMBNAIL_VERSION;
					}
					updated.totalPages = pages.length;
					updated.seriesMetadata ??= seriesMetadata;
				} catch (error) {
					signal.throwIfAborted();
					logger.warn('Library', 'Failed to index a linked comic cover', error);
				}
				signal.throwIfAborted();
				const saved = await comicStorage.saveLinkedComic(comic, updated);
				signal.throwIfAborted();
				if (saved) covers.set(saved.path, saved);
			}
		} catch (error) {
			if (!signal.aborted) {
				coverIndexError = true;
				logger.warn('Library', 'Could not update the cover catalog', error);
			}
		} finally {
			if (!signal.aborted) indexingCovers = false;
		}
	}

	async function showFolderFiles(folderId: string, files: DirectoryFile[], signal: AbortSignal) {
		const comics = await comicStorage.syncLinkedComics(folderId, files);
		signal.throwIfAborted();
		folderFiles.clear();
		for (const file of files) folderFiles.set(file.path, file);
		showCatalog(comics);
		if (folderPath && !comics.some((file) => file.path.startsWith(folderPath)))
			await browseFolder('', true);
		folderStatus = 'ready';
		void indexCovers(comics, signal);
	}

	async function checkStoredFolder() {
		folderScan?.abort();
		const scan = new AbortController();
		folderScan = scan;
		folderStatus = 'loading';
		indexingCovers = false;
		coverIndexError = false;
		folderFiles.clear();
		try {
			const linked = await directoryService.getFolder();
			scan.signal.throwIfAborted();
			folder = linked;
			if (!linked) {
				showCatalog([]);
				folderStatus = 'ready';
				return;
			}
			const cached = await comicStorage.getLinkedComics(linked.id);
			scan.signal.throwIfAborted();
			showCatalog(cached);

			if (linked.kind === 'selection') {
				if (linked.files) await showFolderFiles(linked.id, linked.files, scan.signal);
				else folderStatus = 'needsAccess';
				return;
			}

			const granted = await directoryService.hasPermission(linked.handle);
			scan.signal.throwIfAborted();
			if (!granted) {
				folderStatus = 'needsAccess';
				return;
			}

			const files = await directoryService.listComics(linked.handle, scan.signal);
			scan.signal.throwIfAborted();
			await showFolderFiles(linked.id, files, scan.signal);
		} catch (error) {
			if (scan.signal.aborted) return;
			folderStatus =
				error instanceof DOMException && error.name === 'NotAllowedError' ? 'needsAccess' : 'error';
			logger.warn('Library', 'Failed to list connected folder', error);
		}
	}

	async function openFolder() {
		if (!supportsPersistentFolder || folder?.kind === 'selection') {
			folderInput?.click();
			return;
		}
		selectingFolder = true;
		try {
			if (await directoryService.openComicsFolder()) await onFolderLinked();
		} catch (error) {
			logger.warn('Library', 'Failed to open folder', error);
			setError(
				'Could not connect this folder. Try another folder or open a folder for this session.'
			);
		} finally {
			selectingFolder = false;
		}
	}

	async function reconnectFolder() {
		if (!folder) return;
		if (folder.kind === 'selection') {
			folderInput?.click();
			return;
		}
		selectingFolder = true;
		try {
			if (await directoryService.requestPermission(folder.handle)) await checkStoredFolder();
			else
				setError(
					'Folder access is still blocked. Choose the folder again to reconnect.',
					'warning'
				);
		} finally {
			selectingFolder = false;
		}
	}

	async function pickFileSelection(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		if (!input.files?.length) return;
		try {
			if (await directoryService.linkFileSelection(input.files)) await onFolderLinked();
		} catch (error) {
			logger.warn('Library', 'Failed to open selected folder', error);
			setError('Could not open the selected folder.');
		} finally {
			input.value = '';
		}
	}

	async function onFolderLinked() {
		addOpen = false;
		const linked = await directoryService.getFolder();
		if (linked?.id !== folder?.id) await browse(new URLSearchParams(), true);
		await checkStoredFolder();
	}

	async function openLocalFile(comicEntry: LinkedComic) {
		const file = folderFiles.get(comicEntry.path);
		if (!file) {
			if (folderStatus === 'needsAccess' || folderStatus === 'error') await reconnectFolder();
			return;
		}
		folderScan?.abort();
		indexingCovers = false;
		clearError();
		setLoading(true, 'Opening local comic…');
		try {
			const source = await file.getFile();
			const comic = await prepareLinkedComic(source, comicEntry, covers.get(file.path));
			setComic(comic, source);
			await goto(resolve('/reader'), { state: { readerLibraryFragment: libraryFragment } });
		} catch (error) {
			logger.error('Library', 'Failed to open linked comic', error);
			if (error instanceof DOMException && error.name === 'NotAllowedError') {
				folderScan?.abort();
				indexingCovers = false;
				folderFiles.clear();
				folderStatus = 'needsAccess';
				setError('Reconnect the folder to read this comic.');
			} else {
				setError(error instanceof Error ? error.message : 'Failed to open local comic.');
			}
		} finally {
			setLoading(false);
		}
	}

	async function loadLibrary() {
		loading = true;
		try {
			items = await comicStorage.getLibraryComics();
		} catch (error) {
			logger.error('Library', 'Failed to load library', error);
			setError('Failed to load library', 'error');
		} finally {
			loading = false;
		}
	}

	async function openComic(item: FileSystemItem) {
		clearError();
		setLoading(true, 'Opening comic…');
		try {
			await openImportedComic(item);
		} catch (error) {
			logger.error('Library', 'Error opening comic', error);
			setError(error instanceof Error ? error.message : 'Failed to open comic.');
		} finally {
			setLoading(false);
		}
	}

	async function deleteItem(item: FileSystemItem) {
		if (!confirm('Delete "' + item.name + '" from the library?')) return;
		try {
			await comicStorage.deleteComic(item.id);
			await loadLibrary();
		} catch (error) {
			logger.error('Library', 'Failed to delete item', error);
			setError('Failed to delete comic', 'error');
		}
	}

	async function renameItem(item: LibraryComic, title: string) {
		try {
			await comicStorage.renameComic(item.id, title);
			await loadLibrary();
		} catch (error) {
			logger.error('Library', 'Failed to rename comic', error);
			setError('Failed to rename comic', 'error');
		} finally {
			renaming = null;
		}
	}

	async function downloadItem(item: FileSystemItem) {
		try {
			const file = await comicStorage.getFile(item.id);
			if (!file) {
				setError('This comic’s file is missing from storage.', 'error');
				return;
			}
			downloadFile(file);
		} catch (error) {
			logger.error('Library', 'Failed to download comic', error);
			setError('Failed to download comic', 'error');
		}
	}

	function itemActions(item: LibraryComic): MenuAction[] {
		return [
			{ label: 'Rename', onselect: () => (renaming = item) },
			{ label: 'Download', onselect: () => void downloadItem(item) },
			{ label: 'Delete', danger: true, onselect: () => void deleteItem(item) }
		];
	}

	async function exportProgress() {
		backupBusy = true;
		backupMessage = '';
		try {
			const entries = await comicStorage.exportReadingProgress();
			if (entries.length === 0) {
				backupMessage = 'Read a comic before exporting your progress.';
				return;
			}

			const url = URL.createObjectURL(
				new Blob([formatProgressBackup(entries)], { type: 'application/json' })
			);
			const link = document.createElement('a');
			link.href = url;
			link.download = 'comikaiju-reading-progress.json';
			link.click();
			setTimeout(() => URL.revokeObjectURL(url), 1000);
			backupMessage = 'Exported reading progress.';
		} catch (error) {
			logger.warn('Library', 'Failed to export progress', error);
			backupMessage = 'Could not export reading progress.';
		} finally {
			backupBusy = false;
		}
	}

	async function restoreProgress(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;
		backupBusy = true;
		backupMessage = '';
		try {
			const entries = parseProgressBackup(await file.text());
			const { restored, pending, unchanged } = await comicStorage.restoreReadingProgress(entries);
			const details: string[] = [];
			if (restored) details.push(restored + ' updated');
			if (pending) details.push(pending + ' ready to restore when the matching comics are opened');
			if (unchanged) details.push(unchanged + ' already up to date');
			backupMessage = details.length
				? details.join(', ') + '.'
				: 'This backup has no reading progress.';
			await loadLibrary();
		} catch (error) {
			logger.warn('Library', 'Failed to restore progress', error);
			backupMessage = 'Could not restore this file. Choose a ComiKaiju reading progress backup.';
		} finally {
			input.value = '';
			backupBusy = false;
		}
	}

	function itemMeta(item: LibraryComic) {
		const size = item.size === undefined ? 'Unknown size' : formatBytes(item.size);
		return item.metadata?.totalPages ? item.metadata.totalPages + 'p · ' + size : size;
	}

	function itemProgress(item: LibraryComic) {
		const meta = item.metadata;
		if (!meta?.totalPages || !meta.lastRead) return 0;
		return Math.min(1, ((meta.currentPage ?? 0) + 1) / meta.totalPages);
	}
</script>

<svelte:head>
	<title>Library - ComiKaiju</title>
	<meta
		name="description"
		content="Browse comics stored in your browser and in connected folders."
	/>
</svelte:head>

<AppBar active="library" onadd={() => (addOpen = true)} />

<div class="lib-sub">
	<label class="search">
		<span>Search library</span>
		<input
			type="search"
			value={search}
			oninput={(event) => updateBrowseParameter('search', event.currentTarget.value, true)}
			placeholder="Comic or folder name"
		/>
	</label>
	<label class="sort">
		Sort imported
		<select bind:value={sort}>
			<option value="recent">Recent</option>
			<option value="name">Name</option>
			<option value="size">Size</option>
		</select>
	</label>
</div>

{#if supportsPersistentFolder || supportsFolderSelection || folder}
	<section aria-labelledby="folder-heading">
		<div class="section-head">
			<h2 id="folder-heading">{folder?.name ?? 'Linked folder'}</h2>
			<div class="actions">
				{#if catalog.length}
					<span class="comic-count">
						{catalog.length}
						{catalog.length === 1 ? 'comic' : 'comics'}
					</span>
				{/if}
				{#if folderStatus === 'needsAccess' && folder}
					<button
						type="button"
						class="btn btn-secondary"
						onclick={reconnectFolder}
						disabled={selectingFolder}
					>
						Reconnect folder
					</button>
				{/if}
				{#if supportsPersistentFolder || supportsFolderSelection}
					<button
						type="button"
						class="btn btn-secondary"
						onclick={openFolder}
						disabled={selectingFolder}
					>
						{folder ? 'Change folder' : 'Connect folder'}
					</button>
				{/if}
				{#if supportsPersistentFolder && supportsFolderSelection && folder?.kind !== 'selection'}
					<button type="button" class="btn btn-secondary" onclick={() => folderInput?.click()}>
						Select for this session
					</button>
				{/if}
				{#if folder?.kind === 'persistent' && folderStatus === 'ready'}
					<button
						type="button"
						class="btn btn-secondary"
						onclick={checkStoredFolder}
						disabled={indexingCovers}
					>
						Rescan folder
					</button>
				{/if}
			</div>
		</div>
		{#if folderStatus === 'loading'}
			<p class="state-msg">Scanning folder…</p>
		{:else if folderStatus === 'needsAccess' && folder}
			<p class="state-msg">
				{folder.kind === 'selection'
					? 'Select the folder again to reopen its files.'
					: 'Reconnect the folder to open its comics.'}
			</p>
		{:else if folderStatus === 'error'}
			<p class="state-msg">Couldn't list the connected folder. Choose the folder again.</p>
		{:else if !folder}
			<p class="state-msg">Browse comics in an existing folder and its subfolders.</p>
		{:else if catalog.length === 0}
			<p class="state-msg">No comics found in this folder or its subfolders.</p>
		{/if}
		{#if indexingCovers}
			<p class="state-msg" role="status">Indexing comic covers…</p>
		{:else if coverIndexError}
			<p class="state-msg" role="status">Some covers could not be saved.</p>
		{/if}
		{#if folder && catalog.length > 0}
			{#if !query && breadcrumbs.length > 0}
				<nav class="breadcrumbs" aria-label="Folder path">
					<button type="button" class="btn btn-secondary" onclick={() => browseFolder('')}>
						{folder.name}
					</button>
					{#each breadcrumbs as part, index (index)}
						<span aria-hidden="true">/</span>
						{#if index === breadcrumbs.length - 1}
							<span aria-current="page">{part}</span>
						{:else}
							<button
								type="button"
								class="btn btn-secondary"
								onclick={() => browseFolder(breadcrumbs.slice(0, index + 1).join('/') + '/')}
							>
								{part}
							</button>
						{/if}
					{/each}
				</nav>
			{/if}
			{#if visibleFolder.children.length > 0}
				<ul class="subfolders" aria-label="Subfolders">
					{#each visibleFolder.children as child (child)}
						<li>
							<button
								type="button"
								class="btn btn-secondary subfolder"
								onclick={() => browseFolder(folderPath + child + '/')}
							>
								{child}
							</button>
						</li>
					{/each}
				</ul>
			{/if}
			{#if visibleFolder.files.length > 0}
				<div class="libgrid">
					{#each visibleFolder.files.slice(0, visibleLinkedLimit) as file (file.path)}
						{@const details = covers.get(file.path) ?? file}
						<CoverCard
							title={titleFromFileName(file.name)}
							thumbnail={details.thumbnail}
							meta={(query || !folderPath) && file.path.includes('/')
								? file.path.slice(0, file.path.lastIndexOf('/'))
								: details.totalPages
									? `${details.totalPages}p · Linked file`
									: 'Linked file'}
							onopen={() => openLocalFile(file)}
						/>
					{/each}
				</div>
				{#if visibleFolder.files.length > visibleLinkedLimit}
					<div class="state-msg">
						<button
							type="button"
							class="btn btn-secondary"
							onclick={() => (visibleLinkedLimit += LINKED_PAGE_SIZE)}
						>
							Show more comics
						</button>
					</div>
				{/if}
			{:else if query}
				<p class="state-msg">No matching comics in the linked folder.</p>
			{/if}
		{/if}
		<input
			bind:this={folderInput}
			type="file"
			webkitdirectory
			multiple
			hidden
			onchange={pickFileSelection}
		/>
	</section>
{/if}

<section aria-labelledby="imported-heading">
	<div class="section-head">
		<h2 id="imported-heading">Imported</h2>
		<span class="comic-count">{items.length} {items.length === 1 ? 'comic' : 'comics'}</span>
	</div>

	{#if loading}
		<p class="state-msg">Loading…</p>
	{:else if items.length === 0}
		<div class="state-msg empty">
			<p>No imported comics yet.</p>
			<button type="button" class="btn btn-secondary" onclick={() => (addOpen = true)}>
				Add comics
			</button>
		</div>
	{:else if sortedItems.length === 0}
		<p class="state-msg">No matching imported comics.</p>
	{:else}
		<div class="libgrid">
			{#each sortedItems as item, i (item.id)}
				<CoverCard
					title={item.metadata?.title ?? titleFromFileName(item.name)}
					thumbnail={item.thumbnail}
					thumbnailVersion={item.thumbnailVersion}
					coverSource={{ kind: 'imported', id: item.id }}
					index={i + 1}
					meta={itemMeta(item)}
					progress={itemProgress(item)}
					onopen={() => openComic(item)}
					actions={itemActions(item)}
				/>
			{/each}
		</div>
	{/if}
</section>

<details class="progress-backup">
	<summary class="btn btn-secondary">Reading progress backup</summary>
	<div class="backup-content">
		<p>
			Export your place in each comic. Restore a backup to resume when you reopen the same archives.
		</p>
		<div class="actions">
			<button
				type="button"
				class="btn btn-secondary"
				onclick={exportProgress}
				disabled={backupBusy}
			>
				Export progress
			</button>
			<button
				type="button"
				class="btn btn-secondary"
				onclick={() => backupInput?.click()}
				disabled={backupBusy}
			>
				Restore progress
			</button>
		</div>
		{#if backupMessage}<p role="status">{backupMessage}</p>{/if}
	</div>
	<input
		bind:this={backupInput}
		type="file"
		accept=".json,application/json"
		hidden
		onchange={restoreProgress}
	/>
</details>

<SiteFooter />

{#if renaming}
	{@const target = renaming}
	<RenameDialog
		currentTitle={target.metadata?.title ?? titleFromFileName(target.name)}
		onConfirm={(title) => renameItem(target, title)}
		onCancel={() => (renaming = null)}
	/>
{/if}

<AddSheet
	open={addOpen}
	onclose={() => (addOpen = false)}
	oncomplete={loadLibrary}
	onfolderlinked={onFolderLinked}
/>

<style>
	.lib-sub,
	.section-head,
	.actions,
	.breadcrumbs {
		display: flex;
		align-items: center;
		gap: 8px;
		flex-wrap: wrap;
	}

	.lib-sub,
	.section-head {
		justify-content: space-between;
		margin-inline: clamp(16px, 4vw, 30px);
		font-family: var(--font-base);
	}

	.lib-sub {
		padding-top: 16px;
		font-size: var(--font-size-small);
		color: var(--color-text-secondary);
	}

	.search,
	.sort {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-wrap: wrap;
	}

	.search input,
	.sort select {
		background: var(--color-bg-main);
		color: var(--color-text-main);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		font: inherit;
		min-height: 36px;
		padding: 4px 8px;
	}

	.section-head {
		margin-top: 22px;
	}

	.section-head h2 {
		font-size: 0.95rem;
		margin: 0;
		overflow-wrap: anywhere;
	}

	.comic-count {
		color: var(--color-text-secondary);
		font-size: var(--font-size-small);
	}

	.breadcrumbs,
	.subfolders,
	.progress-backup {
		margin: 12px clamp(16px, 4vw, 30px);
		overflow-wrap: anywhere;
	}

	.subfolders {
		display: flex;
		gap: 8px;
		flex-wrap: wrap;
		list-style: none;
		padding: 0;
	}

	.subfolder {
		background: var(--color-bg-surface);
	}

	.libgrid {
		padding: 20px clamp(16px, 4vw, 30px) 30px;
		display: grid;
		grid-template-columns: repeat(6, minmax(0, 1fr));
		gap: 24px 22px;
	}

	.state-msg {
		margin: 20px clamp(16px, 4vw, 30px) 30px;
		color: var(--color-text-secondary);
		font-family: var(--font-base);
	}

	.state-msg.empty {
		text-align: center;
		padding: 2rem 0;
	}

	.progress-backup {
		padding: 12px 0 18px;
		color: var(--color-text-secondary);
		border-top: 1px solid var(--color-border);
		font-size: var(--font-size-small);
	}

	.progress-backup summary {
		list-style: none;
		min-height: 44px;
	}

	.progress-backup summary::-webkit-details-marker {
		display: none;
	}

	.progress-backup summary::after {
		content: '';
		width: 0.45rem;
		height: 0.45rem;
		margin-inline-start: 0.35rem;
		border-inline-end: 1px solid currentColor;
		border-block-end: 1px solid currentColor;
		transform: translateY(-0.15rem) rotate(45deg);
	}

	.progress-backup[open] summary::after {
		transform: translateY(0.1rem) rotate(225deg);
	}

	.backup-content {
		display: grid;
		gap: 0.65rem;
		margin-top: 0.8rem;
	}

	@media (max-width: 1100px) {
		.libgrid {
			grid-template-columns: repeat(4, minmax(0, 1fr));
		}
	}

	@media (max-width: 700px) {
		.libgrid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
