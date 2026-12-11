<script lang="ts">
  import { onMount } from "svelte";
  import { handleFiles, handleUrlImport, isHttpUrl } from "#lib/services/comicProcessor.ts";
  import { directoryService } from "#lib/services/directoryService.ts";
  import { logger } from "#lib/services/logger.ts";
  import UrlImportConfirm from "#lib/ui/UrlImportConfirm.svelte";

  let { oncomplete, onfolderlinked }: {
    oncomplete?: () => void | Promise<void>;
    onfolderlinked?: () => void | Promise<void>;
  } = $props();

  let fileInput = $state<HTMLInputElement>();
  let folderInput = $state<HTMLInputElement>();
  let dragActive = $state(false);
  let urlValue = $state("");
  let urlHint = $state<string | null>(null);
  let pendingUrl = $state<string | null>(null);
  let busyMessage = $state<string | null>(null);
  let importError = $state<string>();
  let folderCapabilities = $state<{ persistent: boolean; select: boolean; drop: boolean }>();
  let useFolderSelection = $state(false);

  onMount(() => {
    folderCapabilities = {
      persistent: directoryService.supportsPersistentFolder,
      select: directoryService.supportsFolderSelection,
      drop: directoryService.supportsFolderDrop,
    };
    useFolderSelection = !folderCapabilities.persistent;
  });

  async function complete() {
    await oncomplete?.();
  }

  async function importFiles(files: File[]) {
    if (busyMessage || files.length === 0) return;
    importError = undefined;
    busyMessage = files.length > 1 ? "Importing comics…" : "Processing archive…";
    try {
      importError = await handleFiles(files, complete, (current, total) => {
        busyMessage = "Importing comic " + current + " of " + total + "…";
      });
    } finally {
      busyMessage = null;
    }
  }

  async function onFileChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = "";
    await importFiles(files);
  }

  function onDragOver(event: DragEvent) {
    event.preventDefault();
    dragActive = true;
  }

  function onDragLeave() {
    dragActive = false;
  }

  async function onDrop(event: DragEvent) {
    event.preventDefault();
    dragActive = false;

    const transfer = event.dataTransfer;
    if (!transfer) return;
    const folders = Array.from(transfer.items)
      .map((item) => item.webkitGetAsEntry?.())
      .filter((entry): entry is FileSystemDirectoryEntry => !!entry?.isDirectory);
    if (folders.length > 1) {
      importError = "Drop one comic folder at a time.";
    } else if (folders.length === 1) {
      await linkFolder(async () => {
        await directoryService.linkDroppedFolder(folders[0]);
        return true;
      });
    } else {
      await importFiles(Array.from(transfer.files));
    }
  }

  function submitUrl() {
    const trimmed = urlValue.trim();
    if (!trimmed) return;

    if (!isHttpUrl(trimmed)) {
      urlHint = "Enter a valid http:// or https:// link.";
      return;
    }

    urlHint = null;
    pendingUrl = trimmed;
  }

  async function confirmUrlImport() {
    const url = pendingUrl;
    pendingUrl = null;
    if (url) {
      urlValue = "";
      importError = undefined;
      busyMessage = "Downloading comic…";
      try {
        importError = await handleUrlImport(url, complete);
      } finally {
        busyMessage = null;
      }
    }
  }

  function cancelUrlImport() {
    pendingUrl = null;
  }

  async function linkFolder(select: () => Promise<unknown>, native = false) {
    if (busyMessage) return;
    importError = undefined;
    busyMessage = "Opening folder…";
    try {
      if (await select()) {
        await (onfolderlinked ?? oncomplete)?.();
      }
    } catch (err) {
      logger.error("ImportPanel", "Failed to link folder", err);
      if (native && directoryService.supportsFolderSelection) {
        useFolderSelection = true;
        importError = "Couldn't connect the folder. You can select it for this session.";
      } else {
        importError = "Couldn't open the folder. Please try again.";
      }
    } finally {
      busyMessage = null;
    }
  }

  function openFolderPicker() {
    if (useFolderSelection) {
      folderInput?.click();
    } else {
      void linkFolder(() => directoryService.openComicsFolder(), true);
    }
  }

  function chooseFolderForSession() {
    useFolderSelection = true;
    folderInput?.click();
  }

  async function onFolderChange(event: Event) {
    const input = event.currentTarget as HTMLInputElement;
    const files = input.files;
    try {
      if (files?.length) {
        await linkFolder(() => directoryService.linkFileSelection(files));
      }
    } finally {
      input.value = "";
    }
  }
</script>

<div class="import">
  <button
    type="button"
    class="drop"
    class:active={dragActive}
    ondragover={onDragOver}
    ondragleave={onDragLeave}
    ondrop={onDrop}
    disabled={busyMessage !== null}
    onclick={() => fileInput?.click()}
  >
    <span class="ic" aria-hidden="true">⤓</span>
    <span>
      <span class="h">{folderCapabilities?.drop ? "Drop comics or a folder" : "Drop comics here"}</span>
      <span class="p">CBZ · CBR · ZIP · RAR</span>
    </span>
    <span class="cta">Choose files</span>
  </button>
  <input
    bind:this={fileInput}
    type="file"
    accept=".cbz,.cbr,.zip,.rar"
    multiple
    hidden
    onchange={onFileChange}
  />

  <div class="row2">
    <label class="lbl">
      <span>or link</span>
      <input
        type="url"
        placeholder="https://…/comic.cbz"
        bind:value={urlValue}
        disabled={busyMessage !== null}
        onkeydown={(e) => e.key === "Enter" && submitUrl()}
      />
    </label>
    <button type="button" class="add" onclick={submitUrl} disabled={busyMessage !== null}>
      Add
    </button>
  </div>
  {#if urlHint}
    <p class="hint" role="alert">{urlHint}</p>
  {/if}
  {#if importError}
    <p class="hint" role="alert">{importError}</p>
  {/if}
  {#if busyMessage}
    <p class="progress" role="status">{busyMessage}</p>
  {/if}
</div>

{#if folderCapabilities?.persistent || folderCapabilities?.select}
  <button type="button" class="sync" onclick={openFolderPicker} disabled={busyMessage !== null}>
    Link a folder
  </button>
  {#if folderCapabilities.select}
    <input bind:this={folderInput} type="file" webkitdirectory multiple hidden onchange={onFolderChange} />
    {#if !useFolderSelection}
      <button type="button" class="sync" onclick={chooseFolderForSession} disabled={busyMessage !== null}>
        Select for this session
      </button>
    {/if}
  {/if}
  {#if useFolderSelection}
    <p class="note">Your catalog stays here. Select the folder again after reloading to read its files.</p>
  {/if}
{:else if folderCapabilities?.drop}
  <p class="note">Drop a comic folder here to add it to your catalog.</p>
{:else if folderCapabilities}
  <p class="note">Folder access is unavailable in this browser. You can still add files.</p>
{/if}

{#if pendingUrl}
  <UrlImportConfirm url={pendingUrl} onConfirm={confirmUrlImport} onCancel={cancelUrlImport} />
{/if}

<style>
  .import {
    max-width: 520px;
    margin: 0 auto;
    border: 1px solid var(--color-border);
    border-radius: 3px;
    background: var(--color-bg-surface);
    text-align: left;
    font-family: var(--font-base);
  }

  .drop {
    display: flex;
    width: 100%;
    align-items: center;
    gap: 14px;
    padding: 18px;
    color: var(--color-text-main);
    background: transparent;
    border: 0;
    border-bottom: 1px dashed var(--color-border);
    text-align: left;
    cursor: pointer;
  }

  .drop.active {
    background: var(--color-bg-secondary);
  }

  .drop .ic {
    width: 44px;
    height: 44px;
    border-radius: 3px;
    background: var(--color-bg-main);
    border: 1px solid var(--color-border);
    color: var(--color-primary);
    display: grid;
    place-items: center;
    flex: none;
    font-family: var(--font-base);
  }

  .drop .h {
    display: block;
    font-weight: 700;
    font-size: 0.92rem;
    color: var(--color-text-main);
    font-family: var(--font-base);
  }

  .drop .p {
    display: block;
    font-size: 0.78rem;
    color: var(--color-text-secondary);
    margin-top: 2px;
    font-family: var(--font-base);
  }

  .drop .cta {
    margin-left: auto;
    background: var(--color-primary);
    color: var(--color-bg-main);
    border: none;
    border-radius: 3px;
    padding: 11px 18px;
    font-weight: 700;
    font-size: 0.84rem;
    cursor: pointer;
    font-family: var(--font-base);
  }

  button:disabled {
    opacity: 0.65;
    cursor: default;
  }

  .row2 {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 14px 18px;
  }

  .row2 .lbl {
    display: flex;
    align-items: center;
    gap: 10px;
    flex: 1;
    min-width: 0;
    font-family: var(--font-base);
    font-size: 0.6rem;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--color-text-muted);
    white-space: nowrap;
  }

  .row2 input {
    flex: 1;
    min-width: 0;
    background: var(--color-bg-main);
    border: 1px solid var(--color-border);
    border-radius: 3px;
    color: var(--color-text-main);
    padding: 9px 11px;
    font-size: 0.8rem;
    font-family: var(--font-base);
  }

  .row2 .add {
    background: transparent;
    border: 1px solid var(--color-border);
    color: var(--color-text-secondary);
    border-radius: 3px;
    padding: 9px 14px;
    font-size: 0.8rem;
    cursor: pointer;
    font-family: var(--font-base);
  }

  .hint,
  .progress {
    margin: 0;
    padding: 0 18px 14px;
    font-size: 0.76rem;
    color: var(--color-status-error);
    font-family: var(--font-base);
  }

  .progress {
    color: var(--color-text-secondary);
  }

  .sync {
    margin: 16px auto 0;
    background: transparent;
    border: none;
    color: var(--color-text-secondary);
    font-size: 0.8rem;
    font-family: var(--font-base);
    letter-spacing: 0.03em;
    text-decoration: underline;
    text-underline-offset: 3px;
    cursor: pointer;
    display: block;
  }

  .sync:disabled {
    cursor: default;
    opacity: 0.6;
  }

  .note {
    margin: 4px 0 0;
    font-size: 0.7rem;
    color: var(--color-text-muted);
    font-family: var(--font-base);
    text-align: center;
  }

  @media (max-width: 420px) {
    .drop,
    .row2 {
      gap: 8px;
      padding-inline: 12px;
    }

    .drop .cta {
      padding-inline: 10px;
    }
  }
</style>
