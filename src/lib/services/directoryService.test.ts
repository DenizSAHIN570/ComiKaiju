import { beforeEach, describe, expect, it, vi } from "vitest";
import { directoryService } from "./directoryService";

const { settings } = vi.hoisted(() => ({
  settings: new Map<string, unknown>(),
}));
vi.mock("../storage/comicStorage", () => ({
  comicStorage: {
    getSetting: async (key: string) => settings.get(key) ?? null,
    saveSetting: async (key: string, value: unknown) => {
      settings.set(key, value);
    },
  },
}));

interface DirectoryMock {
  kind: "directory";
  name: string;
  values(): AsyncIterableIterator<DirectoryMock | FileMock>;
}

function directory(
  name: string,
  ...entries: Array<DirectoryMock | FileMock>
): DirectoryMock {
  return {
    kind: "directory",
    name,
    async *values() {
      yield* entries;
    },
  } as const;
}

function file(name: string) {
  return {
    kind: "file",
    name,
    getFile: vi.fn(async () => new File([], name)),
  } as const;
}

type FileMock = ReturnType<typeof file>;

describe("linked folders", () => {
  beforeEach(() => settings.clear());

  it("lists nested archive paths lazily even when names are identical", async () => {
    const first = file("issue.cbz");
    const second = file("issue.cbz");
    const root = directory(
      "Comics",
      directory("A", directory("2023", directory("Series", first))),
      directory("B", second, file("notes.txt")),
    );

    const entries = await directoryService.listComics(
      root as unknown as FileSystemDirectoryHandle,
    );
    expect(entries.map((entry) => entry.path).sort()).toEqual([
      "A/2023/Series/issue.cbz",
      "B/issue.cbz",
    ]);
    expect(first.getFile).not.toHaveBeenCalled();
    expect(second.getFile).not.toHaveBeenCalled();

    const firstEntry = entries.find((entry) => entry.path.startsWith("A/"))!;
    await firstEntry.getFile();
    expect(first.getFile).toHaveBeenCalledOnce();
    expect(second.getFile).not.toHaveBeenCalled();
  });

  it("keeps session folder files in memory and stores only a reconnect label and identifier", async () => {
    const selected = new File(["comic bytes"], "Issue.cbr");
    Object.defineProperty(selected, "webkitRelativePath", {
      value: "Comics/Series/Issue.cbr",
    });

    await expect(
      directoryService.linkFileSelection([selected, selected]),
    ).resolves.toBe(true);
    expect(settings.get("comics-folder")).toEqual({
      kind: "selection",
      name: "Comics",
      id: expect.any(String),
      selectionId: expect.any(String),
    });

    const linked = await directoryService.getFolder();
    expect(linked?.kind).toBe("selection");
    if (linked?.kind !== "selection")
      throw new Error("Expected a session folder");
    expect(linked.files?.map((entry) => entry.path)).toEqual([
      "Series/Issue.cbr",
    ]);
    await expect(linked.files?.[0].getFile()).resolves.toBe(selected);
  });

  it("reuses the folder catalog on reselection and replaces its live file references", async () => {
    const first = new File(["first"], "Issue.cbz");
    const second = new File(["second"], "Issue.cbz");
    for (const selected of [first, second]) {
      Object.defineProperty(selected, "webkitRelativePath", {
        value: "Comics/Series/Issue.cbz",
      });
    }

    await directoryService.linkFileSelection([first]);
    const previous = await directoryService.getFolder();
    await directoryService.linkFileSelection([second]);
    const linked = await directoryService.getFolder();

    expect(linked?.id).toBe(previous?.id);
    if (linked?.kind !== "selection") throw new Error("Expected a session folder");
    await expect(linked.files?.[0].getFile()).resolves.toBe(second);
  });

  it("catalogs archive entries from every batch of a dropped folder", async () => {
    const cover = new File(["archive"], "Issue.cbz");
    const archive = {
      name: cover.name,
      isFile: true,
      isDirectory: false,
      file: (resolve: (file: File) => void) => resolve(cover),
    };
    const plan = [[{ name: "README.txt", isFile: true }], [archive], []];
    const root = {
      name: "Comics",
      createReader: () => ({
        readEntries: (resolve: (entries: unknown[]) => void) => resolve(plan.shift() ?? []),
      }),
    };

    await directoryService.linkDroppedFolder(root as unknown as FileSystemDirectoryEntry);
    const linked = await directoryService.getFolder();
    if (linked?.kind !== "selection") throw new Error("Expected a dropped session folder");
    expect(linked.files?.map((entry) => entry.path)).toEqual(["Issue.cbz"]);
    await expect(linked.files?.[0].getFile()).resolves.toBe(cover);
  });
});
