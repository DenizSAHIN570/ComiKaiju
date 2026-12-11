<script lang="ts">
  import { modal } from "#lib/ui/modal.ts";

  interface Props {
    url: string;
    onConfirm: () => void;
    onCancel: () => void;
  }

  let { url, onConfirm, onCancel }: Props = $props();
  let dialog = $state<HTMLDialogElement>();

  function closeThen(callback: () => void) {
    dialog?.close();
    callback();
  }
</script>

<dialog
  class="url-import-card"
  bind:this={dialog}
  use:modal
  aria-labelledby="url-import-title"
  oncancel={(event) => {
    event.preventDefault();
    closeThen(onCancel);
  }}
>
  <h3 id="url-import-title">Import comic from link?</h3>
  <p class="url-import-url">{url}</p>
  <div class="url-import-actions">
    <button type="button" class="url-import-cancel" onclick={() => closeThen(onCancel)}>Cancel</button>
    <button type="button" class="url-import-confirm" onclick={() => closeThen(onConfirm)}>Download & Open</button>
  </div>
</dialog>

<style>
  .url-import-card::backdrop {
    background: color-mix(in srgb, var(--color-text-main) 70%, transparent);
    backdrop-filter: blur(2px);
  }

  .url-import-card {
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

  .url-import-card h3 {
    margin: 0 0 0.75rem;
    font-size: 1.1rem;
  }

  .url-import-url {
    word-break: break-all;
    background: var(--color-bg-main);
    border: 1px solid var(--color-border);
    border-radius: 6px;
    padding: 0.5rem 0.75rem;
    font-size: 0.85rem;
    margin: 0 0 1.25rem;
  }

  .url-import-actions {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .url-import-cancel,
  .url-import-confirm {
    padding: 0.5rem 1rem;
    min-height: 44px;
    border-radius: 6px;
    border: none;
    cursor: pointer;
    font-weight: 500;
  }

  .url-import-cancel {
    background: transparent;
    color: var(--color-text-main);
    border: 1px solid var(--color-border);
  }

  .url-import-confirm {
    background: var(--color-primary);
    color: var(--color-bg-main);
  }
</style>
