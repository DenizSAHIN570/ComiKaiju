<script lang="ts">
	import { onDestroy } from 'svelte';
	import ActionMenu, { type MenuAction } from '#lib/ui/ActionMenu.svelte';
	import CoverArt from '#lib/ui/CoverArt.svelte';
	import type { CoverSource } from '#lib/services/comicProcessor.ts';
	import { titleFromFileName } from '#lib/utils/format.ts';

	let {
		comics,
		autoOpenFirst = true,
		onopen,
		actionsFor
	}: {
		comics: Array<{
			id: string;
			name: string;
			size?: number;
			updatedAt?: number;
			thumbnail?: string;
			thumbnailVersion?: number;
			coverSource?: CoverSource;
			metadata?: {
				title?: string;
				currentPage?: number;
				totalPages?: number;
				lastRead?: Date;
				coverThumbnail?: string;
			};
		}>;
		autoOpenFirst?: boolean;
		onopen?: (id: string) => void;
		/** Menu entries for a comic; an empty list hides the menu. */
		actionsFor?: (comic: { id: string; name: string }) => MenuAction[];
	} = $props();

	// svelte-ignore state_referenced_locally
	let openId = $state<string | null>(autoOpenFirst ? (comics[0]?.id ?? null) : null);

	// Hover intent: opening on the first mouseenter means simply crossing the shelf
	// reflows it under the cursor, so the spine you aimed at slides away. Require a
	// short dwell; deliberate input (click, focus, keyboard) still opens instantly.
	const HOVER_INTENT_MS = 180;
	let hoverTimer: ReturnType<typeof setTimeout> | null = null;

	function cancelPending() {
		if (hoverTimer !== null) {
			clearTimeout(hoverTimer);
			hoverTimer = null;
		}
	}

	function open(id: string) {
		cancelPending();
		openId = id;
	}

	function intendOpen(id: string) {
		if (openId === id) return;
		cancelPending();
		hoverTimer = setTimeout(() => {
			hoverTimer = null;
			openId = id;
		}, HOVER_INTENT_MS);
	}

	onDestroy(cancelPending);

	function extension(name: string): string {
		const i = name.lastIndexOf('.');
		return i === -1 ? '' : name.slice(i + 1).toUpperCase();
	}

	function formatSize(bytes?: number): string {
		if (bytes == null) return '—';
		const mb = bytes / (1024 * 1024);
		if (mb >= 1) return `${mb.toFixed(1)} MB`;
		const kb = bytes / 1024;
		return `${kb.toFixed(1)} KB`;
	}

	function formatDate(ms?: number): string {
		if (ms == null) return '—';
		return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: '2-digit' });
	}

	function progressCaption(current?: number, total?: number, lastRead?: Date): string {
		if (!total) return '';
		if (current != null && current + 1 >= total) return 'finished';
		if (current == null || (current === 0 && !lastRead)) return 'not started';
		const pct = Math.round(((current + 1) / total) * 100);
		return `page ${current + 1} / ${total} · ${pct}%`;
	}

	function progressPercent(current?: number, total?: number, lastRead?: Date): number {
		if (!total) return 0;
		if (current != null && current + 1 >= total) return 100;
		if (current == null || (current === 0 && !lastRead)) return 0;
		return Math.min(100, Math.round(((current + 1) / total) * 100));
	}
</script>

<div class="shelf">
	{#each comics as comic, i (comic.id)}
		{@const isOpen = openId === comic.id}
		{@const title = comic.metadata?.title ?? titleFromFileName(comic.name)}
		{@const thumb = comic.thumbnail ?? comic.metadata?.coverThumbnail}
		{@const total = comic.metadata?.totalPages}
		{@const current = comic.metadata?.currentPage}
		{@const lastRead = comic.metadata?.lastRead}
		{@const actions = actionsFor?.(comic) ?? []}
		{@const kicker = i === 0 && autoOpenFirst ? 'Now reading' : 'Comic'}
		<div
			role="button"
			tabindex="0"
			aria-expanded={isOpen}
			aria-label={title}
			class="spine"
			class:open={isOpen}
			onmouseenter={() => intendOpen(comic.id)}
			onmouseleave={cancelPending}
			onfocusin={() => open(comic.id)}
			onclick={() => open(comic.id)}
			onkeydown={(e) => {
				if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
					e.preventDefault();
					open(comic.id);
				}
			}}
		>
			<span class="num">{String(i + 1).padStart(2, '0')}</span>
			<div class="art">
				<CoverArt
					{title}
					thumbnail={thumb}
					thumbnailVersion={comic.thumbnailVersion}
					coverSource={comic.coverSource}
					index={i + 1}
				/>
			</div>
			<div class="info" inert={!isOpen}>
				<div class="k">{kicker}</div>
				<h4 {title}>{title}</h4>
				<div class="meta">
					<div class="row">
						<span class="lab">Pages</span><span class="val">{total ?? '—'}</span>
					</div>
					<div class="row">
						<span class="lab">Size</span><span class="val">{formatSize(comic.size)}</span>
					</div>
					<div class="row">
						<span class="lab">Format</span><span class="val">{extension(comic.name)}</span>
					</div>
					<div class="row">
						<span class="lab">Added</span><span class="val">{formatDate(comic.updatedAt)}</span>
					</div>
				</div>
				<div class="prog"><i style="width:{progressPercent(current, total, lastRead)}%"></i></div>
				<div class="pcap">{progressCaption(current, total, lastRead)}</div>
				<div class="actions">
					<button
						type="button"
						class="btn btn-primary read"
						onclick={(e) => {
							e.stopPropagation();
							onopen?.(comic.id);
						}}
					>
						Read →
					</button>
					{#if actions.length}
						{#key isOpen}
							<ActionMenu variant="outline" {actions} />
						{/key}
					{/if}
				</div>
			</div>
		</div>
	{/each}
</div>

<style>
	.shelf {
		display: flex;
		container-type: inline-size;
		gap: 5px;
		padding: 30px clamp(12px, 4vw, 30px);
	}

	.spine {
		--expanded-width: min(490px, 90cqw);
		--expanded-art-width: min(240px, calc(var(--expanded-width) * 0.49));

		/* Closed spines are exactly one cover wide and never grow past it, so there
       is no transparent, still-hoverable dead zone beside the art. They shrink
       (cropping the cover) only when the row is too crowded to fit them all.
       Opening is driven solely by the .open class — which carries the JS
       hover-intent delay — never by a bare CSS :hover. */
		flex: 0 1 240px;
		min-width: 0;
		min-height: 360px;
		position: relative;
		overflow: hidden;
		cursor: pointer;
		display: flex;
		align-items: stretch;
		background: transparent;
		border: none;
		padding: 0;
		margin: 0;
		text-align: left;
		font: inherit;
		color: inherit;
		transition: flex-basis 0.42s cubic-bezier(0.2, 0.7, 0.2, 1);
	}

	.spine.open {
		flex: 0 0 var(--expanded-width);
	}

	.spine.open:only-child {
		--expanded-width: min(490px, 100cqw);
	}

	.art {
		flex: none;
		width: 240px;
		position: relative;
		overflow: hidden;
	}

	.open .art {
		width: var(--expanded-art-width);
	}

	.num {
		position: absolute;
		top: 9px;
		left: 0;
		right: 0;
		text-align: center;
		font-family: var(--font-base);
		font-size: var(--font-size-caption);
		color: var(--color-text-muted);
		z-index: 4;
		transition: opacity 0.2s;
	}

	.spine:hover .num,
	.spine.open .num {
		opacity: 0;
	}

	.info {
		/* Size every panel at its expanded width, so the tallest one sets the
		   shelf height even when a different spine is open. */
		flex: none;
		box-sizing: border-box;
		width: calc(var(--expanded-width) - var(--expanded-art-width));
		background: var(--color-bg-surface);
		border-left: 1px solid var(--color-border);
		padding: 16px clamp(10px, 3vw, 20px);
		display: flex;
		flex-direction: column;
	}

	.spine:not(.open) .info {
		visibility: hidden;
	}

	.info .k {
		font-family: var(--font-base);
		font-size: var(--font-size-caption);
		letter-spacing: 0.16em;
		text-transform: uppercase;
		color: var(--color-text-secondary);
	}

	.info h4 {
		display: -webkit-box;
		-webkit-box-orient: vertical;
		-webkit-line-clamp: 3;
		line-clamp: 3;
		overflow: hidden;
		overflow-wrap: anywhere;
		margin: 6px 0 2px;
		font-size: 1.15rem;
		font-weight: 800;
		letter-spacing: -0.02em;
		line-height: 1.05;
	}

	.info .meta {
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--color-border);
		margin-top: 12px;
	}

	.info .row {
		display: flex;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 6px 0;
		border-bottom: 1px solid var(--color-border);
		font-size: var(--font-size-small);
	}

	.info .row .lab {
		color: var(--color-text-secondary);
	}

	.info .row .val {
		font-family: var(--font-base);
		color: var(--color-text-main);
		text-align: right;
		overflow-wrap: anywhere;
	}

	.info .prog {
		margin: 12px 0 6px;
		height: 2px;
		background: var(--color-bg-secondary);
	}

	.info .prog i {
		display: block;
		height: 100%;
		background: var(--color-primary);
	}

	.info .pcap {
		font-family: var(--font-base);
		font-size: var(--font-size-caption);
		color: var(--color-text-secondary);
	}

	.info .actions {
		margin-top: auto;
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		padding-top: 12px;
	}

	.info .read {
		flex: 1;
	}

	@media (max-width: 560px) {
		.shelf {
			overflow-x: auto;
		}

		.spine {
			min-width: 2rem;
		}
	}
</style>
