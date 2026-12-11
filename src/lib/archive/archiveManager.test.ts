import { afterEach, describe, expect, it, vi } from "vitest";
import ArchiveManager, { detectArchiveType } from "./archiveManager";

const archive = vi.hoisted(() => ({
  init: vi.fn(),
  open: vi.fn(),
}));

vi.mock("libarchive.js", () => ({ Archive: archive }));

class TestWorker extends EventTarget {
  terminate = vi.fn();
}

function makeFile(bytes = [0x50, 0x4b, 0x03, 0x04]) {
  return new File([Uint8Array.from(bytes)], "comic");
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("archive worker lifecycle", () => {
  it("rejects an open if the worker fails before reporting readiness", async () => {
    const worker = new TestWorker();
    vi.stubGlobal("Worker", class { constructor() { return worker; } });
    archive.open.mockImplementation(async () => {
      const request = archive.init.mock.lastCall?.[0].getWorker();
      queueMicrotask(() => request.dispatchEvent(new Event("error")));
      return new Promise(() => {});
    });

    await expect(new ArchiveManager().openArchive(makeFile())).rejects.toThrow(
      "could not start",
    );
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("closes a loaded archive and rejects extraction still in progress", async () => {
    const service = new ArchiveManager();
    const close = vi.fn().mockResolvedValue(undefined);
    const extract = vi.fn(() => new Promise(() => {}));
    archive.open.mockResolvedValue({
      close,
      getFilesObject: async () => ({ "page1.png": { extract } }),
    });

    const [page] = await service.openArchive(makeFile());
    const pending = service.loadPage(page);
    await Promise.resolve();

    const rejected = expect(pending).rejects.toThrow("archive was closed");
    service.cleanup();
    await rejected;
    expect(close).toHaveBeenCalledOnce();
  });
});

describe("archive format detection", () => {
  it("recognizes extensionless archives and rejects other response bodies", async () => {
    await expect(detectArchiveType(makeFile())).resolves.toBe("zip");
    const rar = makeFile([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]);
    await expect(detectArchiveType(rar)).resolves.toBe("rar");
    await expect(detectArchiveType(new Blob(["<html>"]))).resolves.toBe("unknown");
  });
});
