export interface ReadingProgressEntry {
  contentHash: string;
  currentPage: number;
  totalPages: number;
  lastRead: number;
}

interface ReadingProgressBackup {
  version: 1;
  comics: ReadingProgressEntry[];
}

export function readingTimestamp(value: unknown): number | null {
  const timestamp =
    value instanceof Date
      ? value.getTime()
      : typeof value === "string"
        ? Date.parse(value)
        : value;
  return typeof timestamp === "number" &&
    Number.isSafeInteger(timestamp) &&
    timestamp >= 0 &&
    timestamp <= 8.64e15
    ? timestamp
    : null;
}

function parseEntry(value: unknown): ReadingProgressEntry {
  if (typeof value !== "object" || value === null) {
    throw new Error("The progress backup contains an invalid comic entry.");
  }

  const { contentHash, currentPage, totalPages, lastRead } =
    value as Partial<ReadingProgressEntry>;
  if (
    typeof contentHash !== "string" ||
    !/^[0-9a-f]{64}$/.test(contentHash) ||
    typeof currentPage !== "number" ||
    typeof totalPages !== "number" ||
    !Number.isSafeInteger(currentPage) ||
    !Number.isSafeInteger(totalPages) ||
    currentPage < 0 ||
    currentPage >= totalPages ||
    typeof lastRead !== "number" ||
    readingTimestamp(lastRead) === null
  ) {
    throw new Error("The progress backup contains an invalid comic entry.");
  }

  return { contentHash, currentPage, totalPages, lastRead };
}

export function latestProgress(
  entries: ReadingProgressEntry[],
): Map<string, ReadingProgressEntry> {
  const latest = new Map<string, ReadingProgressEntry>();
  for (const entry of entries) {
    const previous = latest.get(entry.contentHash);
    if (!previous || entry.lastRead > previous.lastRead) {
      latest.set(entry.contentHash, entry);
    }
  }
  return latest;
}

export function parseProgressBackup(source: string): ReadingProgressEntry[] {
  const backup = JSON.parse(source) as Partial<ReadingProgressBackup> | null;
  if (backup?.version !== 1 || !Array.isArray(backup.comics)) {
    throw new Error("The file is not a supported reading progress backup.");
  }
  return [...latestProgress(backup.comics.map(parseEntry)).values()];
}

export function formatProgressBackup(entries: ReadingProgressEntry[]): string {
  const backup: ReadingProgressBackup = { version: 1, comics: entries };
  return JSON.stringify(backup, null, 2);
}
