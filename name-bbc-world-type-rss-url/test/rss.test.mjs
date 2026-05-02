import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { parseFeed, stripHtml } from "../src/rss.mjs";

test("parseFeed extracts normalized RSS items", async () => {
  const xml = await readFile(new URL("./fixtures/sample-rss.xml", import.meta.url), "utf8");
  const items = parseFeed(xml, { id: "sample", name: "Sample" });

  assert.equal(items.length, 2);
  assert.equal(items[0].title, "First & Important Story");
  assert.equal(items[0].description, "A short summary with HTML.");
  assert.equal(items[0].link, "https://example.com/first");
  assert.equal(items[0].sourceId, "sample");
  assert.equal(items[0].imageUrl, "https://example.com/first.jpg");
});

test("stripHtml decodes entities and removes markup", () => {
  assert.equal(stripHtml("<p>Tom &amp; Jerry</p>"), "Tom & Jerry");
});
