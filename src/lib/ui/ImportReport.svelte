<script lang="ts">
  import { batchImportResults } from "#lib/services/comicProcessor.ts";
  import { modal } from "#lib/ui/modal.ts";

  const statusLabels = {
    imported: "Added",
    "already-in-library": "Already in library",
    failed: "Couldn't add",
  };

  function dismiss() {
    batchImportResults.set(null);
  }
</script>

<dialog
  use:modal={$batchImportResults !== null}
  aria-labelledby="import-report-title"
  oncancel={(event) => {
    event.preventDefault();
    dismiss();
  }}
>
  {#if $batchImportResults}
    <header>
      <h2 id="import-report-title">Import results</h2>
      <button type="button" onclick={dismiss}>Done</button>
    </header>
    <ul>
      {#each $batchImportResults as result (result)}
        <li>
          <span class="name">{result.name}</span>
          <span class:failed={result.status === "failed"}>{statusLabels[result.status]}</span>
          {#if result.status === "failed"}
            <small>{result.message}</small>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</dialog>

<style>
  dialog {
    width: min(540px, calc(100% - 32px));
    max-height: calc(100dvh - 32px);
    margin: auto;
    padding: 0;
    border: 1px solid var(--color-border);
    border-radius: 8px;
    color: var(--color-text-main);
    background: var(--color-bg-surface);
  }

  dialog::backdrop {
    background: color-mix(in srgb, var(--color-text-main) 55%, transparent);
  }

  header {
    position: sticky;
    top: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--color-border);
    background: var(--color-bg-surface);
  }

  h2 {
    font-size: 1.15rem;
  }

  button {
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--color-border);
    border-radius: 6px;
    color: var(--color-text-main);
    background: var(--color-bg-secondary);
    cursor: pointer;
  }

  ul {
    padding: 0 16px 12px;
    list-style: none;
  }

  li {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 4px 12px;
    padding: 10px 0;
    border-bottom: 1px solid var(--color-border);
    font-size: 0.88rem;
  }

  .name {
    overflow-wrap: anywhere;
  }

  small {
    grid-column: 1 / -1;
    color: var(--color-text-secondary);
  }

  .failed {
    color: var(--color-status-error);
  }
</style>
