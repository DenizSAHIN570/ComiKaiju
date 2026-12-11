<script lang="ts">
	import { onMount, untrack } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { comicStorage } from '#lib/storage/comicStorage.ts';
	import { logger } from '#lib/services/logger.ts';
	import { modal } from './modal';

	let {
		archiveHash,
		comicTitle,
		totalPages,
		currentPage,
		visible,
		onLoadThumbnail,
		onJump,
		onClose
	}: {
		archiveHash: string;
		comicTitle: string;
		totalPages: number;
		currentPage: number;
		visible: { first: number; last: number };
		onLoadThumbnail: (index: number) => Promise<string>;
		onJump: (index: number) => void;
		onClose: () => void;
	} = $props();

	let strip: HTMLDivElement;
	let bookmarkActions = $state<HTMLDivElement>();
	let dialog: HTMLDialogElement;
	let focusedPage = $state(untrack(() => currentPage));
	let bookmarks = $state<number[]>();
	let bookmarkBusy = $state(false);
	let bookmarkError = $state('');
	const thumbnails = new SvelteMap<number, string | null>();
	// Only visible tiles wait for extraction. Keep the queue independent of rendering.
	// eslint-disable-next-line svelte/prefer-svelte-reactivity
	const queued = new Set<number>();
	let loadingIndex: number | undefined;
	let closed = false;
	const pages = $derived(Array.from({ length: totalPages }, (_, index) => index));

	async function loadThumbnails() {
		if (loadingIndex !== undefined) return;
		for (const index of queued) {
			queued.delete(index);
			loadingIndex = index;
			try {
				const thumbnail = await onLoadThumbnail(index);
				if (!closed) thumbnails.set(index, thumbnail);
			} catch {
				if (!closed) thumbnails.set(index, null);
			} finally {
				loadingIndex = undefined;
			}
		}
	}

	async function readBookmarks() {
		try {
			const stored = await comicStorage.getPageBookmarks(archiveHash);
			bookmarks = stored.filter((index) => index >= 0 && index < totalPages);
			bookmarkError = '';
		} catch (error) {
			logger.warn('Reader', 'Could not load bookmarks', error);
			bookmarkError = 'Could not load bookmarks.';
		}
	}

	function isBackdrop(event: MouseEvent) {
		if (event.target !== dialog) return false;
		const { left, right, top, bottom } = dialog.getBoundingClientRect();
		return (
			event.clientX < left ||
			event.clientX >= right ||
			event.clientY < top ||
			event.clientY >= bottom
		);
	}

	onMount(() => {
		void readBookmarks();
		let startedOnBackdrop = false;
		const handlePointerDown = (event: PointerEvent) => {
			startedOnBackdrop = isBackdrop(event);
		};
		const handleClick = (event: MouseEvent) => {
			if (startedOnBackdrop && isBackdrop(event)) dialog.close();
			startedOnBackdrop = false;
		};
		dialog.addEventListener('pointerdown', handlePointerDown);
		dialog.addEventListener('click', handleClick);

		const current = strip.querySelector<HTMLElement>('[aria-current="page"]');
		if (current)
			strip.scrollLeft = current.offsetLeft - (strip.clientWidth - current.offsetWidth) / 2;

		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const index = Number((entry.target as HTMLElement).dataset.page);
					if (entry.isIntersecting) {
						if (loadingIndex !== index && !thumbnails.has(index)) queued.add(index);
					} else {
						queued.delete(index);
					}
				}
				void loadThumbnails();
			},
			{ root: strip }
		);
		for (const button of strip.querySelectorAll('[data-page]')) observer.observe(button);

		return () => {
			closed = true;
			observer.disconnect();
			queued.clear();
			dialog.removeEventListener('pointerdown', handlePointerDown);
			dialog.removeEventListener('click', handleClick);
		};
	});

	function jump(index: number) {
		onJump(index);
		dialog.close();
	}

	function handleThumbnailKey(event: KeyboardEvent, index: number) {
		const targets: Record<string, number> = {
			ArrowLeft: Math.max(0, index - 1),
			ArrowRight: Math.min(totalPages - 1, index + 1),
			Home: 0,
			End: totalPages - 1
		};
		if (!Object.hasOwn(targets, event.key)) return;
		event.preventDefault();
		strip.querySelector<HTMLButtonElement>(`[data-page="${targets[event.key]}"]`)?.focus();
	}

	async function setBookmark(index: number, bookmarked: boolean, source?: HTMLButtonElement) {
		if (!bookmarks || bookmarkBusy) return;
		bookmarkBusy = true;
		bookmarkError = '';
		try {
			const updated = await comicStorage.setPageBookmarked(
				archiveHash,
				index,
				bookmarked,
				comicTitle
			);
			if (source && document.activeElement === source) {
				const next = source.closest('li')?.nextElementSibling?.querySelector('button');
				(next ?? bookmarkActions?.querySelector('button'))?.focus();
			}
			bookmarks = updated.filter((page) => page >= 0 && page < totalPages);
		} catch (error) {
			logger.warn('Reader', 'Could not update bookmarks', error);
			bookmarkError = 'Could not update bookmarks. Try again.';
		} finally {
			bookmarkBusy = false;
		}
	}
</script>

<dialog bind:this={dialog} use:modal onclose={onClose} aria-labelledby="reader-pages-title">
	<header>
		<h2 id="reader-pages-title">Pages</h2>
		<button type="button" class="btn btn-secondary" onclick={() => dialog.close()}>Close</button>
	</header>

	<div class="strip" bind:this={strip} role="group" aria-label="Page thumbnails">
		{#each pages as index (index)}
			{@const thumbnail = thumbnails.get(index)}
			<button
				type="button"
				class="thumbnail"
				data-page={index}
				aria-current={index === currentPage ? 'page' : undefined}
				tabindex={index === focusedPage ? 0 : -1}
				onfocus={() => (focusedPage = index)}
				onkeydown={(event) => handleThumbnailKey(event, index)}
				onclick={() => jump(index)}
			>
				<span class="preview">
					{#if thumbnail}
						<img src={thumbnail} alt="" draggable="false" />
					{/if}
				</span>
				<span>Page {index + 1}</span>
			</button>
		{/each}
	</div>

	<section aria-labelledby="reader-bookmarks-title">
		<h3 id="reader-bookmarks-title">Bookmarks</h3>
		{#if bookmarkError}
			<p role="alert">{bookmarkError}</p>
		{/if}
		{#if bookmarks}
			<div class="bookmark-actions" bind:this={bookmarkActions}>
				{#each visible.first === visible.last ? [visible.first] : [visible.first, visible.last] as index (index)}
					{@const bookmarked = bookmarks.includes(index)}
					<button
						type="button"
						class="btn btn-secondary"
						aria-disabled={bookmarkBusy}
						aria-pressed={bookmarked}
						onclick={() => setBookmark(index, !bookmarked)}
					>
						Bookmark page {index + 1}
					</button>
				{/each}
			</div>
			{#if bookmarks.length}
				<ul>
					{#each bookmarks as index (index)}
						<li>
							<button type="button" class="btn btn-secondary" onclick={() => jump(index)}>
								Go to page {index + 1}
							</button>
							<button
								type="button"
								class="btn btn-secondary"
								aria-label="Remove bookmark for page {index + 1}"
								aria-disabled={bookmarkBusy}
								onclick={(event) => setBookmark(index, false, event.currentTarget)}
							>
								Remove
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				<p>No bookmarks yet.</p>
			{/if}
		{:else if bookmarkError}
			<button type="button" class="btn btn-secondary" onclick={readBookmarks}>Retry</button>
		{:else}
			<p role="status">Loading bookmarks…</p>
		{/if}
	</section>
</dialog>

<style>
	dialog {
		width: min(46rem, calc(100% - 1.5rem));
		max-height: min(32rem, calc(100dvh - 1.5rem));
		margin: auto;
		padding: 1rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg-surface);
		color: var(--color-text-main);
	}

	dialog::backdrop {
		background: rgb(0 0 0 / 60%);
	}

	header,
	li,
	.bookmark-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	header {
		justify-content: space-between;
	}

	h2,
	h3,
	p {
		margin: 0;
	}

	section {
		display: grid;
		gap: 0.5rem;
		padding-top: 0.75rem;
	}

	.bookmark-actions {
		flex-wrap: wrap;
	}

	button[aria-pressed='true'] {
		border-color: var(--color-primary);
		color: var(--color-primary);
	}

	ul {
		display: grid;
		gap: 0.4rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.strip {
		position: relative;
		display: flex;
		gap: 0.5rem;
		margin-top: 0.75rem;
		padding: 0.25rem 0.25rem 0.5rem;
		overflow-x: auto;
		overscroll-behavior-inline: contain;
	}

	.thumbnail {
		flex: 0 0 5.25rem;
		display: grid;
		gap: 0.25rem;
		padding: 0.25rem;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg-main);
		color: inherit;
		cursor: pointer;
		white-space: nowrap;
	}

	.thumbnail:hover,
	.thumbnail[aria-current] {
		border-color: var(--color-primary);
		color: var(--color-primary);
	}

	.preview {
		display: grid;
		place-items: center;
		height: 6.5rem;
		background: var(--color-bg-surface);
	}

	.preview img {
		width: 100%;
		height: 100%;
		min-height: 0;
		object-fit: contain;
	}
</style>
