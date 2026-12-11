<script lang="ts">
	import { resolve } from '$app/paths';
	import AppMenu from '#lib/ui/AppMenu.svelte';
	import Logo from '#lib/ui/Logo.svelte';

	let {
		active = 'home',
		showLibrary = true,
		onadd,
		onsearch
	}: {
		active?: 'home' | 'library' | 'bookmarks' | 'settings' | 'faq';
		/** Hidden when the library is empty and no folder is synced. */
		showLibrary?: boolean;
		onadd?: () => void;
		onsearch?: () => void;
	} = $props();
</script>

<div class="mast">
	<div class="nav">
		<a href={resolve('/')} class:active={active === 'home'}>Home</a>
		{#if showLibrary || active === 'library'}
			<a href={resolve('/library')} class:active={active === 'library'}>Library</a>
		{/if}
	</div>
	<a href={resolve('/')} class="word" aria-label="ComiKaiju home">
		<Logo size={80} />
	</a>
	<div class="nav right">
		{#if onsearch}
			<button type="button" onclick={() => onsearch?.()}>Search</button>
		{/if}
		{#if onadd}
			<button type="button" onclick={() => onadd?.()}>Add</button>
		{/if}
		<AppMenu />
	</div>
</div>
<div class="rule"></div>

<style>
	.mast {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
		align-items: center;
		padding: 9px 30px;
	}

	.nav {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.3rem clamp(0.5rem, 2vw, 1.5rem);
		font-family: var(--font-base);
		font-size: var(--font-size-small);
		font-weight: 650;
		letter-spacing: 0.065em;
		text-transform: uppercase;
	}

	.nav.right {
		justify-content: flex-end;
	}

	.nav a,
	.nav button {
		color: var(--color-text-main);
		text-decoration: none;
		background: transparent;
		border: none;
		padding: 0;
		font: inherit;
		letter-spacing: inherit;
		text-transform: inherit;
		cursor: pointer;
	}

	.nav a.active {
		position: relative;
	}

	.nav a.active::after {
		content: '';
		position: absolute;
		inset: auto 0 -4px;
		height: 2px;
		background: var(--color-primary);
	}

	.word {
		display: flex;
		align-items: center;
		border-radius: var(--radius);
		overflow: hidden;
		text-decoration: none;
	}

	.rule {
		height: 1px;
		background: var(--color-border);
		margin: 0 30px;
	}

	@media (max-width: 560px) {
		.mast {
			padding-inline: clamp(0.65rem, 3vw, 1rem);
		}

		.rule {
			margin-inline: clamp(0.65rem, 3vw, 1rem);
		}

		.nav {
			letter-spacing: 0.04em;
		}
	}
</style>
