import { goto } from "$app/navigation";
import { resolve } from "$app/paths";
import { writable } from "svelte/store";
import ArchiveManager, {
  detectArchiveType,
} from "#lib/archive/archiveManager.ts";
import { comicStorage } from "#lib/storage/comicStorage.ts";
import {
  setComic,
  setLoading,
  setError,
  clearError,
  setDownloadProgress,
} from "#lib/store/session.ts";
import { logger } from "./logger.js";
import type { ComicBook, FileSystemItem } from "../../types/comic.js";

type ArchiveType = "zip" | "rar";
type RefreshLibrary = () => Promise<void> | void;

export type BatchImportResult =
  | { name: string; status: "imported" | "already-in-library" }
  | { name: string; status: "failed"; message: string };

export const batchImportResults = writable<BatchImportResult[] | null>(null);

let importing = false;

export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function decodeFilename(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function filenameFromDisposition(header: string): string | undefined {
  const encoded = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;]+)/i.exec(
    header,
  )?.[1];
  if (encoded) return decodeFilename(encoded.trim());

  const plain = /(?:^|;)\s*filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(
    header,
  );
  return plain?.[1]?.replace(/\\(["\\])/g, "$1") ?? plain?.[2]?.trim();
}

export function deriveDownloadFilename(
  url: string,
  disposition: string | null,
  format: ArchiveType,
): string {
  const nameFromUrl = () => {
    const lastSegment = new URL(url).pathname.split("/").filter(Boolean).at(-1);
    return lastSegment ? decodeFilename(lastSegment) : "";
  };
  const suggestedName = filenameFromDisposition(disposition ?? "") || nameFromUrl();
  const basename = suggestedName
    .split(/[\\/]/)
    .at(-1)
    ?.trim();
  const name = basename && !/^[.]+$/.test(basename) ? basename : "comic";
  return /\.(cbz|cbr|zip|rar)$/i.test(name)
    ? name
    : name + (format === "zip" ? ".cbz" : ".cbr");
}

export async function createThumbnail(
  blob: Blob,
  maxWidth = 200,
  maxHeight = 300,
): Promise<string> {
  const img = new Image();
  const url = URL.createObjectURL(blob);
  try {
    img.src = url;
    await img.decode();

    const canvas = document.createElement("canvas");
    const scale = Math.min(
      1,
      maxWidth / img.naturalWidth,
      maxHeight / img.naturalHeight,
    );
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));

    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Failed to get canvas context");
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.7);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function inspectComic(file: File, addThumbnail: boolean, signal?: AbortSignal) {
  const archiveManager = new ArchiveManager();
  const close = () => archiveManager.cleanup();
  try {
    signal?.throwIfAborted();
    signal?.addEventListener("abort", close, { once: true });
    const pages = await archiveManager.openArchive(file);
    let thumbnail: string | undefined;

    if (addThumbnail) {
      try {
        const first = pages[0];
        await archiveManager.loadPage(first);
        if (first.blob) thumbnail = await createThumbnail(first.blob);
      } catch (error) {
        logger.warn("ComicProcessor", "Could not read the cover thumbnail", error);
      }
    }

    signal?.throwIfAborted();
    return {
      pages: pages.map(({ filename, index }) => ({ filename, index })),
      thumbnail,
    };
  } finally {
    signal?.removeEventListener("abort", close);
    close();
  }
}

function initialMetadata(
  item: FileSystemItem,
  pages: ComicBook["pages"],
  thumbnail = item.thumbnail,
): ComicBook {
  return {
    id: item.id,
    contentHash: item.contentHash,
    title: item.name.replace(/\.(cbz|zip|cbr|rar)$/i, ""),
    filename: item.name,
    pages,
    currentPage: 0,
    totalPages: pages.length,
    coverThumbnail: thumbnail,
  };
}

async function importFile(file: File) {
  const existingItem = await comicStorage.findDuplicate(file);
  if (existingItem) {
    const metadata = await comicStorage.getComicMetadata(existingItem.id);
    if (metadata?.totalPages && metadata.pages?.length) {
      return { comic: metadata, existing: true };
    }
  }

  const { pages, thumbnail } = await inspectComic(file, !existingItem);
  const item = existingItem ?? (await comicStorage.saveFile(file, { thumbnail }));
  const comic = await comicStorage.getOrCreateComicMetadata(
    initialMetadata(item, pages, thumbnail ?? item.thumbnail),
  );
  return { comic, existing: Boolean(existingItem) };
}

async function openComic(comic: ComicBook, file: File) {
  await comicStorage.updateLastAccessed(comic.id);
  setComic(comic, file);
  await goto(resolve("/reader"));
}

export async function openImportedComic(item: FileSystemItem): Promise<void> {
  const file = await comicStorage.getFile(item.id);
  if (!file) throw new Error("Comic data was not found in storage.");

  let comic = await comicStorage.getComicMetadata(item.id);
  if (!comic?.totalPages || !comic.pages?.length) {
    const { pages } = await inspectComic(file, false);
    comic = await comicStorage.getOrCreateComicMetadata(
      initialMetadata(item, pages),
    );
  }

  await openComic(comic, file);
}

async function importAndOpen(file: File, refreshLibrary: RefreshLibrary) {
  const { comic } = await importFile(file);
  await refreshLibrary();
  await openComic(comic, file);
}

async function runImport(message: string, work: () => Promise<void>) {
  if (importing) return;
  importing = true;
  clearError();
  setLoading(true, message);
  try {
    await work();
  } catch (error) {
    logger.error("ComicProcessor", "Import failed", error);
    const failure = error instanceof Error ? error.message : "Couldn't import the comic.";
    setError(failure);
    return failure;
  } finally {
    setDownloadProgress(null);
    setLoading(false);
    importing = false;
  }
}

export async function handleFile(file: File, refreshLibrary: RefreshLibrary) {
  return runImport("Processing archive…", () => importAndOpen(file, refreshLibrary));
}

export async function handleFiles(
  files: File[],
  refreshLibrary: RefreshLibrary,
  onProgress: (current: number, total: number) => void,
) {
  if (files.length < 2) {
    return files.length ? handleFile(files[0], refreshLibrary) : undefined;
  }

  return runImport("Importing comics…", async () => {
    const results: BatchImportResult[] = [];
    for (const [index, file] of files.entries()) {
      onProgress(index + 1, files.length);
      setLoading(true, "Importing comic " + (index + 1) + " of " + files.length + "…");
      try {
        const { existing } = await importFile(file);
        results.push({
          name: file.name,
          status: existing ? "already-in-library" : "imported",
        });
      } catch (error) {
        results.push({
          name: file.name,
          status: "failed",
          message: error instanceof Error ? error.message : "Couldn't import this file.",
        });
      }
    }

    try {
      await refreshLibrary();
    } finally {
      batchImportResults.set(results);
    }
  });
}

export async function handleUrlImport(
  url: string,
  refreshLibrary: RefreshLibrary,
) {
  return runImport("Downloading…", async () => {
    let response: Response;
    try {
      response = await fetch(url);
      if (!response.ok) {
        throw new Error("Request failed with status " + response.status);
      }
    } catch (error) {
      throw new Error(
        "Couldn't download from that link. The site may not allow direct downloads.",
        { cause: error },
      );
    }

    const declaredLength = Number(response.headers.get("Content-Length"));
    const total = declaredLength > 0 && Number.isFinite(declaredLength) ? declaredLength : null;
    const reader = response.body?.getReader();
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    let loaded = 0;
    try {
      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(Uint8Array.from(value));
          loaded += value.byteLength;
          setDownloadProgress({ loaded, total });
        }
      }
    } catch (error) {
      throw new Error("The download stopped before the file was complete.", {
        cause: error,
      });
    } finally {
      reader?.releaseLock();
    }

    const blob = reader ? new Blob(chunks) : await response.blob();
    const format = await detectArchiveType(blob);
    if (format === "unknown") {
      throw new Error("The download is not a CBZ, CBR, ZIP, or RAR archive.");
    }

    const filename = deriveDownloadFilename(
      response.url || url,
      response.headers.get("Content-Disposition"),
      format,
    );
    const type = format === "zip" ? "application/zip" : "application/vnd.rar";
    setDownloadProgress(null);
    setLoading(true, "Processing archive…");
    await importAndOpen(new File([blob], filename, { type }), refreshLibrary);
  });
}
