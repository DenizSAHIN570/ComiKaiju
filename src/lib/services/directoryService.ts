import { comicStorage } from "../storage/comicStorage";
import { logger } from "./logger";

const SETTING_KEY = "comics-folder";
const ARCHIVE_EXTENSION = /\.(cbz|cbr|zip|rar)$/i;

export interface DirectoryFile {
  name: string;
  path: string;
  getFile(): Promise<File>;
}

type PersistentFolder = {
  kind: "persistent";
  id: string;
  name: string;
  handle: FileSystemDirectoryHandle;
};
type SelectionSetting = { kind: "selection"; name: string; id: string; selectionId?: string };
type FolderSetting =
  | (Omit<PersistentFolder, "id"> & { id?: string })
  | SelectionSetting
  | FileSystemDirectoryHandle;
export type LinkedFolder =
  PersistentFolder | (SelectionSetting & { files: DirectoryFile[] | null });

class DirectoryService {
  private selection: (SelectionSetting & { files: DirectoryFile[] }) | null =
    null;

  get supportsPersistentFolder(): boolean {
    return (
      typeof window !== "undefined" &&
      typeof window.showDirectoryPicker === "function"
    );
  }

  get supportsFolderSelection(): boolean {
    return (
      typeof document !== "undefined" &&
      "webkitdirectory" in document.createElement("input")
    );
  }

  get supportsFolderDrop(): boolean {
    return typeof DataTransferItem !== "undefined" &&
      typeof DataTransferItem.prototype.webkitGetAsEntry === "function";
  }

  async openComicsFolder(): Promise<FileSystemDirectoryHandle | null> {
    if (!this.supportsPersistentFolder)
      throw new Error("This browser cannot keep a folder connected.");
    try {
      const handle = await window.showDirectoryPicker({
        id: "comic-library",
        mode: "read",
      });
      const previous = await this.getFolder();
      const sameFolder = previous?.kind === "persistent"
        ? await handle.isSameEntry(previous.handle).catch(() => false)
        : previous?.name === handle.name;
      await comicStorage.saveSetting(SETTING_KEY, {
        kind: "persistent",
        id: sameFolder && previous ? previous.id : crypto.randomUUID(),
        name: handle.name,
        handle,
      });
      this.selection = null;
      return handle;
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError")
        return null;
      throw error;
    }
  }

  async linkFileSelection(files: FileList | readonly File[], expectedFolderId?: string): Promise<boolean> {
    if (files.length === 0) return false;
    const name = files[0].webkitRelativePath.split("/")[0] || "Selected folder";
    const entries = new Map<string, DirectoryFile>();

    for (const file of files) {
      if (!ARCHIVE_EXTENSION.test(file.name)) continue;
      const parts = file.webkitRelativePath.split("/");
      const path = parts.length > 1 ? parts.slice(1).join("/") : file.name;
      entries.set(path, { name: file.name, path, getFile: async () => file });
    }

    return this.saveSelection(name, [...entries.values()], expectedFolderId);
  }

  async linkDroppedFolder(root: FileSystemDirectoryEntry): Promise<void> {
    const files: DirectoryFile[] = [];
    const directories = [{ entry: root, path: "" }];
    for (const directory of directories) {
      const reader = directory.entry.createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (batch.length === 0) break;
        for (const entry of batch) {
          const path = directory.path + entry.name;
          if (entry.isDirectory) {
            directories.push({ entry: entry as FileSystemDirectoryEntry, path: path + "/" });
          } else if (entry.isFile && ARCHIVE_EXTENSION.test(entry.name)) {
            const fileEntry = entry as FileSystemFileEntry;
            files.push({
              name: entry.name,
              path,
              getFile: () => new Promise<File>((resolve, reject) => fileEntry.file(resolve, reject)),
            });
          }
        }
      }
    }
    await this.saveSelection(root.name, files);
  }

  private async saveSelection(name: string, files: DirectoryFile[], expectedFolderId?: string): Promise<boolean> {
    const previous = await this.getFolder();
    if (expectedFolderId && (previous?.id !== expectedFolderId || previous.name !== name)) return false;
    const setting = {
      kind: "selection",
      name,
      id: previous?.name === name ? previous.id : crypto.randomUUID(),
      selectionId: crypto.randomUUID(),
    } satisfies SelectionSetting;
    await comicStorage.saveSetting(SETTING_KEY, setting);
    this.selection = { ...setting, files };
    return true;
  }

  async getFolder(): Promise<LinkedFolder | null> {
    const saved = await comicStorage.getSetting<FolderSetting>(SETTING_KEY);
    if (!saved) return null;
    if (saved.kind === "directory") {
      return { kind: "persistent", id: "legacy:" + saved.name, name: saved.name, handle: saved };
    }
    if (saved.kind === "persistent") return { ...saved, id: saved.id ?? "legacy:" + saved.name };
    const selection = this.selection;
    return {
      ...saved,
      files: selection && selection.id === saved.id && selection.selectionId === saved.selectionId
        ? selection.files
        : null,
    };
  }

  async getStoredFolder(): Promise<FileSystemDirectoryHandle | null> {
    const folder = await this.getFolder();
    return folder?.kind === "persistent" ? folder.handle : null;
  }

  async getComicFile(folder: LinkedFolder, path: string): Promise<File | null> {
    if (folder.kind === "selection") {
      const entry = folder.files?.find((file) => file.path === path);
      return entry ? entry.getFile() : null;
    }
    const parts = path.split("/");
    const filename = parts.pop();
    if (!filename) return null;
    let directory = folder.handle;
    try {
      for (const part of parts) directory = await directory.getDirectoryHandle(part);
      return await (await directory.getFileHandle(filename)).getFile();
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return null;
      throw error;
    }
  }

  async hasPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
    // Origin-private directory handles can be listed without a permission prompt.
    if (typeof handle.queryPermission !== "function") return true;
    return (await handle.queryPermission({ mode: "read" })) === "granted";
  }

  async requestPermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
    try {
      if (typeof handle.requestPermission !== "function")
        return this.hasPermission(handle);
      return (await handle.requestPermission({ mode: "read" })) === "granted";
    } catch (error) {
      logger.warn("DirectoryService", "Failed to request permission", error);
      return false;
    }
  }

  async listComics(
    root: FileSystemDirectoryHandle,
    signal?: AbortSignal,
  ): Promise<DirectoryFile[]> {
    const comics: DirectoryFile[] = [];
    const directories = [{ handle: root, path: "" }];

    for (const directory of directories) {
      signal?.throwIfAborted();
      for await (const entry of directory.handle.values()) {
        signal?.throwIfAborted();
        const path = directory.path + entry.name;
        if (entry.kind === "directory") {
          directories.push({
            handle: entry as FileSystemDirectoryHandle,
            path: path + "/",
          });
        } else if (ARCHIVE_EXTENSION.test(entry.name)) {
          const fileHandle = entry as FileSystemFileHandle;
          comics.push({
            name: entry.name,
            path,
            getFile: () => fileHandle.getFile(),
          });
        }
      }
    }

    return comics;
  }
}

export const directoryService = new DirectoryService();
