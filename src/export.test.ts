import { expect, test } from "bun:test";
import { buildHtmlDocument } from "./export";

const html = buildHtmlDocument(
  "My Doc",
  "<p>hi</p>",
  "",
  "# hi",
  ".typst-test { color: red; }",
);

test("styles include a lightbox overlay and zoom cursors", () => {
  expect(html).toContain(".x-lightbox");
  expect(html).toContain(".x-lightbox.open");
  expect(html).toContain("cursor: zoom-in");
});

test("script wires click-to-zoom for images and block typst MathML", () => {
  expect(html).toContain(".x-image-block img, .typst-display math, .typst-doc math");
  expect(html).toContain("getBoundingClientRect");
  expect(html).toContain("naturalWidth");
});

test("zoom clone is deep so MathML children render in the popup", () => {
  expect(html).toContain("cloneNode(true)");
});

test("Typst MathML styles are included in the standalone export", () => {
  expect(html).toContain(".typst-test { color: red; }");
});

test("clicking away or pressing escape closes the zoom", () => {
  expect(html).toContain('event.key === "Escape"');
  expect(html).toContain("closeZoom");
});

test("copy-all-text button still works alongside the zoom script", () => {
  expect(html).toContain('id="x-copy-btn"');
  expect(html).toContain("clipboard.writeText");
});
