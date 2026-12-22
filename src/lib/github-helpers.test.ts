import { describe, expect, it } from "vitest";
import {
  parseDiffValidLines,
  parseLinkHeader,
  repoSlugFromUrl,
  snapToValidLine,
} from "@/lib/github";

describe("repoSlugFromUrl", () => {
  it("extracts owner/repo from a repository_url", () => {
    expect(repoSlugFromUrl("https://api.github.com/repos/octocat/hello-world")).toBe(
      "octocat/hello-world",
    );
  });

  it("returns null for non-repo URLs", () => {
    expect(repoSlugFromUrl("https://api.github.com/user")).toBeNull();
    expect(repoSlugFromUrl("")).toBeNull();
    expect(repoSlugFromUrl("https://api.github.com/repos/only-owner")).toBeNull();
  });
});

describe("parseLinkHeader", () => {
  it("parses next and last page numbers", () => {
    const header =
      '<https://api.github.com/repos/o/r/pulls?page=2>; rel="next", ' +
      '<https://api.github.com/repos/o/r/pulls?page=5>; rel="last"';
    expect(parseLinkHeader(header)).toEqual({ next: 2, last: 5 });
  });

  it("returns an empty object for an empty header", () => {
    expect(parseLinkHeader("")).toEqual({});
  });

  it("ignores malformed parts", () => {
    const header = 'garbage, <https://x.com?page=3>; rel="next", not-a-link';
    expect(parseLinkHeader(header)).toEqual({ next: 3 });
  });

  it("handles page numbers not in the first query position", () => {
    const header = '<https://api.github.com/repos/o/r/pulls?state=open&page=7&per_page=10>; rel="last"';
    expect(parseLinkHeader(header)).toEqual({ last: 7 });
  });
});

describe("parseDiffValidLines", () => {
  const diff = [
    "diff --git a/src/a.ts b/src/a.ts",
    "@@ -1,2 +1,3 @@",
    " context line",
    "-removed line",
    "+added line",
    "diff --git a/src/b.ts b/src/b.ts",
    "@@ -10,2 +10,2 @@",
    " context",
    "+new in b",
  ].join("\n");

  it("maps each file to its right-side line numbers", () => {
    const map = parseDiffValidLines(diff);
    // hunk starts at +1: context -> 1, removed (skipped), added -> 2
    expect(map.get("src/a.ts")).toEqual(new Set([1, 2]));
    expect(map.get("src/b.ts")).toEqual(new Set([10, 11]));
  });

  it("does not advance the right counter for deleted lines", () => {
    const map = parseDiffValidLines(["diff --git a/f b/f", "@@ -1,3 +1,1 @@", "-a", "-b", "-c", "+x"].join("\n"));
    expect(map.get("f")).toEqual(new Set([1]));
  });

  it("returns an empty map for a diff without files", () => {
    expect(parseDiffValidLines("no diff here")).toEqual(new Map());
  });

  it("handles multiple hunks in the same file", () => {
    const map = parseDiffValidLines(
      ["diff --git a/f b/f", "@@ -1,1 +1,1 @@", " ctx", "@@ -20,1 +20,1 @@", " ctx"].join("\n"),
    );
    expect(map.get("f")).toEqual(new Set([1, 20]));
  });
});

describe("snapToValidLine", () => {
  it("returns the target when it is valid", () => {
    expect(snapToValidLine(5, new Set([1, 5, 9]))).toBe(5);
  });

  it("returns the closest valid line (first-seen wins on ties)", () => {
    expect(snapToValidLine(6, new Set([1, 5, 9]))).toBe(5);
    expect(snapToValidLine(8, new Set([1, 5, 9]))).toBe(9);
    // 7 is equidistant from 5 and 9; iteration order picks 5 first
    expect(snapToValidLine(7, new Set([1, 5, 9]))).toBe(5);
  });

  it("returns undefined for an empty set", () => {
    expect(snapToValidLine(3, new Set())).toBeUndefined();
  });
});
