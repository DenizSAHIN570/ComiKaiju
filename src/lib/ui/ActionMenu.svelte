<script lang="ts" module>
	export type MenuAction = { label: string; onselect: () => void; danger?: boolean };
</script>

<script lang="ts">
	/**
	 * "More actions" button (⋯) that opens a small menu of actions.
	 *
	 * The menu uses the native popover API, so it renders in the top layer: covers and
	 * shelf spines clip with overflow:hidden and cannot cut it off, and light dismiss
	 * (outside click, Escape) comes for free. Clicks and keys inside never bubble to the
	 * card that hosts the menu, so choosing an action does not also open the comic.
	 */
	import { tick } from 'svelte';

	let {
		actions,
		label = 'More actions',
		variant = 'overlay'
	}: {
		actions: MenuAction[];
		label?: string;
		/** overlay: dark chip on a cover. outline: bordered button next to other buttons. */
		variant?: 'overlay' | 'outline';
	} = $props();

	const id = `action-menu-${Math.random().toString(36).slice(2, 10)}`;
	const GAP = 4;

	let trigger: HTMLButtonElement;
	let menu: HTMLDivElement;
	let open = $state(false);
	let top = $state(0);
	let left = $state(0);

	// Before it shows: under the trigger, opening to the right from its left edge.
	// Needs no menu size, so the first painted frame is already in place.
	function handleBeforeToggle(event: ToggleEvent) {
		if (event.newState !== 'open') return;
		const t = trigger.getBoundingClientRect();
		left = t.left;
		top = t.bottom + GAP;
	}

	async function handleToggle(event: ToggleEvent) {
		open = event.newState === 'open';
		if (!open) return;
		// Once laid out, keep it on screen: open to the left if it runs off the right
		// edge, and above the trigger if it runs off the bottom. clientWidth/Height
		// exclude the scrollbar, which innerWidth/Height would count.
		const t = trigger.getBoundingClientRect();
		const m = menu.getBoundingClientRect();
		const { clientWidth, clientHeight } = document.documentElement;
		if (m.right > clientWidth - GAP) left = Math.max(GAP, t.right - m.width);
		if (m.bottom > clientHeight - GAP) top = Math.max(GAP, t.top - m.height - GAP);
		await tick();
		menu.querySelector<HTMLButtonElement>('button')?.focus();
	}

	function close() {
		if (open) menu.hidePopover();
	}

	function choose(action: MenuAction) {
		menu.hidePopover();
		trigger.focus();
		action.onselect();
	}

	function handleMenuKey(event: KeyboardEvent) {
		event.stopPropagation();
		const items = [...menu.querySelectorAll<HTMLButtonElement>('button')];
		const at = items.indexOf(document.activeElement as HTMLButtonElement);
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const step = event.key === 'ArrowDown' ? 1 : -1;
			items[(at + step + items.length) % items.length]?.focus();
		} else if (event.key === 'Escape') {
			trigger.focus();
		}
	}
</script>

<!-- The popover is anchored to a trigger that moves with the page: close on scroll. -->
<svelte:window onscrollcapture={close} onresize={close} />

<button
	bind:this={trigger}
	type="button"
	class="trigger {variant}"
	class:open
	popovertarget={id}
	aria-label={label}
	aria-haspopup="menu"
	aria-expanded={open}
	onclick={(e) => e.stopPropagation()}
	onkeydown={(e) => e.stopPropagation()}
>
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle
			cx="19"
			cy="12"
			r="1.8"
		/>
	</svg>
</button>

<div
	bind:this={menu}
	{id}
	popover="auto"
	role="menu"
	tabindex="-1"
	class="menu"
	style="top:{top}px;left:{left}px"
	onbeforetoggle={handleBeforeToggle}
	ontoggle={handleToggle}
	onclick={(e) => e.stopPropagation()}
	onkeydown={handleMenuKey}
>
	{#each actions as action (action.label)}
		<button
			type="button"
			role="menuitem"
			class:danger={action.danger}
			onclick={() => choose(action)}
		>
			{action.label}
		</button>
	{/each}
</div>

<style>
	.trigger {
		display: grid;
		place-items: center;
		cursor: pointer;
		color: inherit;
		font: inherit;
		transition:
			opacity 0.15s,
			background 0.15s,
			border-color 0.15s;
	}

	.trigger svg {
		width: 16px;
		height: 16px;
		fill: currentColor;
	}

	.trigger:focus-visible {
		outline: 2px solid var(--color-primary);
		outline-offset: 2px;
	}

	.overlay {
		width: 26px;
		height: 26px;
		border: none;
		border-radius: var(--radius);
		background: color-mix(in srgb, var(--color-text-main) 55%, transparent);
		color: var(--color-bg-main);
	}

	.overlay:hover,
	.overlay.open {
		background: color-mix(in srgb, var(--color-text-main) 80%, transparent);
	}

	.outline {
		align-self: stretch;
		padding: 0 12px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: transparent;
		color: var(--color-text-secondary);
	}

	.outline:hover,
	.outline.open {
		border-color: var(--color-primary);
		color: var(--color-primary);
	}

	.menu {
		position: fixed;
		inset: auto;
		margin: 0;
		min-width: 9rem;
		padding: 4px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-bg-main);
		color: var(--color-text-main);
		box-shadow: 0 8px 24px color-mix(in srgb, black 30%, transparent);
	}

	.menu button {
		display: block;
		width: 100%;
		padding: 8px 10px;
		border: none;
		border-radius: var(--radius);
		background: transparent;
		color: inherit;
		font-family: var(--font-base);
		font-size: var(--font-size-small);
		text-align: left;
		cursor: pointer;
	}

	.menu button:hover,
	.menu button:focus-visible {
		background: var(--color-bg-surface);
		outline: none;
	}

	.menu button.danger {
		color: var(--color-status-error);
	}

	.menu button.danger:hover,
	.menu button.danger:focus-visible {
		background: color-mix(in srgb, var(--color-status-error) 12%, transparent);
	}
</style>
