<script lang="ts">
	import { onMount } from 'svelte';
	import { currentPageIndex, viewSettings } from '../store/session.js';
	import {
		readerSettings,
		type FitMode,
		type ReadingDirection,
		type ReadingMode
	} from '#lib/reader/readerSettings.ts';
	import { getPageRange, getPageTurn, type PageLayout } from '#lib/reader/pageLayout.ts';
	import type { ComicBook } from '../../types/comic.js';
	import FilterButton from './FilterButton.svelte';
	import FilterEditor from './FilterEditor.svelte';
	import CanvasViewer from './CanvasViewer.svelte';
	import ScrollViewer from './ScrollViewer.svelte';
	import ReaderPages from './ReaderPages.svelte';
	import { premadeFilters, customFilterStore } from '#lib/store/filterStore.ts';
	import type { FilterConfig } from '#lib/store/filterStore.ts';
	import { configValidator } from '#lib/services/configValidator.ts';
	import { comicStorage } from '#lib/storage/comicStorage.ts';
	import { logger } from '#lib/services/logger.ts';

	const MAX_ZOOM = 5;
	const MIN_ZOOM = 0.01;

	export let comic: ComicBook;
	export let nextIssueLabel: string | undefined;
	export let openingNextIssue: boolean;
	export let nextIssueError: string;
	export let onOpenNextIssue: () => void;
	export let onExtractPage: (index: number) => Promise<Blob>;
	export let onLoadThumbnail: (index: number) => Promise<string>;
	export let onExit: (() => Promise<void> | void) | undefined = undefined;

	let isExiting = false;
	let isUiVisible = true;
	let viewOptionsOpen = false;
	let pagesOpen = false;
	let alignmentError = '';
	let toolbar: HTMLElement;
	let viewToggle: HTMLButtonElement;
	let canvasViewerRef: CanvasViewer;
	let scrollViewerRef: ScrollViewer;

	$: pageLayout = $viewSettings.readingMode === 'vertical' ? 'single' : $viewSettings.pageLayout;
	$: alignment = $viewSettings.spreadAlignment;
	$: visible = getPageRange($currentPageIndex, comic.totalPages, pageLayout, alignment);
	$: previousPage = getPageTurn($currentPageIndex, comic.totalPages, pageLayout, -1, alignment);
	$: nextPage = getPageTurn($currentPageIndex, comic.totalPages, pageLayout, 1, alignment);

	// Active numeric filter config for this comic (null = no filter)
	let customFilterConfig: FilterConfig | null = null;
	let isEditorOpen = false;
	let editorInitial: FilterConfig | null = null;
	let previewBlob: Blob | null = null;

	async function handleExit() {
		if (!onExit || isExiting) return;
		isExiting = true;
		try {
			await onExit();
		} finally {
			isExiting = false;
		}
	}

	// isUiVisible is the single owner of the reader chrome: top bar, help
	// bubble and filter button. Viewers never show it on press: the middle tap
	// zone toggles it, and page turns from the page (tap or key) hide it. The
	// bar's own pager and page input leave it open.
	function showUi() {
		isUiVisible = true;
	}

	function hideUi() {
		viewOptionsOpen = false;
		isUiVisible = false;
	}

	function toggleUi() {
		if (isUiVisible) hideUi();
		else showUi();
	}

	// Page input: Enter/blur jumps (clamped to the comic), Escape cancels.
	// Enter only blurs; the resulting change event does the jump, once.
	function handlePageInputKey(event: KeyboardEvent) {
		const input = event.currentTarget as HTMLInputElement;
		if (event.key === 'Enter') {
			event.preventDefault();
			input.blur();
		} else if (event.key === 'Escape') {
			event.preventDefault();
			input.value = String(visible.first + 1);
			input.blur();
		}
	}

	function commitPageInput(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const requested = Number.parseInt(input.value, 10);
		if (Number.isNaN(requested)) {
			input.value = String(visible.first + 1);
			return;
		}
		const page = Math.min(Math.max(requested, 1), comic.totalPages);
		input.value = String(page);
		goToPage(page - 1);
	}

	function handleToolbarFocusOut(event: FocusEvent) {
		if (event.relatedTarget instanceof Node && toolbar.contains(event.relatedTarget)) return;
		viewOptionsOpen = false;
	}

	function handleToolbarKey(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !viewOptionsOpen) return;
		event.preventDefault();
		viewOptionsOpen = false;
		viewToggle.focus();
	}

	async function loadCustomFilter() {
		try {
			const filter = await comicStorage.loadFilterConfig(comic.id);
			if (filter) {
				// Validate before applying
				const validation = configValidator.validate(filter);
				if (validation.valid) {
					customFilterConfig = filter;
					logger.info('ReaderShell', `Loaded filter: ${filter.name}`);
				} else {
					logger.warn('ReaderShell', `Invalid stored filter: ${validation.errors.join(', ')}`);
				}
			}
		} catch (error) {
			logger.error('ReaderShell', 'Failed to load filter', error);
		}
	}

	// Single entry point for selecting a built-in filter, applying a custom one,
	// or clearing (config === null). Persists the choice on the comic record.
	async function applyFilterConfig(config: FilterConfig | null) {
		try {
			if (config) {
				const validation = configValidator.validate(config);
				if (!validation.valid) {
					logger.error('ReaderShell', `Invalid filter config: ${validation.errors.join(', ')}`);
					return;
				}
			}

			await comicStorage.saveFilterConfig(comic.id, config);
			customFilterConfig = config;
			logger.info('ReaderShell', config ? `Applied filter: ${config.name}` : 'Cleared filter');
		} catch (error) {
			logger.error('ReaderShell', 'Failed to apply filter', error);
		}
	}

	async function saveCustom(config: FilterConfig) {
		await customFilterStore.save(config);
		await applyFilterConfig(config);
	}

	async function deleteCustom(id: string) {
		await customFilterStore.remove(id);
		if (customFilterConfig?.id === id) await applyFilterConfig(null);
	}

	// Grab the current page as a preview source, then open the editor.
	async function openEditorWith(config: FilterConfig | null) {
		try {
			previewBlob = await onExtractPage($currentPageIndex);
		} catch {
			previewBlob = null;
		}
		editorInitial = config;
		isEditorOpen = true;
	}

	function handleEditorToggle() {
		if (isEditorOpen) {
			isEditorOpen = false;
		} else {
			const active = customFilterConfig?.id.startsWith('custom-') ? customFilterConfig : null;
			openEditorWith(active);
		}
	}

	function handleApplyFilterEvent(event: Event) {
		const detail = (event as CustomEvent).detail as { filterId?: string } | undefined;
		const id = detail?.filterId;
		if (!id || id === 'none') {
			applyFilterConfig(null);
			return;
		}
		const filter = premadeFilters.find((f) => f.id === id);
		if (filter) applyFilterConfig(structuredClone(filter));
	}

	function goToPage(index: number | null) {
		if (index === null) return;
		if ($viewSettings.readingMode === 'vertical') scrollViewerRef?.goToPage(index);
		else currentPageIndex.set(index);
	}

	function adjustZoom(factor: number) {
		viewSettings.update((s) => ({
			...s,
			zoomLevel: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, s.zoomLevel * factor))
		}));
	}

	function resetZoom() {
		viewSettings.update((s) => ({ ...s, zoomLevel: 1 }));
	}

	function reapplyFit() {
		canvasViewerRef?.triggerFitApply();
	}

	const fitOptions: { value: FitMode; label: string }[] = [
		{ value: 'fit-width', label: 'Fit width' },
		{ value: 'fit-height', label: 'Fit height' },
		{ value: 'original', label: 'Original' }
	];
	const layoutOptions: { value: PageLayout; label: string }[] = [
		{ value: 'single', label: 'Single' },
		{ value: 'double', label: 'Double' }
	];
	const modeOptions: { value: ReadingMode; label: string }[] = [
		{ value: 'horizontal', label: 'Pages' },
		{ value: 'vertical', label: 'Scroll' }
	];
	const directionOptions: { value: ReadingDirection; label: string }[] = [
		{ value: 'ltr', label: 'Left to right' },
		{ value: 'rtl', label: 'Right to left' }
	];

	// Picking the fit that is already active re-applies it (replaces the old
	// separate "apply fit" button) — useful after zooming or panning.
	function selectFit(fitMode: FitMode) {
		if (fitMode === $viewSettings.fitMode) reapplyFit();
		else readerSettings.update({ fitMode });
	}

	async function toggleAlignment() {
		const spreadAlignment = alignment === 'paired' ? 'cover-alone' : 'paired';
		viewSettings.update((s) => ({ ...s, spreadAlignment }));
		alignmentError = '';
		try {
			await comicStorage.saveSetting('readerAlignment:' + comic.contentHash, spreadAlignment);
		} catch (error) {
			logger.warn('Reader', 'Could not save spread alignment', error);
			alignmentError = 'Could not save spread alignment.';
		}
	}

	onMount(() => {
		window.addEventListener('filter-editor-toggle', handleEditorToggle);
		window.addEventListener('apply-filter', handleApplyFilterEvent);
		void customFilterStore.init();
		void loadCustomFilter();
		return () => {
			window.removeEventListener('filter-editor-toggle', handleEditorToggle);
			window.removeEventListener('apply-filter', handleApplyFilterEvent);
		};
	});
</script>

<svelte:window on:keydown={handleToolbarKey} />

<div class="reader-shell">
	<FilterButton
		hidden={!isUiVisible}
		activeConfig={customFilterConfig}
		customFilters={$customFilterStore}
		onSelect={applyFilterConfig}
		onEdit={(c) => openEditorWith(c)}
		onDelete={deleteCustom}
		onOpenEditor={() => openEditorWith(null)}
	/>

	<FilterEditor
		open={isEditorOpen}
		initialConfig={editorInitial}
		{previewBlob}
		onApply={applyFilterConfig}
		onSave={saveCustom}
		onDelete={deleteCustom}
		onClose={() => (isEditorOpen = false)}
	/>

	<header
		class="reader-bar"
		class:hidden={!isUiVisible}
		bind:this={toolbar}
		aria-label="Reader controls"
		on:focusin={showUi}
		on:focusout={handleToolbarFocusOut}
	>
		<div class="bar-start">
			{#if onExit}
				<button type="button" class="bar-text back" on:click={handleExit} disabled={isExiting}>
					<span aria-hidden="true">←</span>
					{isExiting ? 'Saving…' : 'Back'}
				</button>
			{/if}
			<h2 class="title" title={comic.title}>{comic.title}</h2>
		</div>

		<nav class="pager" aria-label="Page navigation">
			<button
				type="button"
				class="pager-step"
				on:click={() => goToPage(previousPage)}
				disabled={previousPage === null}
				aria-label="Previous page"
			>
				<span aria-hidden="true">‹</span>
			</button>
			<p class="pager-count">
				<label class="visually-hidden" for="reader-page-input">Go to page</label>
				<input
					id="reader-page-input"
					class="pager-input"
					type="text"
					inputmode="numeric"
					autocomplete="off"
					enterkeyhint="go"
					value={visible.first + 1}
					style="width: {String(comic.totalPages).length + 0.6}ch"
					on:focus={(e) => e.currentTarget.select()}
					on:keydown={handlePageInputKey}
					on:change={commitPageInput}
				/>
				{#if visible.last !== visible.first}
					<span class="pager-current">–{visible.last + 1}</span>
				{/if}
				<span class="pager-total">
					<span aria-hidden="true">/</span><span class="visually-hidden">of</span>
					{comic.totalPages}
				</span>
			</p>
			<button
				type="button"
				class="pager-step"
				on:click={() => goToPage(nextPage)}
				disabled={nextPage === null}
				aria-label="Next page"
			>
				<span aria-hidden="true">›</span>
			</button>
		</nav>

		<div class="bar-end" class:expanded={viewOptionsOpen}>
			{#if comic.contentHash}
				<button
					type="button"
					class="menu-toggle"
					on:click={() => {
						viewOptionsOpen = false;
						pagesOpen = true;
					}}
					aria-label="Pages and bookmarks"
					aria-haspopup="dialog"
					title="Pages and bookmarks"
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<rect x="3" y="5" width="18" height="14" rx="2" />
						<path d="M9 5v14m6-14v14" />
					</svg>
				</button>
			{/if}
			<button
				type="button"
				class="menu-toggle"
				bind:this={viewToggle}
				on:click={() => (viewOptionsOpen = !viewOptionsOpen)}
				aria-expanded={viewOptionsOpen}
				aria-controls="reader-view-options"
				aria-label="View options"
				title="View options"
			>
				<svg viewBox="0 0 24 24" aria-hidden="true">
					{#if viewOptionsOpen}
						<path d="M6 6l12 12M18 6L6 18" />
					{:else}
						<path d="M4 7h16M4 12h16M4 17h16" />
					{/if}
				</svg>
			</button>

			<div class="view-options" id="reader-view-options">
				<div class="option-group" role="group" aria-labelledby="reader-zoom-label">
					<span class="group-label" id="reader-zoom-label">Zoom</span>
					<button
						type="button"
						class="bar-text step"
						on:click={() => adjustZoom(0.9)}
						aria-label="Zoom out"
					>
						−
					</button>
					<button
						type="button"
						class="bar-text zoom-level"
						on:click={resetZoom}
						aria-label="Zoom {Math.round($viewSettings.zoomLevel * 100)}%, reset to 100%"
						title="Reset zoom"
					>
						{Math.round($viewSettings.zoomLevel * 100)}%
					</button>
					<button
						type="button"
						class="bar-text step"
						on:click={() => adjustZoom(1.1)}
						aria-label="Zoom in"
					>
						+
					</button>
				</div>

				<div class="option-group" role="group" aria-labelledby="reader-fit-label">
					<span class="group-label" id="reader-fit-label">Fit</span>
					{#each fitOptions as option (option.value)}
						<button
							type="button"
							class="bar-text option"
							aria-pressed={$viewSettings.fitMode === option.value}
							on:click={() => selectFit(option.value)}
						>
							{option.label}
						</button>
					{/each}
				</div>

				{#if $viewSettings.readingMode === 'horizontal'}
					<div class="option-group" role="group" aria-labelledby="reader-layout-label">
						<span class="group-label" id="reader-layout-label">Layout</span>
						{#each layoutOptions as option (option.value)}
							<button
								type="button"
								class="bar-text option"
								aria-pressed={$viewSettings.pageLayout === option.value}
								on:click={() => readerSettings.update({ pageLayout: option.value })}
							>
								{option.label}
							</button>
						{/each}
					</div>

					{#if pageLayout === 'double'}
						<div class="option-group">
							<button
								type="button"
								class="bar-text option"
								aria-pressed={alignment === 'cover-alone'}
								on:click={toggleAlignment}
							>
								Cover on its own
							</button>
							{#if alignmentError}<span role="alert">{alignmentError}</span>{/if}
						</div>
					{/if}

					<div class="option-group" role="group" aria-labelledby="reader-direction-label">
						<span class="group-label" id="reader-direction-label">Direction</span>
						{#each directionOptions as option (option.value)}
							<button
								type="button"
								class="bar-text option"
								aria-pressed={$viewSettings.readingDirection === option.value}
								on:click={() => readerSettings.update({ readingDirection: option.value })}
							>
								{option.label}
							</button>
						{/each}
					</div>
				{/if}

				<div class="option-group" role="group" aria-labelledby="reader-mode-label">
					<span class="group-label" id="reader-mode-label">Reading</span>
					{#each modeOptions as option (option.value)}
						<button
							type="button"
							class="bar-text option"
							aria-pressed={$viewSettings.readingMode === option.value}
							on:click={() => readerSettings.update({ readingMode: option.value })}
						>
							{option.label}
						</button>
					{/each}
				</div>

				<p class="view-tip">Tap the middle of the page to show or hide this bar.</p>
			</div>
		</div>
	</header>

	{#if $viewSettings.readingMode === 'vertical'}
		<ScrollViewer
			bind:this={scrollViewerRef}
			{comic}
			{onExtractPage}
			onToggleUi={toggleUi}
			onHideUi={hideUi}
			{customFilterConfig}
		/>
	{:else}
		<CanvasViewer
			bind:this={canvasViewerRef}
			{comic}
			{onExtractPage}
			{isUiVisible}
			onToggleUi={toggleUi}
			onHideUi={hideUi}
			{customFilterConfig}
		/>
	{/if}

	{#if nextIssueLabel && visible.last === comic.totalPages - 1}
		<aside class="next-issue" aria-label="Next issue">
			<button
				type="button"
				class="btn btn-primary"
				on:click={onOpenNextIssue}
				aria-disabled={openingNextIssue}
			>
				{openingNextIssue ? 'Opening…' : `Next issue · ${nextIssueLabel}`}
			</button>
			{#if nextIssueError}<span role="alert">{nextIssueError}</span>{/if}
		</aside>
	{/if}

	{#if pagesOpen && comic.contentHash}
		<ReaderPages
			archiveHash={comic.contentHash}
			comicTitle={comic.title}
			totalPages={comic.totalPages}
			currentPage={$currentPageIndex}
			{visible}
			{onLoadThumbnail}
			onJump={goToPage}
			onClose={() => (pagesOpen = false)}
		/>
	{/if}
</div>

<style>
	.reader-shell {
		position: relative;
		height: 100vh;
		height: 100dvh;
		width: 100%;
		background: var(--color-bg-main);
		color: var(--color-text-main);
		overflow: hidden;
	}

	.next-issue {
		position: absolute;
		z-index: 6;
		right: max(1.5rem, env(safe-area-inset-right));
		bottom: calc(5.75rem + env(safe-area-inset-bottom));
		display: grid;
		justify-items: end;
		gap: 0.4rem;
		max-width: min(30rem, calc(100% - 3rem));
	}

	.next-issue button {
		min-height: 3.5rem;
		padding: 0.75rem 1.4rem;
		font-size: 1.05rem;
		text-align: center;
		box-shadow: 0 0.25rem 1rem rgb(0 0 0 / 28%);
	}

	.next-issue span {
		padding: 0.4rem 0.65rem;
		border-radius: var(--radius);
		background: var(--color-bg-surface);
	}

	/* The reader bar shares the masthead's tracked text and active underline. */
	.reader-bar {
		/* One knob for the whole bar and its View panel. */
		--bar-scale: 1.25;
		position: absolute;
		inset: 0 0 auto;
		z-index: 10;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		gap: calc(var(--bar-scale) * 1.5rem);
		padding: max(calc(var(--bar-scale) * 0.5rem), env(safe-area-inset-top))
			max(calc(var(--bar-scale) * 1.875rem), env(safe-area-inset-right))
			calc(var(--bar-scale) * 0.5rem)
			max(calc(var(--bar-scale) * 1.875rem), env(safe-area-inset-left));
		background: var(--color-bg-main);
		border-bottom: 1px solid var(--color-border);
		font-family: var(--font-base);
		user-select: none;
		-webkit-user-select: none;
		transition: opacity 0.2s ease;
	}

	.reader-bar.hidden:not(:focus-within) {
		opacity: 0;
		pointer-events: none;
	}

	.reader-bar.hidden:not(:focus-within) * {
		pointer-events: none;
	}

	.reader-bar:focus-within {
		transition: none;
	}

	/* One control style for every button in the bar. */
	.bar-text {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: calc(var(--bar-scale) * 0.4rem);
		min-height: calc(var(--bar-scale) * 40px);
		padding: 0 calc(var(--bar-scale) * 0.15rem);
		background: transparent;
		border: none;
		border-radius: var(--radius);
		color: var(--color-text-main);
		font: inherit;
		font-size: calc(var(--bar-scale) * var(--font-size-small));
		font-weight: 650;
		letter-spacing: 0.065em;
		text-transform: uppercase;
		white-space: nowrap;
		cursor: pointer;
		position: relative;
	}

	.bar-text:hover:not(:disabled) {
		color: var(--color-primary-hover);
	}

	.bar-text:disabled {
		opacity: 0.35;
		cursor: not-allowed;
	}

	/* Active option: masthead's active-link underline. */
	.bar-text[aria-pressed='true']::after {
		content: '';
		position: absolute;
		inset: auto calc(var(--bar-scale) * 0.15rem) calc(var(--bar-scale) * 4px);
		height: 2px;
		background: var(--color-primary);
	}

	.bar-start {
		display: flex;
		align-items: center;
		gap: calc(var(--bar-scale) * 1.25rem);
		min-width: 0;
	}

	.back {
		flex: none;
	}

	.title {
		margin: 0;
		min-width: 0;
		font-size: calc(var(--bar-scale) * 1rem);
		font-weight: 500;
		color: var(--color-primary);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	/* The pager is the bar's one emphatic element, centred like the logo. */
	.pager {
		display: flex;
		align-items: center;
		gap: calc(var(--bar-scale) * 0.25rem);
	}

	.pager-step {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: calc(var(--bar-scale) * 40px);
		height: calc(var(--bar-scale) * 40px);
		background: transparent;
		border: none;
		border-radius: var(--radius);
		color: var(--color-primary);
		font-size: calc(var(--bar-scale) * 1.75rem);
		line-height: 1;
		cursor: pointer;
	}

	.pager-step:hover:not(:disabled) {
		color: var(--color-primary-hover);
	}

	.pager-step:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}

	.pager-count {
		display: flex;
		align-items: baseline;
		gap: calc(var(--bar-scale) * 0.35rem);
		margin: 0;
		min-width: calc(var(--bar-scale) * 6.5rem);
		justify-content: center;
		font-variant-numeric: tabular-nums;
	}

	.pager-current,
	.pager-input {
		font-size: calc(var(--bar-scale) * 1.25rem);
		font-weight: 600;
		color: var(--color-primary);
	}

	/* Editable page number: a dotted underline says "you can type here". */
	.pager-input {
		padding: 0;
		background: transparent;
		border: none;
		border-bottom: 1px dashed color-mix(in srgb, var(--color-primary) 50%, transparent);
		font-family: inherit;
		font-variant-numeric: tabular-nums;
		text-align: center;
		user-select: text;
		-webkit-user-select: text;
	}

	.pager-input:hover,
	.pager-input:focus {
		border-bottom: 1px solid var(--color-primary);
	}

	.pager-total {
		font-size: calc(var(--bar-scale) * 0.9375rem);
		color: var(--color-text-secondary);
	}

	/* Burger toggle for the View panel; becomes an X while the panel is open. */
	.menu-toggle {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: calc(var(--bar-scale) * 40px);
		flex: none;
		height: calc(var(--bar-scale) * 40px);
		padding: 0;
		background: transparent;
		border: none;
		border-radius: var(--radius);
		color: var(--color-primary);
		cursor: pointer;
		transition: background 0.15s ease;
	}

	.menu-toggle:hover,
	.menu-toggle[aria-expanded='true'] {
		background: color-mix(in srgb, var(--color-primary) 14%, transparent);
	}

	.menu-toggle svg {
		width: calc(var(--bar-scale) * 24px);
		height: calc(var(--bar-scale) * 24px);
		fill: none;
		stroke: currentColor;
		stroke-width: 2;
		stroke-linecap: round;
	}

	.bar-end {
		position: relative;
		display: flex;
		justify-content: flex-end;
		min-width: 0;
	}

	/* View options live in one panel under the bar at every width, so the
	   bar itself stays a three-part masthead: title · pager · View. */
	.view-options {
		display: none;
		position: absolute;
		top: calc(100% + calc(var(--bar-scale) * 0.5rem) + 1px);
		right: 0;
		width: min(calc(var(--bar-scale) * 25rem), calc(100vw - calc(var(--bar-scale) * 2rem)));
		max-height: calc(100dvh - 5rem);
		overflow-y: auto;
		flex-direction: column;
		padding: calc(var(--bar-scale) * 0.5rem) calc(var(--bar-scale) * 1rem)
			calc(var(--bar-scale) * 0.75rem);
		background: var(--color-bg-main);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
	}

	.bar-end.expanded .view-options {
		display: flex;
	}

	.option-group {
		display: flex;
		align-items: center;
		gap: calc(var(--bar-scale) * 0.75rem);
		flex-wrap: wrap;
		padding: calc(var(--bar-scale) * 0.25rem) 0;
	}

	.option-group + .option-group {
		border-top: 1px solid var(--color-border);
	}

	.group-label {
		flex: 0 0 calc(var(--bar-scale) * 4.5rem);
		font-size: calc(var(--bar-scale) * var(--font-size-small));
		color: var(--color-text-secondary);
	}

	.step {
		min-width: calc(var(--bar-scale) * 1.5rem);
		font-size: calc(var(--bar-scale) * 1.1rem);
		letter-spacing: 0;
	}

	.zoom-level {
		min-width: calc(var(--bar-scale) * 3.75rem);
		font-variant-numeric: tabular-nums;
		letter-spacing: 0.04em;
	}

	.view-tip {
		margin: calc(var(--bar-scale) * 0.5rem) 0 0;
		font-size: calc(var(--bar-scale) * var(--font-size-small));
		color: var(--color-text-secondary);
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}

	@media (max-width: 1050px) {
		.reader-bar {
			gap: calc(var(--bar-scale) * 0.75rem);
			padding-inline: max(calc(var(--bar-scale) * 1rem), env(safe-area-inset-left))
				max(calc(var(--bar-scale) * 1rem), env(safe-area-inset-right));
		}
	}

	/* Phones: the desktop scale does not fit Back + pager + View; 1.1x keeps 44px targets. */
	@media (max-width: 560px) {
		.reader-bar {
			--bar-scale: 1.1;
			grid-template-columns: minmax(0, 1fr) auto auto;
			gap: 0.25rem;
			padding-inline: max(0.375rem, env(safe-area-inset-left))
				max(0.375rem, env(safe-area-inset-right));
		}

		.title {
			display: none;
		}

		.pager-count {
			min-width: 0;
		}
	}

	@media (max-width: 360px) {
		.reader-bar {
			grid-template-columns: minmax(0, 1fr) auto;
		}

		.bar-end {
			grid-area: 1 / 2;
		}

		.pager {
			grid-column: 1 / -1;
			justify-self: center;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.reader-bar {
			transition: none;
		}
	}
</style>
