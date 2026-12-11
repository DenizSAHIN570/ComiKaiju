<script lang="ts">
	import { modal } from '#lib/ui/modal.ts';

	interface Props {
		currentTitle: string;
		onConfirm: (title: string) => void;
		onCancel: () => void;
	}

	let { currentTitle, onConfirm, onCancel }: Props = $props();
	let dialog = $state<HTMLDialogElement>();
	let input = $state<HTMLInputElement>();
	// svelte-ignore state_referenced_locally
	let value = $state(currentTitle);

	const trimmed = $derived(value.trim());
	const canRename = $derived(trimmed !== '' && trimmed !== currentTitle);

	$effect(() => {
		input?.focus();
		input?.select();
	});

	function closeThen(callback: () => void) {
		dialog?.close();
		callback();
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (canRename) closeThen(() => onConfirm(trimmed));
	}
</script>

<dialog
	class="rename-card"
	bind:this={dialog}
	use:modal
	aria-labelledby="rename-title"
	oncancel={(event) => {
		event.preventDefault();
		closeThen(onCancel);
	}}
>
	<form onsubmit={submit}>
		<h3 id="rename-title">Rename comic</h3>
		<label class="rename-label" for="rename-input">Title</label>
		<input
			id="rename-input"
			class="rename-input"
			type="text"
			autocomplete="off"
			bind:this={input}
			bind:value
		/>
		<div class="rename-actions">
			<button type="button" class="rename-cancel" onclick={() => closeThen(onCancel)}>
				Cancel
			</button>
			<button type="submit" class="rename-confirm" disabled={!canRename}>Rename</button>
		</div>
	</form>
</dialog>

<style>
	.rename-card::backdrop {
		background: color-mix(in srgb, var(--color-text-main) 70%, transparent);
		backdrop-filter: blur(2px);
	}

	.rename-card {
		background-color: var(--color-bg-surface);
		color: var(--color-text-main);
		border-radius: 12px;
		padding: 1.5rem;
		margin: auto;
		width: min(420px, calc(100% - 32px));
		border: 1px solid var(--color-border);
		box-shadow:
			0 10px 25px -5px color-mix(in srgb, var(--color-text-main) 10%, transparent),
			0 8px 10px -6px color-mix(in srgb, var(--color-text-main) 10%, transparent);
	}

	.rename-card h3 {
		margin: 0 0 0.75rem;
		font-size: 1.1rem;
	}

	.rename-label {
		display: block;
		margin-bottom: 0.35rem;
		font-size: 0.85rem;
		color: var(--color-text-muted);
	}

	.rename-input {
		box-sizing: border-box;
		width: 100%;
		min-height: 44px;
		margin: 0 0 1.25rem;
		padding: 0.5rem 0.75rem;
		background: var(--color-bg-main);
		color: var(--color-text-main);
		border: 1px solid var(--color-border);
		border-radius: 6px;
		font: inherit;
	}

	.rename-input:focus-visible {
		outline: 2px solid var(--color-primary);
		outline-offset: 1px;
	}

	.rename-actions {
		display: flex;
		justify-content: flex-end;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.rename-cancel,
	.rename-confirm {
		padding: 0.5rem 1rem;
		min-height: 44px;
		border-radius: 6px;
		border: none;
		cursor: pointer;
		font-weight: 500;
	}

	.rename-cancel {
		background: transparent;
		color: var(--color-text-main);
		border: 1px solid var(--color-border);
	}

	.rename-confirm {
		background: var(--color-primary);
		color: var(--color-bg-main);
	}

	.rename-confirm:disabled {
		opacity: 0.5;
		cursor: not-allowed;
	}
</style>
