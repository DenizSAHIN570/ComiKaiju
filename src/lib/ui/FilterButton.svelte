<script lang="ts">
	import { premadeFilters } from '#lib/store/filterStore.ts';
	import type { FilterConfig } from '#lib/store/filterStore.ts';

	export let activeConfig: FilterConfig | null = null;
	export let customFilters: FilterConfig[] = [];
	export let onSelect: (config: FilterConfig | null) => void;
	export let onEdit: (config: FilterConfig) => void;
	export let onDelete: (id: string) => void;
	export let onOpenEditor: () => void;
	/** Hidden together with the rest of the reader chrome (middle tap / page turn). */
	export let hidden = false;

	let isMenuOpen = false;

	const toggleMenu = () => (isMenuOpen = !isMenuOpen);

	$: if (hidden) isMenuOpen = false;

	function pick(config: FilterConfig | null) {
		onSelect(config);
		isMenuOpen = false;
	}

	function edit(config: FilterConfig) {
		onEdit(config);
		isMenuOpen = false;
	}

	function create() {
		onOpenEditor();
		isMenuOpen = false;
	}
</script>

<div class="filter-container" class:hidden>
	{#if isMenuOpen}
		<div class="filter-menu">
			<ul>
				<li>
					<button class:active={!activeConfig} on:click={() => pick(null)}>None</button>
				</li>

				<li class="section">Premade</li>
				{#each premadeFilters as filter (filter.id)}
					<li>
						<button
							class:active={activeConfig?.id === filter.id}
							on:click={() => pick(structuredClone(filter))}
						>
							{filter.name}
						</button>
					</li>
				{/each}

				{#if customFilters.length}
					<li class="section">My Filters</li>
					{#each customFilters as filter (filter.id)}
						<li class="custom-row">
							<button
								class="custom-name"
								class:active={activeConfig?.id === filter.id}
								on:click={() => pick(structuredClone(filter))}
							>
								{filter.name}
							</button>
							<button class="icon" title="Edit" on:click|stopPropagation={() => edit(filter)}>
								✎
							</button>
							<button
								class="icon"
								title="Delete"
								on:click|stopPropagation={() => onDelete(filter.id)}
							>
								🗑
							</button>
						</li>
					{/each}
				{/if}

				<li class="divider"></li>
				<li>
					<button on:click={create}>⚙️ Create Custom Filter</button>
				</li>
			</ul>
		</div>
	{/if}
	<button class="filter-toggle" on:click={toggleMenu} aria-label="Open filter menu">
		<svg
			xmlns="http://www.w3.org/2000/svg"
			viewBox="0 0 24 24"
			fill="currentColor"
			width="24"
			height="24"
		>
			<path
				d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8z"
			/>
			<path
				d="M12 4c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm0 6c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z"
			/>
			<path
				d="M12 14c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm0 6c-1.1 0-2-.9-2-2s.9-2 2-2 2 .9 2 2-.9 2-2 2z"
			/>
		</svg>
	</button>
</div>

<style>
	.filter-container {
		position: fixed;
		bottom: 1.5rem;
		right: 1.5rem;
		z-index: 20;
		transition: opacity 0.2s ease;
	}

	.filter-container.hidden:not(:focus-within) {
		opacity: 0;
		pointer-events: none;
	}

	.filter-container.hidden:not(:focus-within) * {
		pointer-events: none;
	}

	.filter-toggle {
		background: linear-gradient(135deg, var(--color-primary) 0%, var(--color-primary-hover) 100%);
		color: white;
		border: none;
		border-radius: var(--radius);
		width: 56px;
		height: 56px;
		display: flex;
		align-items: center;
		justify-content: center;
		cursor: pointer;
		box-shadow: 0 6px 18px color-mix(in srgb, var(--color-primary) 35%, transparent);
		transition: background 0.2s ease;
	}

	.filter-toggle:hover {
		background: var(--color-primary-hover);
	}

	.filter-menu {
		position: absolute;
		bottom: 68px;
		right: 0;
		background: var(--color-bg-secondary);
		border-radius: var(--radius);
		box-shadow: 0 10px 30px color-mix(in srgb, var(--color-bg-main) 40%, transparent);
		border: 1px solid color-mix(in srgb, var(--color-text-main) 10%, transparent);
		width: 230px;
		max-height: 70vh;
		overflow-y: auto;
	}

	.filter-menu ul {
		list-style: none;
		margin: 0;
		padding: 0.5rem;
	}

	.filter-menu li button {
		width: 100%;
		padding: 0.6rem 1rem;
		background: transparent;
		color: var(--color-text-main);
		border: none;
		text-align: left;
		cursor: pointer;
		border-radius: var(--radius);
		font-size: 0.95rem;
		transition: background 0.2s ease;
	}

	.filter-menu li button:hover {
		background: var(--color-border);
	}

	.filter-menu li button.active {
		background: var(--color-primary);
		color: white;
		font-weight: 600;
	}

	.filter-menu .section {
		padding: 0.5rem 1rem 0.15rem;
		font-size: var(--font-size-caption);
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--color-text-secondary);
	}

	.filter-menu .custom-row {
		display: flex;
		align-items: center;
	}

	.filter-menu .custom-row .custom-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.filter-menu .custom-row .icon {
		width: auto;
		padding: 0.5rem 0.4rem;
		font-size: var(--font-size-small);
	}

	.filter-menu .divider {
		height: 1px;
		background: var(--color-border);
		margin: 0.5rem 0;
	}
</style>
