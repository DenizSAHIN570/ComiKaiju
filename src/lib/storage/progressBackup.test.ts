import { describe, expect, it } from "vitest";
import {
  formatProgressBackup,
  parseProgressBackup,
  readingTimestamp,
} from "./progressBackup";

const entry = {
  contentHash: "ab".repeat(32),
  currentPage: 4,
  totalPages: 10,
  lastRead: 1_700_000_000_000,
};

describe("reading progress backups", () => {
  it("round-trips page one and keeps the most recent entry for identical archive bytes", () => {
    const latest = {
      ...entry,
      currentPage: 0,
      lastRead: entry.lastRead + 1_000,
    };
    expect(
      parseProgressBackup(formatProgressBackup([entry, latest, entry])),
    ).toEqual([latest]);
  });

  it("rejects unknown versions, out-of-range pages, and content references that are not hashes", () => {
    expect(() =>
      parseProgressBackup(JSON.stringify({ version: 2, comics: [entry] })),
    ).toThrow();
    expect(() =>
      parseProgressBackup(
        formatProgressBackup([{ ...entry, currentPage: 10 }]),
      ),
    ).toThrow();
    expect(() =>
      parseProgressBackup(
        formatProgressBackup([{ ...entry, contentHash: "../archive" }]),
      ),
    ).toThrow();
  });

  it("normalizes Date objects and ISO strings from existing reading history", () => {
    const date = new Date(entry.lastRead);
    expect(readingTimestamp(date)).toBe(entry.lastRead);
    expect(readingTimestamp(date.toISOString())).toBe(entry.lastRead);
    expect(readingTimestamp("unknown")).toBeNull();
  });
});
