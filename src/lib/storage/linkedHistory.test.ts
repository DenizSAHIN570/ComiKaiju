import { describe, expect, it } from "vitest";
import type { ComicBook, LinkedComic } from "../../types/comic.js";
import { linkedReadingHistory } from "./linkedHistory.js";

const catalog: LinkedComic[] = [
  {
    folderId: "root",
    path: "A/Issue.cbz",
    name: "Issue.cbz",
    size: 800,
    lastModified: 10,
  },
  {
    folderId: "root",
    path: "B/Issue.cbz",
    name: "Issue.cbz",
    size: 900,
    lastModified: 20,
  },
  { folderId: "root", path: "B/Unique.cbz", name: "Unique.cbz" },
];

function read(id: string, filename: string, time: number): ComicBook {
  return {
    id,
    filename,
    title: filename,
    currentPage: 3,
    totalPages: 10,
    pages: [],
    lastRead: new Date(time),
  };
}

describe("linked reading history", () => {
  it("keeps linked books in read order and recovers a legacy filename in the active catalog", () => {
    const linked: ComicBook = {
      ...read("local:first", "Issue.cbz", 50),
      linkedSource: {
        folderId: "root",
        path: "B/Issue.cbz",
        size: 900,
        lastModified: 20,
      },
    };
    const history = linkedReadingHistory(
      "root",
      catalog,
      [
        linked,
        read("local:legacy", "Unique.cbz", 70),
        read("local:ambiguous", "Issue.cbz", 100),
        read("imported-item", "Unique.cbz", 120),
      ],
      12,
    );

    expect(
      history.map(({ entry, metadata }) => [entry.path, metadata.currentPage]),
    ).toEqual([
      ["B/Unique.cbz", 3],
      ["B/Issue.cbz", 3],
    ]);
  });

  it("skips entries whose source folder or file revision changed", () => {
    const original = read("local:original", "Issue.cbz", 30);
    expect(
      linkedReadingHistory(
        "root",
        catalog,
        [
          {
            ...original,
            linkedSource: {
              folderId: "other",
              path: "B/Issue.cbz",
              size: 900,
              lastModified: 20,
            },
          },
          {
            ...original,
            linkedSource: {
              folderId: "root",
              path: "A/Issue.cbz",
              size: 800,
              lastModified: 11,
            },
          },
        ],
        12,
      ),
    ).toEqual([]);
  });
});
