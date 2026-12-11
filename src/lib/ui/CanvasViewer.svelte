<script lang="ts">
	import { onMount, onDestroy } from 'svelte';
	import { get } from 'svelte/store';
	import { currentPageIndex, viewSettings } from '../store/session.js';
	import type { FilterConfig } from '#lib/store/filterStore.ts';
	import type { ComicBook } from '../../types/comic.js';
	import { FilterEngine } from '#lib/services/filterEngine.ts';
	import { logger } from '#lib/services/logger.ts';
	import { shouldIgnoreReaderShortcut } from '#lib/reader/readerKeyboard.ts';
	import {
		getPageRange,
		getPageTurn,
		type PageLayout,
		type SpreadAlignment
	} from '#lib/reader/pageLayout.ts';

	const filterEngine = new FilterEngine();

	const MAX_ZOOM = 5;
	const MIN_ZOOM = 0.01;
	const SPREAD_GUTTER = 8;

	export let comic: ComicBook;
	export let onExtractPage: (index: number) => Promise<Blob>;
	export let isUiVisible: boolean;
	export let onToggleUi: () => void;
	export let onHideUi: () => void;

	let canvas: HTMLCanvasElement;
	let ctx: CanvasRenderingContext2D | null = null;

	let images: HTMLImageElement[] = [];
	let contentWidth = 0;
	let contentHeight = 0;
	let gutter = 0;
	let renderedLayout: PageLayout | undefined;
	let renderedAlignment: SpreadAlignment | undefined;
	let mounted = false;
	let pageRequest = 0;
	// Object URLs of in-flight decodes, released once decoded (or on destroy).
	const pendingImageUrls = new Set<string>();
	// Decoded-page cache: the visible spread plus one spread either side, so a
	// page turn draws immediately. In-flight decodes are shared, so flipping
	// mid-load reuses the work instead of restarting it. Plain Maps: internal
	// bookkeeping, never read reactively.
	const decodedPages = new Map<number, HTMLImageElement>();
	const pendingDecodes = new Map<number, Promise<HTMLImageElement>>();

	let isImageLoading = false;
	let failedPages: number[] = [];

	let zoomLevel = 1;
	let panX = 0;
	let panY = 0;
	let isDragging = false;
	let lastPointerX = 0;
	let lastPointerY = 0;

	let ignoreNextTap = false;
	// Where the current press started; moving past TAP_MOVE_THRESHOLD makes it a drag.
	const TAP_MOVE_THRESHOLD = 6;
	let pressStartX = 0;
	let pressStartY = 0;

	// Internal pointer bookkeeping for pinch handling — never read reactively, so
	// a plain Map is intentional (no need for svelte/reactivity's SvelteMap).
	const activePointers = new Map<number, { x: number; y: number }>();
	let isPinching = false;
	let pinchStartDistance = 0;
	let pinchStartZoom = 1;

	let fitApplied = false;
	let prevFitMode = get(viewSettings).fitMode;

	// Active numeric filter config (null = no filter)
	export let customFilterConfig: FilterConfig | null = null;

	// Per-page sources avoid allocating a full-resolution canvas for the whole spread.
	let renderSources: (HTMLImageElement | HTMLCanvasElement)[] = [];
	let firstPage: number;
	let lastPage: number;

	$: pageLayout = $viewSettings.pageLayout;
	$: spreadAlignment = $viewSettings.spreadAlignment;
	$: ({ first: firstPage, last: lastPage } = getPageRange(
		$currentPageIndex,
		comic.totalPages,
		pageLayout,
		spreadAlignment
	));
	$: if (mounted && comic) {
		void loadCurrentPages(firstPage, lastPage, pageLayout, spreadAlignment);
	}

	// Rebuild the filtered source and redraw when the active filter changes.
	$: if (customFilterConfig !== undefined) {
		prepareRenderSource();
		drawCurrentImage();
	}
	$: drawCurrentImage($viewSettings.readingDirection === 'rtl');

	$: {
		const sv = $viewSettings.zoomLevel;
		if (sv !== zoomLevel && canvas) {
			updateZoom(sv, canvas.clientWidth / 2, canvas.clientHeight / 2);
		}
	}

	$: if ($viewSettings.fitMode !== prevFitMode) {
		// Tracks the last-seen fit mode across reactive runs; the write is read on
		// the next run, which the linter's single-pass flow analysis can't see.
		// eslint-disable-next-line no-useless-assignment
		prevFitMode = $viewSettings.fitMode;
		applyViewMode();
	}

	onMount(() => {
		ctx = canvas.getContext('2d');
		mounted = true;

		window.addEventListener('keydown', handleKeydown);
		canvas.addEventListener('pointerdown', handlePointerDown);
		canvas.addEventListener('pointermove', handlePointerMove);
		canvas.addEventListener('pointerup', handlePointerUp);
		canvas.addEventListener('pointercancel', handlePointerUp);
		canvas.addEventListener('wheel', handleWheel, { passive: false });
	});

	onDestroy(() => {
		pageRequest++;
		window.removeEventListener('keydown', handleKeydown);
		canvas?.removeEventListener('pointerdown', handlePointerDown);
		canvas?.removeEventListener('pointermove', handlePointerMove);
		canvas?.removeEventListener('pointerup', handlePointerUp);
		canvas?.removeEventListener('pointercancel', handlePointerUp);
		canvas?.removeEventListener('wheel', handleWheel);

		activePointers.clear();
		decodedPages.clear();
		pendingDecodes.clear();
		releaseImageUrls();
	});

	function releaseImageUrls() {
		for (const url of pendingImageUrls) URL.revokeObjectURL(url);
		pendingImageUrls.clear();
	}

	async function decodePage(index: number) {
		const blob = await onExtractPage(index);
		const img = new Image();
		const url = URL.createObjectURL(blob);
		pendingImageUrls.add(url);
		try {
			img.src = url;
			await img.decode();
			return img;
		} finally {
			if (pendingImageUrls.delete(url)) URL.revokeObjectURL(url);
		}
	}

	function getPage(index: number): Promise<HTMLImageElement> {
		const cached = decodedPages.get(index);
		if (cached) return Promise.resolve(cached);
		let pending = pendingDecodes.get(index);
		if (!pending) {
			pending = decodePage(index)
				.then((img) => {
					decodedPages.set(index, img);
					return img;
				})
				.finally(() => pendingDecodes.delete(index));
			pendingDecodes.set(index, pending);
		}
		return pending;
	}

	// Keep only the visible spread and its neighbours, then warm the next
	// spread (most likely turn) followed by the previous one.
	async function preloadAround(
		first: number,
		last: number,
		layout: PageLayout,
		alignment: SpreadAlignment
	) {
		const count = comic.totalPages;
		const next = last + 1 < count ? getPageRange(last + 1, count, layout, alignment) : null;
		const prev = first > 0 ? getPageRange(first - 1, count, layout, alignment) : null;
		const keepFrom = prev?.first ?? first;
		const keepTo = next?.last ?? last;
		for (const index of decodedPages.keys()) {
			if (index < keepFrom || index > keepTo) decodedPages.delete(index);
		}
		for (const range of [next, prev]) {
			if (!range) continue;
			for (let index = range.first; index <= range.last; index++) {
				try {
					await getPage(index);
				} catch (error) {
					logger.warn('CanvasViewer', `Failed to preload page ${index}`, error);
				}
			}
		}
	}

	async function loadCurrentPages(
		first: number,
		last: number,
		layout: PageLayout,
		alignment: SpreadAlignment
	) {
		if (first < 0 || last < first || last >= comic.totalPages) return;

		const request = ++pageRequest;
		const indexes = first === last ? [first] : [first, last];
		// Cached pages draw without flashing the loading overlay.
		isImageLoading = indexes.some((index) => !decodedPages.has(index));
		failedPages = [];
		const results = await Promise.allSettled(indexes.map((index) => getPage(index)));
		if (request !== pageRequest) return;

		const nextImages: HTMLImageElement[] = [];
		const failures: number[] = [];
		results.forEach((result, i) => {
			if (result.status === 'fulfilled') {
				nextImages.push(result.value);
			} else {
				failures.push(indexes[i]);
				logger.error('CanvasViewer', 'Failed to open page', result.reason);
			}
		});
		const shouldFit =
			fitApplied ||
			images.length === 0 ||
			renderedLayout !== layout ||
			renderedAlignment !== alignment;
		images = nextImages;
		renderedLayout = layout;
		renderedAlignment = alignment;
		contentWidth = images.reduce((sum, image) => sum + image.naturalWidth, 0);
		contentHeight = images.reduce((height, image) => Math.max(height, image.naturalHeight), 0);
		gutter = images.length > 1 ? SPREAD_GUTTER : 0;
		prepareRenderSource();
		if (shouldFit && images.length > 0) applyViewMode();
		else drawCurrentImage();
		failedPages = failures;
		isImageLoading = false;
		void preloadAround(first, last, layout, alignment);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (shouldIgnoreReaderShortcut(event)) return;
		const rtl = $viewSettings.readingDirection === 'rtl';
		switch (event.key) {
			case 'ArrowLeft':
				event.preventDefault();
				if (rtl) goToNextPage();
				else goToPreviousPage();
				onHideUi();
				break;
			case 'PageUp':
				event.preventDefault();
				goToPreviousPage();
				onHideUi();
				break;
			case 'ArrowRight':
				event.preventDefault();
				if (rtl) goToPreviousPage();
				else goToNextPage();
				onHideUi();
				break;
			case 'PageDown':
			case ' ':
				event.preventDefault();
				goToNextPage();
				onHideUi();
				break;
			case 'Home':
				event.preventDefault();
				goToPage(0);
				break;
			case 'End':
				event.preventDefault();
				goToPage(comic.totalPages - 1);
				break;
			case '=':
			case '+':
				updateZoom(zoomLevel * 1.2, canvas.clientWidth / 2, canvas.clientHeight / 2);
				break;
			case '-':
				updateZoom(zoomLevel * 0.8, canvas.clientWidth / 2, canvas.clientHeight / 2);
				break;
			case '0':
				resetZoom();
				break;
		}
	}

	function handlePointerDown(event: PointerEvent) {
		if (!canvas) return;
		canvas.setPointerCapture(event.pointerId);
		activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

		if (activePointers.size === 2) {
			startPinch();
			ignoreNextTap = true;
			return;
		}

		if (event.button !== undefined && event.button !== 0) {
			return;
		}

		isDragging = true;
		lastPointerX = event.clientX;
		lastPointerY = event.clientY;
		pressStartX = event.clientX;
		pressStartY = event.clientY;
		ignoreNextTap = false;
	}

	function handlePointerMove(event: PointerEvent) {
		if (!canvas) return;
		if (!activePointers.has(event.pointerId)) return;

		activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

		if (isPinching && activePointers.size >= 2) {
			updatePinchZoom();
			return;
		}

		if (!isDragging) return;

		const deltaX = event.clientX - lastPointerX;
		const deltaY = event.clientY - lastPointerY;

		if (Math.hypot(event.clientX - pressStartX, event.clientY - pressStartY) > TAP_MOVE_THRESHOLD) {
			ignoreNextTap = true;
		}

		panX += deltaX;
		panY += deltaY;
		lastPointerX = event.clientX;
		lastPointerY = event.clientY;

		clampPan();
		drawCurrentImage();
	}

	function handlePointerUp(event: PointerEvent) {
		if (!canvas) return;
		if (canvas.hasPointerCapture(event.pointerId)) {
			canvas.releasePointerCapture(event.pointerId);
		}

		activePointers.delete(event.pointerId);

		if (activePointers.size < 2) {
			isPinching = false;
			pinchStartDistance = 0;
		}

		if (activePointers.size === 0) {
			isDragging = false;
		}
	}

	function handleWheel(event: WheelEvent) {
		event.preventDefault();

		if (event.ctrlKey || event.metaKey) {
			const factor = event.deltaY > 0 ? 0.9 : 1.1;
			updateZoom(zoomLevel * factor, event.clientX, event.clientY);
		} else {
			panX -= event.deltaX;
			panY -= event.deltaY;
			clampPan();
			drawCurrentImage();
		}
	}

	function handleTap(event: MouseEvent) {
		if (ignoreNextTap) {
			ignoreNextTap = false;
			return;
		}

		const target = event.currentTarget as HTMLElement | null;
		if (!target) return;

		const rect = target.getBoundingClientRect();
		const relativeX = event.clientX - rect.left;
		const leftZone = rect.width / 3;
		const rightZone = rect.width * (2 / 3);

		const rtl = $viewSettings.readingDirection === 'rtl';

		if (relativeX < leftZone) {
			if (rtl) goToNextPage();
			else goToPreviousPage();
			onHideUi();
			return;
		}

		if (relativeX > rightZone) {
			if (rtl) goToPreviousPage();
			else goToNextPage();
			onHideUi();
			return;
		}

		onToggleUi();
	}

	function handleContentKey(event: KeyboardEvent) {
		if (shouldIgnoreReaderShortcut(event)) return;
		if (event.key !== 'Enter' && event.key !== ' ') return;
		event.preventDefault();
		if (!event.repeat) onToggleUi();
	}

	function goToPreviousPage() {
		turnPage(-1);
	}

	function goToNextPage() {
		turnPage(1);
	}

	function turnPage(direction: -1 | 1) {
		const next = getPageTurn(
			$currentPageIndex,
			comic.totalPages,
			pageLayout,
			direction,
			spreadAlignment
		);
		if (next !== null) goToPage(next);
	}

	function goToPage(index: number) {
		if (index >= 0 && index < comic.totalPages) {
			currentPageIndex.set(index);
		}
	}

	export function triggerFitApply() {
		applyViewMode();
	}

	function syncZoomToStore() {
		viewSettings.update((s) => ({ ...s, zoomLevel }));
	}

	function resetZoom() {
		fitApplied = false;
		zoomLevel = 1;
		panX = 0;
		panY = 0;
		clampPan();
		drawCurrentImage();
		syncZoomToStore();
	}

	function clampZoom(value: number) {
		return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
	}

	function applyViewMode() {
		if (!images.length || !canvas) return;
		const rect = canvas.getBoundingClientRect();
		const widthScale = (rect.width - gutter) / contentWidth;
		const heightScale = rect.height / contentHeight;

		switch ($viewSettings.fitMode) {
			case 'fit-width':
				zoomLevel = widthScale;
				break;
			case 'fit-height':
				zoomLevel = heightScale;
				break;
			default:
				zoomLevel = 1;
		}

		zoomLevel = clampZoom(zoomLevel);
		fitApplied = true;
		panX = 0;
		panY = 0;
		clampPan();
		drawCurrentImage();
		syncZoomToStore();
	}

	function updateZoom(targetZoom: number, focusClientX: number, focusClientY: number) {
		if (!images.length || !canvas) return;

		const rect = canvas.getBoundingClientRect();
		const prevZoom = zoomLevel;
		const newZoom = clampZoom(targetZoom);

		if (newZoom === prevZoom) return;

		const focusX = focusClientX - rect.left;
		const focusY = focusClientY - rect.top;

		const prevDrawWidth = contentWidth * prevZoom + gutter;
		const prevDrawHeight = contentHeight * prevZoom;

		const relX = prevDrawWidth ? (focusX - panX) / prevDrawWidth : 0.5;
		const relY = prevDrawHeight ? (focusY - panY) / prevDrawHeight : 0.5;

		zoomLevel = newZoom;
		fitApplied = false;

		const newDrawWidth = contentWidth * zoomLevel + gutter;
		const newDrawHeight = contentHeight * zoomLevel;

		panX = focusX - relX * newDrawWidth;
		panY = focusY - relY * newDrawHeight;

		clampPan();
		drawCurrentImage();
		syncZoomToStore();
	}

	function startPinch() {
		const points = Array.from(activePointers.values());
		if (points.length < 2) return;

		pinchStartDistance = distanceBetween(points[0], points[1]);
		pinchStartZoom = zoomLevel;
		isPinching = true;
		isDragging = false;
	}

	function updatePinchZoom() {
		const points = Array.from(activePointers.values());
		if (points.length < 2 || !canvas) return;

		const newDistance = distanceBetween(points[0], points[1]);
		if (pinchStartDistance === 0) {
			pinchStartDistance = newDistance;
			return;
		}

		const scale = newDistance / pinchStartDistance;
		const centerX = (points[0].x + points[1].x) / 2;
		const centerY = (points[0].y + points[1].y) / 2;

		updateZoom(pinchStartZoom * scale, centerX, centerY);
	}

	function distanceBetween(a: { x: number; y: number }, b: { x: number; y: number }) {
		return Math.hypot(a.x - b.x, a.y - b.y);
	}

	function clampPan() {
		if (!images.length || !canvas) return;

		const rect = canvas.getBoundingClientRect();
		const drawWidth = contentWidth * zoomLevel + gutter;
		const drawHeight = contentHeight * zoomLevel;

		if (drawWidth <= rect.width) {
			panX = (rect.width - drawWidth) / 2;
		} else {
			const minX = rect.width - drawWidth;
			panX = Math.min(0, Math.max(minX, panX));
		}

		if (drawHeight <= rect.height) {
			panY = (rect.height - drawHeight) / 2;
		} else {
			const minY = rect.height - drawHeight;
			panY = Math.min(0, Math.max(minY, panY));
		}
	}

	function prepareRenderSource() {
		const config = customFilterConfig;
		renderSources = !config
			? images
			: images.map((image) => {
					const source = document.createElement('canvas');
					source.width = image.naturalWidth;
					source.height = image.naturalHeight;
					const context = source.getContext('2d', { willReadFrequently: true });
					if (!context) return image;
					try {
						context.drawImage(image, 0, 0);
						filterEngine.applyFilter(context, config);
						return source;
					} catch (error) {
						logger.warn('CanvasViewer', 'Failed to filter page', error);
						return image;
					}
				});
	}

	function handleResize() {
		if (fitApplied) applyViewMode();
		else drawCurrentImage();
	}

	function drawCurrentImage(rtl = $viewSettings.readingDirection === 'rtl') {
		if (!ctx || !canvas) return;

		const rect = canvas.getBoundingClientRect();
		const dpr = window.devicePixelRatio || 1;
		const displayWidth = rect.width;
		const displayHeight = rect.height;

		clampPan();

		const width = Math.round(displayWidth * dpr);
		const height = Math.round(displayHeight * dpr);

		if (canvas.width !== width || canvas.height !== height) {
			canvas.width = width;
			canvas.height = height;
		}

		ctx.save();
		ctx.scale(dpr, dpr);
		ctx.clearRect(0, 0, displayWidth, displayHeight);
		let x = panX;
		for (let slot = 0; slot < images.length; slot++) {
			const index = rtl ? images.length - 1 - slot : slot;
			const image = images[index];
			const width = image.naturalWidth * zoomLevel;
			const height = image.naturalHeight * zoomLevel;
			const y = panY + (contentHeight * zoomLevel - height) / 2;
			ctx.drawImage(renderSources[index], x, y, width, height);
			x += width + gutter;
		}
		ctx.restore();
	}
</script>

<svelte:window on:resize={handleResize} />

<div class="viewer">
	<div
		class="canvas-layer"
		class:dragging={isDragging}
		role="button"
		tabindex="0"
		aria-pressed={isUiVisible}
		aria-label="Comic page viewer. Tap or click left to go back, right to advance, center to toggle controls."
		on:click={handleTap}
		on:keydown={handleContentKey}
	>
		<canvas bind:this={canvas} class:loading={isImageLoading}></canvas>

		{#if isImageLoading}
			<div class="loading-overlay">
				<div class="loading-spinner"></div>
				<p>{firstPage === lastPage ? 'Loading page…' : 'Loading pages…'}</p>
			</div>
		{/if}

		<div class="help-overlay" class:hidden={!isUiVisible}>
			<strong>Navigation:</strong> tap left/right or use arrow keys •
			<strong>Zoom:</strong> pinch or scroll •
			<strong>Pan:</strong> drag the page
		</div>
	</div>

	{#if failedPages.length}
		<div class="page-error">
			<p role="alert">
				Couldn’t open {failedPages.length === 1 ? 'page' : 'pages'}
				{failedPages.map((index) => index + 1).join(', ')}.
			</p>
			<button
				type="button"
				class="btn btn-primary"
				on:click={() => loadCurrentPages(firstPage, lastPage, pageLayout, spreadAlignment)}
			>
				Retry
			</button>
		</div>
	{/if}
</div>

<style>
	.hidden {
		opacity: 0 !important;
		pointer-events: none !important;
	}

	.viewer {
		/* Rapid taps on the page zones must not select the page/help text or
		   flash the mobile tap highlight. */
		user-select: none;
		-webkit-user-select: none;
		-webkit-touch-callout: none;
		-webkit-tap-highlight-color: transparent;
		position: relative;
		height: 100%;
		width: 100%;
		background: var(--color-bg-main);
		color: var(--color-text-main);
		overflow: hidden;
	}

	.canvas-layer {
		height: 100%;
		width: 100%;
		position: relative;
		touch-action: none;
		cursor: grab;
	}

	.canvas-layer.dragging {
		cursor: grabbing;
	}

	.canvas-layer:focus-visible {
		outline: 2px solid var(--color-primary);
		outline-offset: 3px;
	}

	canvas {
		height: 100%;
		width: 100%;
		display: block;
		cursor: inherit;
	}

	canvas.loading {
		filter: blur(2px);
	}

	.canvas-layer .loading-overlay,
	.page-error {
		position: absolute;
		top: 50%;
		left: 50%;
		transform: translate(-50%, -50%);
		padding: 1.5rem;
		border-radius: var(--radius);
		background: color-mix(in srgb, var(--color-bg-surface) 92%, transparent);
		text-align: center;
		border: 1px solid color-mix(in srgb, var(--color-text-main) 8%, transparent);
		box-shadow: 0 10px 30px color-mix(in srgb, var(--color-bg-main) 40%, transparent);
	}

	.page-error button {
		margin-top: 0.75rem;
	}

	.loading-spinner {
		width: 36px;
		height: 36px;
		border: 4px solid color-mix(in srgb, var(--color-text-main) 15%, transparent);
		border-top-color: var(--color-primary);
		border-radius: 50%;
		animation: spin 1s linear infinite;
		margin: 0 auto 0.75rem;
	}

	.help-overlay {
		position: absolute;
		left: 50%;
		bottom: 2rem;
		transform: translateX(-50%);
		background: color-mix(in srgb, var(--color-bg-surface) 85%, transparent);
		color: var(--color-text-secondary);
		padding: 1.1rem 2rem;
		border-radius: 999px;
		font-size: 1.3rem;
		line-height: 1.5;
		text-align: center;
		max-width: calc(100% - 2rem);
		width: max-content;
		box-shadow: 0 6px 18px color-mix(in srgb, var(--color-bg-main) 45%, transparent);
		border: 1px solid color-mix(in srgb, var(--color-text-main) 8%, transparent);
		pointer-events: none;
		transition: opacity 0.25s ease;
		opacity: 1;
	}

	.help-overlay.hidden {
		opacity: 0;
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
