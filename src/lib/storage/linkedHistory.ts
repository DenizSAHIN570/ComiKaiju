import type { ComicBook, LinkedComic } from "../../types/comic.js";
import { readingTimestamp } from "./progressBackup.js";

export function linkedReadingHistory(
  folderId: string,
  catalog: LinkedComic[],
  metadata: ComicBook[],
  limit: number,
) {
  const byPath = new Map(catalog.map((comic) => [comic.path, comic]));
  const byName = new Map<string, LinkedComic | null>();
  for (const comic of catalog) {
    byName.set(comic.name, byName.has(comic.name) ? null : comic);
  }

  const history = metadata
    .flatMap((comic) => {
      const timestamp = readingTimestamp(comic.lastRead);
      return comic.id.startsWith("local:") && timestamp !== null
        ? [{ comic, timestamp }]
        : [];
    })
    .sort((a, b) => b.timestamp - a.timestamp);
  const seen = new Set<string>();

  return history
    .flatMap(({ comic, timestamp }) => {
      const source = comic.linkedSource;
      const entry = source
        ? byPath.get(source.path)
        : byName.get(comic.filename);
      if (!entry || seen.has(entry.path)) return [];
      if (
        source &&
        (source.folderId !== folderId ||
          (entry.size !== undefined && entry.size !== source.size) ||
          (entry.lastModified !== undefined &&
            entry.lastModified !== source.lastModified))
      ) {
        return [];
      }
      seen.add(entry.path);
      return [{ entry, metadata: { ...comic, lastRead: new Date(timestamp) } }];
    })
    .slice(0, limit);
}
