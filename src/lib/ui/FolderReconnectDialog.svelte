<script lang="ts">
	import { modal } from '#lib/ui/modal.ts';

	interface Props {
		folderName: string;
		comicTitle: string;
		onConfirm: () => void;
		onCancel: () => void;
	}

	let { folderName, comicTitle, onConfirm, onCancel }: Props = $props();
	let dialog = $state<HTMLDialogElement>();
	let confirmButton = $state<HTMLButtonElement>();
	// Brave ships the persistent-folder API behind a flag; other fallback browsers have no switch.
	const isBrave = typeof navigator !== 'undefined' && 'brave' in navigator;

	$effect(() => {
		confirmButton?.focus();
	});

	// The picker must open inside this click so the browser treats it as user-initiated.
	function closeThen(callback: () => void) {
		dialog?.close();
		callback();
	}
</script>

<dialog
	class="reconnect-card"
	bind:this={dialog}
	use:modal
	aria-labelledby="reconnect-title"
	aria-describedby="reconnect-body"
	oncancel={(event) => {
		event.preventDefault();
		closeThen(onCancel);
	}}
>
	<h3 id="reconnect-title">Pick the folder again</h3>
	<div id="reconnect-body">
		<p>
			Your browser can't keep folder access after the app closes. To open
			<strong>{comicTitle}</strong>, pick <strong>{folderName}</strong> again.
		</p>
		{#if isBrave}
			<p class="reconnect-hint">
				In Brave, turn on <code>brave://flags/#file-system-access-api</code> and link the folder again
				from Library to stop this prompt.
			</p>
		{/if}
	</div>
	<div class="reconnect-actions">
		<button type="button" class="btn btn-secondary" onclick={() => closeThen(onCancel)}>
			Cancel
		</button>
		<button
			type="button"
			class="btn btn-primary"
			bind:this={confirmButton}
			onclick={() => closeThen(onConfirm)}
		>
			Pick folder
		</button>
	</div>
</dialog>

<style>
	.reconnect-card::backdrop {
		background: color-mix(in srgb, var(--color-text-main) 70%, transparent);
		backdrop-filter: blur(2px);
	}

	.reconnect-card {
		background-color: var(--color-bg-surface);
		color: var(--color-text-main);
		border-radius: var(--radius);
		padding: 1.5rem;
		margin: auto;
		width: min(460px, calc(100% - 32px));
		border: 1px solid var(--color-border);
		box-shadow:
			0 10px 25px -5px color-mix(in srgb, var(--color-text-main) 10%, transparent),
			0 8px 10px -6px color-mix(in srgb, var(--color-text-main) 10%, transparent);
	}

	.reconnect-card h3 {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}

	.reconnect-card p {
		margin: 0 0 0.75rem;
		line-height: 1.5;
	}

	.reconnect-hint {
		font-size: var(--font-size-small);
		color: var(--color-text-secondary);
	}

	.reconnect-hint code {
		overflow-wrap: anywhere;
	}

	.reconnect-actions {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 0.75rem;
		margin-top: 1.25rem;
	}
</style>
