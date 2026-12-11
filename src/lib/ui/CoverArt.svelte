<script lang="ts">
	import {
		COVER_THUMBNAIL_VERSION,
		refreshCover,
		type CoverSource
	} from '#lib/services/comicProcessor.ts';
	import { logger } from '#lib/services/logger.ts';

	let {
		title,
		thumbnail,
		thumbnailVersion,
		coverSource,
		index
	}: {
		title: string;
		thumbnail?: string;
		thumbnailVersion?: number;
		coverSource?: CoverSource;
		index?: number;
	} = $props();

	let artwork = $state<HTMLDivElement>();
	let refreshed = $state.raw<{ source: CoverSource; thumbnail: string }>();
	const image = $derived(
		refreshed?.source === coverSource ? (refreshed?.thumbnail ?? thumbnail) : thumbnail
	);

	$effect(() => {
		const source = coverSource;
		if (!artwork || !source || (thumbnail && thumbnailVersion === COVER_THUMBNAIL_VERSION)) return;
		if (refreshed?.source === source) return;

		const controller = new AbortController();
		const observer = new IntersectionObserver(
			(entries) => {
				if (!entries.some((entry) => entry.isIntersecting)) return;
				observer.disconnect();
				void refreshCover(source, controller.signal).then(
					(result) => {
						if (result && !controller.signal.aborted) {
							refreshed = { source, thumbnail: result };
						}
					},
					(error) => {
						if (!controller.signal.aborted)
							logger.warn('CoverArt', 'Could not refresh cover', error);
					}
				);
			},
			{ rootMargin: '120px' }
		);
		observer.observe(artwork);
		return () => {
			observer.disconnect();
			controller.abort();
		};
	});

	// Deterministic hue from title (placeholder art only — content, not chrome)
	const hue = $derived([...title].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7));
	const idx = $derived(index != null ? '#' + String(index).padStart(3, '0') : '');

	const bg = $derived(`hsl(${hue} 45% 18%)`);
	const band = $derived(`hsl(${hue} 60% 42%)`);
	const text = $derived(`hsl(${hue} 30% 92%)`);
	const coverStyle = $derived(`--bg:${bg};--band:${band};--text:${text}`);
</script>

<div class="artwork" bind:this={artwork}>
	{#if image}
		<img src={image} alt={title} loading="lazy" decoding="async" />
	{:else}
		<div class="cover" style={coverStyle}>
			<div class="band"></div>
			<div class="title">{title}</div>
			{#if idx}
				<div class="index">{idx}</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.artwork {
		position: absolute;
		inset: 0;
	}

	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	.cover {
		position: absolute;
		inset: 0;
		background: var(--bg);
		display: flex;
		flex-direction: column;
	}

	.band {
		position: absolute;
		left: 0;
		right: 0;
		height: 32%;
		background: var(--band);
		top: 32%;
	}

	.title {
		position: absolute;
		left: 14px;
		right: 14px;
		top: 50%;
		transform: translateY(-50%);
		font-family: var(--font-base);
		font-weight: 900;
		line-height: 0.86;
		letter-spacing: -0.02em;
		font-size: 2.4rem;
		text-transform: uppercase;
		color: var(--text);
	}

	.index {
		position: absolute;
		left: 14px;
		top: 12px;
		font-family: var(--font-base);
		font-size: var(--font-size-caption);
		letter-spacing: 0.1em;
		color: var(--text);
		opacity: 0.85;
	}
</style>
