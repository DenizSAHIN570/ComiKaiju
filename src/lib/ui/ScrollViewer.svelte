<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { currentPageIndex, viewSettings } from '../store/session.js';
	import type { ComicBook } from '../../types/comic.js';
	import type { FilterConfig } from '#lib/store/filterStore.ts';
	import { FilterEngine } from '#lib/services/filterEngine.ts';
	import { logger } from '#lib/services/logger.ts';
	import { shouldIgnoreReaderShortcut } from '#lib/reader/readerKeyboard.ts';

	const MIN_ZOOM = 0.5;
	const MAX_ZOOM = 4;
	const filterEngine = new FilterEngine();

	export let comic: ComicBook;
	export let onExtractPage: (index: number) => Promise<Blob>;
	export let onToggleUi: () => void;
	export let onHideUi: () => void;
	export let customFilterConfig: FilterConfig | null = null;

	let container: HTMLDivElement;

	let pageUrls: (string | null | 'loading' | 'error')[] = Array(comic.totalPages).fill(null);
	// Cached raw page blobs so the filter can be (re)applied without re-extracting.
	const rawBlobs: (Blob | undefined)[] = Array(comic.totalPages).fill(undefined);
	const renderVersions: number[] = Array(comic.totalPages).fill(0);
	let filterVersion = 0;
	let disposed = false;
	let toolbarScrollTop: number | null = null;

	let lazyObserver: IntersectionObserver;
	let progressObserver: IntersectionObserver;

	// fit-height / original pages can exceed the viewport width, so allow
	// horizontal scroll for them (and whenever zoomed past 1).
	$: overflowX =
		$viewSettings.zoomLevel > 1 || $viewSettings.fitMode !== 'fit-width' ? 'auto' : 'hidden';

	// Per-page image sizing for the webtoon viewer, mirroring the page-mode fit
	// options: fit-width fills the container width, fit-height sizes each page to
	// one viewport height, original is native pixels — all scaled by zoom.
	$: imgStyle = (() => {
		const z = $viewSettings.zoomLevel;
		switch ($viewSettings.fitMode) {
			case 'fit-height':
				return `height:${z * 100}dvh;height:${z * 100}cqh;width:auto;max-width:none;`;
			case 'original':
				return `width:auto;height:auto;max-width:none;zoom:${z};`;
			default:
				return `width:${z * 100}%;height:auto;`;
		}
	})();

	// Zoom is a manual adjustment on top of the fit baseline (zoom = 1 = exact
	// fit). Reset it when the fit mode changes so the new fit is exact, and so a
	// leftover page-mode zoom scale doesn't carry into the webtoon viewer.
	let prevFitReset = $viewSettings.fitMode;
	$: if ($viewSettings.fitMode !== prevFitReset) {
		// Tracks the last-seen fit mode across reactive runs; the write is read on
		// the next run, which the linter's single-pass flow analysis can't see.
		// eslint-disable-next-line no-useless-assignment
		prevFitReset = $viewSettings.fitMode;
		viewSettings.update((s) => ({ ...s, zoomLevel: 1 }));
	}

	// Re-render already-loaded pages when the active filter changes.
	$: void applyFilterToLoaded(customFilterConfig);

	// Pinch-to-zoom state — internal bookkeeping, never read reactively, so a
	// plain Map is intentional (no need for svelte/reactivity's SvelteMap).
	const pinchPointers = new Map<number, { x: number; y: number }>();
	let isPinching = false;
	let pinchStartDistance = 0;
	let pinchStartZoom = 1;

	export function goToPage(index: number) {
		const el = container.querySelector(`[data-index="${index}"]`);
		if (!el) return;
		el.scrollIntoView({ behavior: 'instant', block: 'start', inline: 'nearest' });
		toolbarScrollTop = container.scrollTop;
		currentPageIndex.set(index);
	}

	async function loadPage(index: number) {
		if (pageUrls[index] !== null && pageUrls[index] !== 'error') return;

		pageUrls[index] = 'loading';
		pageUrls = pageUrls;

		try {
			const blob = await onExtractPage(index);
			if (disposed) return;
			rawBlobs[index] = blob;
			await updatePageUrl(index, blob, customFilterConfig);
		} catch (err) {
			if (disposed) return;
			logger.error('ScrollViewer', `Failed to load page ${index}`, err);
			pageUrls[index] = 'error';
			pageUrls = pageUrls;
		}
	}

	// Produce the display URL for a page blob, applying the active filter (via an
	// offscreen canvas) when one is set. Falls back to the raw blob on any failure.
	async function renderPage(blob: Blob, config: FilterConfig | null): Promise<string> {
		if (!config) {
			return URL.createObjectURL(blob);
		}

		try {
			const bitmap = await createImageBitmap(blob);
			const canvas = document.createElement('canvas');
			canvas.width = bitmap.width;
			canvas.height = bitmap.height;
			const ctx = canvas.getContext('2d', { willReadFrequently: true });
			if (!ctx) {
				bitmap.close();
				return URL.createObjectURL(blob);
			}
			try {
				ctx.drawImage(bitmap, 0, 0);
			} finally {
				bitmap.close();
			}
			filterEngine.applyFilter(ctx, config);
			const filtered = await new Promise<Blob | null>((resolve) =>
				canvas.toBlob(resolve, 'image/jpeg', 0.92)
			);
			return URL.createObjectURL(filtered ?? blob);
		} catch (err) {
			logger.error('ScrollViewer', 'Failed to apply filter to page', err);
			return URL.createObjectURL(blob);
		}
	}

	async function updatePageUrl(index: number, blob: Blob, config: FilterConfig | null) {
		const version = ++renderVersions[index];
		const next = await renderPage(blob, config);
		if (disposed || version !== renderVersions[index] || config !== customFilterConfig) {
			URL.revokeObjectURL(next);
			return;
		}
		releasePageUrl(pageUrls[index]);
		pageUrls[index] = next;
	}

	function releasePageUrl(url: string | null) {
		if (url && url !== 'loading' && url !== 'error') URL.revokeObjectURL(url);
	}

	async function applyFilterToLoaded(config: FilterConfig | null) {
		const version = ++filterVersion;
		for (let i = 0; i < rawBlobs.length; i++) {
			const raw = rawBlobs[i];
			if (!raw) continue;
			if (disposed || version !== filterVersion) return;
			await updatePageUrl(i, raw, config);
		}
	}

	const SCROLL_SPEED = 8;
	let scrollDirection: 'up' | 'down' | null = null;
	let scrollRafId: number | null = null;

	function scrollLoop() {
		if (!scrollDirection) return;
		container.scrollBy({ top: scrollDirection === 'down' ? SCROLL_SPEED : -SCROLL_SPEED });
		scrollRafId = requestAnimationFrame(scrollLoop);
	}

	function startScroll(direction: 'up' | 'down') {
		if (scrollDirection === direction) return;
		scrollDirection = direction;
		if (!scrollRafId) scrollRafId = requestAnimationFrame(scrollLoop);
	}

	function stopScroll() {
		scrollDirection = null;
		if (scrollRafId !== null) {
			cancelAnimationFrame(scrollRafId);
			scrollRafId = null;
		}
	}

	function handleKeydown(event: KeyboardEvent) {
		if (shouldIgnoreReaderShortcut(event)) return;
		switch (event.key) {
			case 'ArrowUp':
				event.preventDefault();
				startScroll('up');
				break;
			case 'ArrowDown':
			case ' ':
				event.preventDefault();
				startScroll('down');
				break;
			case 'Home':
				event.preventDefault();
				stopScroll();
				container.scrollTo({ top: 0, behavior: 'smooth' });
				break;
			case 'End':
				event.preventDefault();
				stopScroll();
				container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
				break;
			case '+':
			case '=':
				viewSettings.update((s) => ({ ...s, zoomLevel: Math.min(MAX_ZOOM, s.zoomLevel * 1.2) }));
				break;
			case '-':
				viewSettings.update((s) => ({ ...s, zoomLevel: Math.max(MIN_ZOOM, s.zoomLevel / 1.2) }));
				break;
			case '0':
				viewSettings.update((s) => ({ ...s, zoomLevel: 1 }));
				break;
		}
	}

	function handleKeyup(event: KeyboardEvent) {
		if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === ' ') {
			stopScroll();
		}
	}

	function handleWheel(event: WheelEvent) {
		if (event.ctrlKey || event.metaKey) {
			event.preventDefault();
			const factor = event.deltaY > 0 ? 0.9 : 1.1;
			viewSettings.update((s) => ({
				...s,
				zoomLevel: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s.zoomLevel * factor))
			}));
		}
	}

	// Tap detection: a press that moves (native scroll, drag) or pinches is not a tap.
	const TAP_MOVE_THRESHOLD = 6;
	let pressStartX = 0;
	let pressStartY = 0;
	let pressStartScrollTop = 0;
	let ignoreNextTap = false;
	// Where an in-flight smooth tap-scroll is heading, so rapid taps chain from the
	// target page instead of the mid-animation position. Cleared on scrollend.
	let pendingScrollTop: number | null = null;

	// Scroll so the next/previous comic page's top edge sits at the top of the
	// viewport. Page positions come from the wrappers' offsetTop (relative to the
	// scroll container), so pages taller than the screen are stepped whole.
	function stepPage(direction: 1 | -1) {
		const base = pendingScrollTop ?? container.scrollTop;
		const tops = Array.from(
			container.querySelectorAll<HTMLElement>('.page-wrapper'),
			(el) => el.offsetTop
		);
		let target =
			direction === 1
				? (tops.find((top) => top > base + 2) ?? container.scrollHeight)
				: (tops.findLast((top) => top < base - 2) ?? 0);
		target = Math.max(0, Math.min(target, container.scrollHeight - container.clientHeight));
		// No movement means no scrollend event to clear the pending target.
		pendingScrollTop = Math.abs(target - container.scrollTop) < 1 ? null : target;
		container.scrollTo({ top: target, behavior: 'smooth' });
	}

	function clearPendingScroll() {
		pendingScrollTop = null;
	}

	// Same zones as page mode: left third steps back one comic page, right third
	// forward one (swapped for RTL), middle toggles the toolbar.
	function handleTap(event: MouseEvent) {
		if (ignoreNextTap || Math.abs(container.scrollTop - pressStartScrollTop) > TAP_MOVE_THRESHOLD) {
			ignoreNextTap = false;
			return;
		}

		const rect = container.getBoundingClientRect();
		const relativeX = event.clientX - rect.left;
		const rtl = $viewSettings.readingDirection === 'rtl';

		if (relativeX < rect.width / 3) {
			stopScroll();
			stepPage(rtl ? 1 : -1);
			onHideUi();
		} else if (relativeX > rect.width * (2 / 3)) {
			stopScroll();
			stepPage(rtl ? -1 : 1);
			onHideUi();
		} else {
			onToggleUi();
		}
	}

	function handlePointerDown(event: PointerEvent) {
		pinchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pinchPointers.size === 1) {
			pressStartX = event.clientX;
			pressStartY = event.clientY;
			pressStartScrollTop = container.scrollTop;
			ignoreNextTap = false;
		}
		if (pinchPointers.size === 2) {
			ignoreNextTap = true;
			const pts = Array.from(pinchPointers.values());
			pinchStartDistance = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
			pinchStartZoom = $viewSettings.zoomLevel;
			isPinching = true;
		}
	}

	function handlePointerMove(event: PointerEvent) {
		if (!pinchPointers.has(event.pointerId)) return;
		pinchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (Math.hypot(event.clientX - pressStartX, event.clientY - pressStartY) > TAP_MOVE_THRESHOLD) {
			ignoreNextTap = true;
		}
		if (!isPinching || pinchPointers.size < 2) return;
		const pts = Array.from(pinchPointers.values());
		const newDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
		if (pinchStartDistance === 0) {
			pinchStartDistance = newDist;
			return;
		}
		const newZoom = Math.min(
			MAX_ZOOM,
			Math.max(MIN_ZOOM, pinchStartZoom * (newDist / pinchStartDistance))
		);
		viewSettings.update((s) => ({ ...s, zoomLevel: newZoom }));
	}

	function handlePointerUp(event: PointerEvent) {
		pinchPointers.delete(event.pointerId);
		if (pinchPointers.size < 2) {
			isPinching = false;
			pinchStartDistance = 0;
		}
	}

	onMount(() => {
		// Entering scroll mode: clear any absolute zoom scale left by page mode
		// so fit-width/fit-height start as an exact viewport fit.
		viewSettings.update((s) => ({ ...s, zoomLevel: 1 }));

		// Local intersection-ratio bookkeeping, not reactive state.
		const ratioMap = new Map<number, number>();

		lazyObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						const el = entry.target as HTMLElement;
						const index = parseInt(el.dataset.index ?? '-1', 10);
						if (index >= 0) {
							loadPage(index);
						}
					}
				}
			},
			{ rootMargin: '1500px' }
		);

		progressObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					const el = entry.target as HTMLElement;
					const index = parseInt(el.dataset.index ?? '-1', 10);
					if (index >= 0) {
						ratioMap.set(index, entry.intersectionRatio);
					}
				}

				// Preserve an explicit page choice when short pages share the viewport.
				if (toolbarScrollTop === container.scrollTop) return;
				toolbarScrollTop = null;

				let bestIndex = -1;
				let bestRatio = 0;
				for (const [index, ratio] of ratioMap) {
					if (ratio > bestRatio) {
						bestRatio = ratio;
						bestIndex = index;
					}
				}

				if (bestIndex >= 0) {
					currentPageIndex.set(bestIndex);
				}
			},
			{ threshold: [0, 0.5, 1] }
		);

		container.querySelectorAll<HTMLElement>('[data-index]').forEach((el) => {
			lazyObserver.observe(el);
			progressObserver.observe(el);
		});

		window.addEventListener('keydown', handleKeydown);
		window.addEventListener('keyup', handleKeyup);
		container.addEventListener('wheel', handleWheel, { passive: false });

		container.addEventListener('scrollend', clearPendingScroll);
		container.addEventListener('pointerdown', handlePointerDown);
		container.addEventListener('pointermove', handlePointerMove);
		container.addEventListener('pointerup', handlePointerUp);
		container.addEventListener('pointercancel', handlePointerUp);

		goToPage($currentPageIndex);
	});

	onDestroy(() => {
		disposed = true;
		lazyObserver?.disconnect();
		progressObserver?.disconnect();

		for (const url of pageUrls) releasePageUrl(url);

		stopScroll();
		window.removeEventListener('keydown', handleKeydown);
		window.removeEventListener('keyup', handleKeyup);
		container?.removeEventListener('wheel', handleWheel);

		container?.removeEventListener('scrollend', clearPendingScroll);
		container?.removeEventListener('pointerdown', handlePointerDown);
		container?.removeEventListener('pointermove', handlePointerMove);
		container?.removeEventListener('pointerup', handlePointerUp);
		container?.removeEventListener('pointercancel', handlePointerUp);
	});
</script>

<!-- Keyboard navigation is handled on window (handleKeydown); this click handler is the tap-zone equivalent. -->
<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_static_element_interactions -->
<div
	class="scroll-viewer"
	bind:this={container}
	style="overflow-x: {overflowX};"
	on:click={handleTap}
>
	<div class="pages">
		{#each Array.from({ length: comic.totalPages }, (_, i) => i) as i (i)}
			<div class="page-wrapper" data-index={i}>
				{#if pageUrls[i] && pageUrls[i] !== 'loading' && pageUrls[i] !== 'error'}
					<img
						src={pageUrls[i]}
						alt="Page {i + 1}"
						loading="eager"
						draggable="false"
						style={imgStyle}
					/>
				{:else if pageUrls[i] === 'error'}
					<div class="page-placeholder error"><span>!</span></div>
				{:else}
					<div class="page-placeholder">
						{#if pageUrls[i] === 'loading'}
							<div class="loading-spinner"></div>
							<span>Loading page {i + 1}…</span>
						{:else}
							<span class="page-number">{i + 1}</span>
						{/if}
					</div>
				{/if}
			</div>
		{/each}
	</div>
</div>

<style>
	.scroll-viewer {
		/* Rapid taps on the page zones must not select the page/help text or
		   flash the mobile tap highlight. */
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
		-webkit-tap-highlight-color: transparent;
		overflow-y: auto;
		height: 100%;
		width: 100%;
		container-type: size;
		background: var(--color-bg-main);
		color: var(--color-text-main);
		position: relative;
		touch-action: pan-y;
	}

	.pages {
		width: 100%;
		margin: 0 auto;
	}

	.page-wrapper {
		width: 100%;
		display: flex;
		justify-content: center;
	}

	.page-wrapper img {
		display: block;
	}

	.page-placeholder {
		width: 100%;
		height: calc(90vw * 1.4);
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		background: var(--color-bg-secondary);
		color: var(--color-text-secondary);
		gap: 0.75rem;
		border-bottom: 1px solid var(--color-border);
	}

	.page-placeholder.error {
		color: var(--color-status-error);
	}

	.page-number {
		font-size: 2rem;
		font-weight: 300;
		opacity: 0.4;
	}

	.loading-spinner {
		width: 36px;
		height: 36px;
		border: 4px solid color-mix(in srgb, var(--color-text-main) 15%, transparent);
		border-top-color: var(--color-primary);
		border-radius: 50%;
		animation: spin 1s linear infinite;
	}

	@keyframes spin {
		0% {
			transform: rotate(0deg);
		}
		100% {
			transform: rotate(360deg);
		}
	}
</style>
