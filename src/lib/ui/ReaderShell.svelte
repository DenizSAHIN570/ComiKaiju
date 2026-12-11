<script lang="ts">
  import { onMount } from 'svelte';
  import { currentPageIndex, viewSettings } from '../store/session.js';
  import { readerSettings, type FitMode } from '#lib/reader/readerSettings.ts';
  import { getPageRange, getPageTurn, type PageLayout } from '#lib/reader/pageLayout.ts';
  import type { ComicBook } from '../../types/comic.js';
  import FilterButton from './FilterButton.svelte';
  import FilterEditor from './FilterEditor.svelte';
  import CanvasViewer from './CanvasViewer.svelte';
  import ScrollViewer from './ScrollViewer.svelte';
  import { premadeFilters, customFilterStore } from '#lib/store/filterStore.ts';
  import type { FilterConfig } from '#lib/store/filterStore.ts';
  import { configValidator } from '#lib/services/configValidator.ts';
  import { comicStorage } from '#lib/storage/comicStorage.ts';
  import { logger } from '#lib/services/logger.ts';

  const UI_HIDE_DELAY = 2200;
  const NARROW_READER = '(max-width: 1050px)';
  const MAX_ZOOM = 5;
  const MIN_ZOOM = 0.01;

  export let comic: ComicBook;
  export let onExtractPage: (index: number) => Promise<Blob>;
  export let onExit: (() => Promise<void> | void) | undefined = undefined;

  let isExiting = false;
  let isUiVisible = true;
  let narrowReader = false;
  let viewOptionsOpen = false;
  let toolbar: HTMLElement;
  let viewToggle: HTMLButtonElement;
  let hideUiTimer: ReturnType<typeof setTimeout> | null = null;
  let canvasViewerRef: CanvasViewer;
  let scrollViewerRef: ScrollViewer;

  $: pageLayout = $viewSettings.readingMode === 'vertical' ? 'single' : $viewSettings.pageLayout;
  $: visible = getPageRange($currentPageIndex, comic.totalPages, pageLayout);
  $: previousPage = getPageTurn($currentPageIndex, comic.totalPages, pageLayout, -1);
  $: nextPage = getPageTurn($currentPageIndex, comic.totalPages, pageLayout, 1);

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

  // Scroll mode keeps UI always visible
  $: if ($viewSettings.readingMode === 'vertical') {
    isUiVisible = true;
    clearHideTimer();
  }

  function clearHideTimer() {
    if (hideUiTimer) {
      clearTimeout(hideUiTimer);
      hideUiTimer = null;
    }
  }

  function toolbarHasFocus() {
    return toolbar?.contains(document.activeElement);
  }

  function showUi(autoHide: boolean) {
    isUiVisible = true;
    clearHideTimer();
    if (autoHide && !narrowReader && !toolbarHasFocus() && $viewSettings.readingMode === 'horizontal') {
      hideUiTimer = setTimeout(() => hideUi(), UI_HIDE_DELAY);
    }
  }

  function hideUi(force = false) {
    if ($viewSettings.readingMode === 'vertical') return;
    if (!force && (narrowReader || toolbarHasFocus() || viewOptionsOpen)) return;
    clearHideTimer();
    viewOptionsOpen = false;
    isUiVisible = false;
  }

  function handleToolbarFocusOut(event: FocusEvent) {
    if (event.relatedTarget instanceof Node && toolbar.contains(event.relatedTarget)) return;
    viewOptionsOpen = false;
    showUi(true);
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
      const active = customFilterConfig?.id.startsWith('custom-')
        ? customFilterConfig
        : null;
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

  // Route reader controls through readerSettings so changes persist and stay
  // in sync with the Settings page (readerSettings applies to viewSettings).
  function switchMode() {
    readerSettings.update({
      readingMode: $viewSettings.readingMode === 'vertical' ? 'horizontal' : 'vertical'
    });
  }

  onMount(() => {
    const narrow = window.matchMedia(NARROW_READER);
    function updateViewport() {
      narrowReader = narrow.matches;
      viewOptionsOpen = false;
      showUi(true);
    }
    updateViewport();
    narrow.addEventListener('change', updateViewport);
    window.addEventListener('filter-editor-toggle', handleEditorToggle);
    window.addEventListener('apply-filter', handleApplyFilterEvent);
    void customFilterStore.init();
    void loadCustomFilter();
    return () => {
      narrow.removeEventListener('change', updateViewport);
      window.removeEventListener('filter-editor-toggle', handleEditorToggle);
      window.removeEventListener('apply-filter', handleApplyFilterEvent);
      clearHideTimer();
    };
  });
</script>

<svelte:window on:keydown={handleToolbarKey} />

<div class="reader-shell" class:scroll-mode={$viewSettings.readingMode === 'vertical'}>
	<FilterButton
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

	<div
		class="overlay-top"
		class:hidden={!isUiVisible}
		bind:this={toolbar}
		role="group"
		aria-label="Reader controls"
		on:focusin={() => showUi(false)}
		on:focusout={handleToolbarFocusOut}
	>
		<div class="reader-heading">
			{#if onExit}
				<button type="button" class="back-button" on:click={handleExit} disabled={isExiting} aria-label="Go back">
					<span class="arrow" aria-hidden="true">←</span>
					<span>{isExiting ? 'Saving…' : 'Back'}</span>
				</button>
			{/if}
			<div class="title-block">
				<h2>{comic.title}</h2>
				<div class="page-info">
					{#if visible.first === visible.last}
						Page {visible.first + 1} of {comic.totalPages}
					{:else}
						Pages {visible.first + 1}–{visible.last + 1} of {comic.totalPages}
					{/if}
				</div>
			</div>
		</div>

		<div class="controls">
			<button
				type="button"
				class="page-button"
				on:click={() => goToPage(previousPage)}
				disabled={previousPage === null}
				aria-label="Previous page"
			>← Prev</button>

			<div class="view-controls" class:expanded={viewOptionsOpen}>
				<button
					type="button"
					class="view-toggle"
					bind:this={viewToggle}
					on:click={() => (viewOptionsOpen = !viewOptionsOpen)}
					aria-expanded={viewOptionsOpen}
					aria-controls="reader-view-options"
				>View <span aria-hidden="true">{viewOptionsOpen ? '▴' : '▾'}</span></button>
				<div class="view-options" id="reader-view-options">
					<div class="zoom-controls" role="group" aria-label="Zoom">
						<button type="button" on:click={() => adjustZoom(0.9)} aria-label="Zoom out">−</button>
						<span class="zoom-level">{Math.round($viewSettings.zoomLevel * 100)}%</span>
						<button type="button" on:click={() => adjustZoom(1.1)} aria-label="Zoom in">+</button>
						<button type="button" on:click={resetZoom} aria-label="Reset zoom">⌂</button>
						{#if $viewSettings.readingMode !== 'vertical'}
							<button type="button" on:click={reapplyFit} aria-label="Apply fit mode">⟳</button>
						{/if}
					</div>
					<div class="fit-controls">
						{#if $viewSettings.readingMode === 'horizontal'}
							<select
								class="page-layout"
								value={$viewSettings.pageLayout}
								on:change={(e) => readerSettings.update({ pageLayout: e.currentTarget.value as PageLayout })}
								aria-label="Page layout"
							>
								<option value="single">Single page</option>
								<option value="double">Double page</option>
							</select>
						{/if}
						<select
							value={$viewSettings.fitMode}
							on:change={(e) => readerSettings.update({ fitMode: e.currentTarget.value as FitMode })}
							aria-label="Page fit"
						>
							<option value="fit-width">Fit Width</option>
							<option value="fit-height">Fit Height</option>
							<option value="original">Original Size</option>
						</select>
						<button type="button" on:click={switchMode} aria-label="Switch reading mode" class="mode-toggle">
							{$viewSettings.readingMode === 'vertical' ? 'Page mode' : 'Scroll mode'}
						</button>
					</div>
				</div>
				{#if $viewSettings.readingMode === 'horizontal'}
					<p class="view-tip">Tap the center of the page to hide or show the toolbar.</p>
				{/if}
			</div>

			<button
				type="button"
				class="page-button"
				on:click={() => goToPage(nextPage)}
				disabled={nextPage === null}
				aria-label="Next page"
			>Next →</button>
		</div>
	</div>

	{#if $viewSettings.readingMode === 'vertical'}
		<ScrollViewer bind:this={scrollViewerRef} {comic} {onExtractPage} onShowUi={showUi} {customFilterConfig} />
	{:else}
		<CanvasViewer
		  bind:this={canvasViewerRef}
		  {comic}
		  {onExtractPage}
		  isUiVisible={isUiVisible}
		  onShowUi={showUi}
		  onHideUi={hideUi}
		  customFilterConfig={customFilterConfig}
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

	.scroll-mode {
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
	}

	.scroll-mode .overlay-top {
		position: relative;
		inset: auto;
	}

	.overlay-top {
		position: absolute;
		inset: 0 0 auto;
		z-index: 10;
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: center;
		padding: max(0.75rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right))
			1rem max(1rem, env(safe-area-inset-left));
		background: linear-gradient(180deg, color-mix(in srgb, var(--color-bg-main) 85%, transparent) 0%, transparent 100%);
		gap: 1rem;
		pointer-events: none;
		transition: opacity 0.25s ease;
		opacity: 1;
	}

	.overlay-top :is(button, select),
	.overlay-top .view-options {
		pointer-events: auto;
	}

	.overlay-top.hidden:not(:focus-within) {
		opacity: 0;
		pointer-events: none;
		transition: opacity 0.25s ease;
	}

	.overlay-top.hidden:not(:focus-within) * {
		pointer-events: none;
	}

	.overlay-top:focus-within {
		transition: none;
	}

	.back-button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		min-height: 44px;
		padding: 0.5rem 0.75rem;
		background: linear-gradient(135deg, var(--color-primary) 0%, var(--color-primary-hover) 100%);
		color: #fff;
		border: none;
		border-radius: 999px;
		font-weight: 600;
		letter-spacing: 0.02em;
		cursor: pointer;
		box-shadow: 0 6px 18px color-mix(in srgb, var(--color-primary) 35%, transparent);
		transition:
			transform 0.2s ease,
			box-shadow 0.2s ease,
			opacity 0.2s ease;
	}

	.back-button .arrow {
		font-size: 1.1rem;
		line-height: 1;
	}

	.back-button:not(:disabled):hover {
		transform: translateY(-1px);
		box-shadow: 0 10px 24px color-mix(in srgb, var(--color-primary) 45%, transparent);
	}

	.back-button:disabled {
		opacity: 0.7;
		cursor: progress;
		box-shadow: none;
	}

	.reader-heading {
		display: flex;
		align-items: center;
		gap: 0.75rem;
		min-width: 0;
	}

	.title-block {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		min-width: 0;
	}

	.title-block h2 {
		margin: 0;
		font-size: 1.1rem;
		font-weight: 600;
		color: var(--color-primary-hover);
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.page-info {
		font-size: 0.8rem;
		color: var(--color-text-secondary);
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.controls,
	.view-options,
	.fit-controls {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.controls :is(button, select) {
		min-height: 44px;
		padding: 0.4rem 0.7rem;
		background: var(--color-bg-surface);
		color: var(--color-text-main);
		border: 1px solid var(--color-border);
		border-radius: 6px;
		cursor: pointer;
		font: inherit;
		font-size: 0.875rem;
		white-space: nowrap;
	}

	.controls button:hover:not(:disabled),
	.controls button[aria-expanded='true'] {
		background: var(--color-bg-secondary);
	}

	.controls button:disabled {
		color: var(--color-text-muted);
		cursor: not-allowed;
	}

	.controls .page-button {
		font-weight: 600;
	}

	.controls .view-toggle,
	.view-tip {
		display: none;
	}

	.zoom-controls {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}

	.zoom-controls button {
		min-width: 44px;
	}

	.zoom-level {
		color: var(--color-primary-hover);
		font-size: 0.85rem;
		font-weight: 600;
		min-width: 3rem;
		text-align: center;
	}

	@media (max-width: 1050px) {
		.overlay-top {
			grid-template-columns: minmax(0, 1fr);
			gap: 0.5rem;
			padding: max(0.5rem, env(safe-area-inset-top)) max(0.625rem, env(safe-area-inset-right))
				0.625rem max(0.625rem, env(safe-area-inset-left));
			background: var(--color-bg-main);
			border-bottom: 1px solid var(--color-border);
			pointer-events: auto;
		}

		.controls {
			display: grid;
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}

		.controls .view-toggle {
			display: block;
			width: 100%;
		}

		.view-options {
			display: none;
			position: absolute;
			inset-block-start: calc(100% + 0.25rem);
			inset-inline: max(0.625rem, env(safe-area-inset-left)) max(0.625rem, env(safe-area-inset-right));
			max-width: 26rem;
			margin-inline: auto;
			padding: 0.625rem;
			background: var(--color-bg-main);
			border: 1px solid var(--color-border);
			border-radius: 8px;
			box-shadow: 0 8px 24px color-mix(in srgb, var(--color-text-main) 20%, transparent);
		}

		.view-controls.expanded .view-options {
			display: grid;
		}

		.zoom-controls {
			justify-content: center;
			flex-wrap: wrap;
		}

		.fit-controls {
			display: grid;
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}

		.page-layout {
			grid-column: 1 / -1;
		}

		.view-tip {
			display: block;
			margin: 0.2rem 0 0;
			color: var(--color-text-secondary);
			font-size: 0.75rem;
			text-align: center;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.overlay-top,
		.overlay-top.hidden:not(:focus-within) {
			transition: none;
		}
	}
</style>
