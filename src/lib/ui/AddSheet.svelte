<script lang="ts">
  import ImportPanel from "#lib/ui/ImportPanel.svelte";
  import { modal } from "#lib/ui/modal.ts";

  let { open, onclose, oncomplete, onfolderlinked }: {
    open: boolean;
    onclose?: () => void;
    oncomplete?: () => void | Promise<void>;
    onfolderlinked?: () => void | Promise<void>;
  } = $props();

  function close() {
    onclose?.();
  }

  function cancel(event: Event) {
    event.preventDefault();
    close();
  }
</script>

<dialog
  class="sheet"
  use:modal={open}
  aria-labelledby="add-comics-title"
  oncancel={cancel}
  onpointerdown={(event) => {
    if (event.target === event.currentTarget) close();
  }}
>
  {#if open}
    <div class="header">
      <h2 id="add-comics-title">Add comics</h2>
      <button type="button" class="close" onclick={close} aria-label="Close">✕</button>
    </div>
    <div class="body">
      <ImportPanel {oncomplete} {onfolderlinked} />
    </div>
  {/if}
</dialog>

<style>
  .sheet::backdrop {
    background: color-mix(in srgb, var(--color-text-main) 45%, transparent);
  }

  .sheet {
    width: min(560px, calc(100% - 32px));
    max-height: calc(100dvh - 32px);
    margin: auto;
    padding: 0;
    overflow-y: auto;
    background: var(--color-bg-main);
    color: var(--color-text-main);
    border: 1px solid var(--color-border);
    border-radius: 3px;
    box-shadow: 0 20px 40px color-mix(in srgb, var(--color-text-main) 20%, transparent);
    font-family: var(--font-base);
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px;
    border-bottom: 1px solid var(--color-border);
  }

  .header h2 {
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
    color: var(--color-text-main);
    font-family: var(--font-base);
  }

  .close {
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    background: transparent;
    border: 1px solid var(--color-border);
    border-radius: 3px;
    color: var(--color-text-secondary);
    cursor: pointer;
    font-family: var(--font-base);
    font-size: 0.85rem;
  }

  .close:hover {
    color: var(--color-text-main);
    border-color: var(--color-text-secondary);
  }

  .body {
    padding: 20px;
  }
</style>
