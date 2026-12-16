import { describe, expect, test } from "bun:test";
function flattenSelection(text: String): String {
  text = text.split("\n").join("");
  return text;
}

describe("test", () => {
  test("flattens newlines", () => {
    expect(flattenSelection("a\nb\nc").toString()).toBe("abc");
  });
});
