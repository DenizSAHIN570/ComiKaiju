<script lang="ts">
	import ActionMenu, { type MenuAction } from '#lib/ui/ActionMenu.svelte';
	import CoverArt from '#lib/ui/CoverArt.svelte';
	import type { CoverSource } from '#lib/services/comicProcessor.ts';

	let {
		title,
		thumbnail,
		thumbnailVersion,
		coverSource,
		index,
		meta,
		progress,
		onopen,
		actions
	}: {
		title: string;
		thumbnail?: string;
		thumbnailVersion?: number;
		coverSource?: CoverSource;
		index?: number;
		meta?: string;
		progress?: number;
		onopen?: () => void;
		actions?: MenuAction[];
	} = $props();

	function handleKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			onopen?.();
		}
	}
</script>

<div
	class="card"
	role="button"
	tabindex="0"
	aria-label={title}
	onclick={() => onopen?.()}
	onkeydown={handleKeydown}
>
	<div class="cover">
		<CoverArt {title} {thumbnail} {thumbnailVersion} {coverSource} {index} />
		{#if actions?.length}
			<div class="menu">
				<ActionMenu {actions} />
			</div>
		{/if}
		{#if progress && progress > 0}
			<div class="pbar"><i style="width:{Math.min(100, Math.round(progress * 100))}%"></i></div>
		{/if}
	</div>
	<div class="t">{title}</div>
	{#if meta}
		<div class="m">{meta}</div>
	{/if}
</div>

<style>
	.card {
		cursor: pointer;
		display: block;
		text-align: left;
	}

	.card:focus-visible {
		outline: 2px solid var(--color-primary);
		outline-offset: 2px;
	}

	.cover {
		aspect-ratio: 2 / 3;
		position: relative;
		overflow: hidden;
		border: 1px solid var(--color-border);
		border-radius: 0;
		background: var(--color-bg-surface);
		transition: border-color 0.15s;
	}

	.card:hover .cover,
	.card:focus-visible .cover {
		border-color: var(--color-primary);
	}

	.menu {
		position: absolute;
		top: 8px;
		right: 8px;
		z-index: 5;
		opacity: 0;
		transition: opacity 0.15s;
	}

	/* Stays visible while its menu is open, even after the pointer leaves the card. */
	.card:hover .menu,
	.card:focus-within .menu,
	.menu:has(:global([aria-expanded='true'])) {
		opacity: 1;
	}

	@media (hover: none) {
		.menu {
			opacity: 1;
		}
	}

	.pbar {
		position: absolute;
		left: 0;
		right: 0;
		bottom: 0;
		height: 3px;
		background: color-mix(in srgb, var(--color-text-main) 35%, transparent);
		z-index: 4;
	}

	.pbar i {
		display: block;
		height: 100%;
		background: var(--color-primary);
	}

	.t {
		margin-top: 10px;
		font-family: var(--font-base);
		font-size: var(--font-size-small);
		font-weight: 650;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
		color: var(--color-text-main);
	}

	.m {
		margin-top: 3px;
		font-family: var(--font-base);
		font-size: var(--font-size-caption);
		color: var(--color-text-secondary);
	}
</style>
