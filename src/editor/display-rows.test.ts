import { describe, expect, test } from "bun:test";
import { moveByDisplayRows } from "./display-rows";

// findPosV results are scripted per step (they stand in for display rows);
// getLine/firstLine/lastLine describe the document lines used by the
// fallback when a probe is lost around a block widget.
function makeCM(lines: string[], probes: Array<{ line: number; ch: number }>) {
  return {
    firstLine: () => 0,
    lastLine: () => lines.length - 1,
    getLine: (line: number) => lines[line]!,
    findPosV: () => probes.shift()!,
    charCoords: () => ({ left: 0, top: 0, bottom: 0 }),
  };
}

function makeVim() {
  return { lastMotion: null, lastHPos: 0, lastHSPos: 0 } as any;
}

function move(
  cm: ReturnType<typeof makeCM>,
  head: { line: number; ch: number },
  forward: boolean,
  vim: ReturnType<typeof makeVim>,
  repeat = 1,
) {
  return moveByDisplayRows(
    cm as never,
    head,
    { forward, repeat },
    vim as never,
    {} as never,
  );
}

describe("moveByDisplayRows", () => {
  test("a good probe steps one display row inside a wrapped line", () => {
    const cm = makeCM(["one two three four five six"], [{ line: 0, ch: 12 }]);
    expect(move(cm, { line: 0, ch: 4 }, true, makeVim())).toEqual({
      line: 0,
      ch: 12,
    });
  });

  test("a good probe crosses into the next document line", () => {
    const cm = makeCM(["wrapped wrapped wrapped", "short"], [{ line: 1, ch: 5 }]);
    expect(move(cm, { line: 0, ch: 20 }, true, makeVim())).toEqual({
      line: 1,
      ch: 5,
    });
  });

  test("a probe stuck on a widget falls back one document line", () => {
    const cm = makeCM(["zero", "one", "two"], [{ line: 1, ch: 3 }]);
    expect(move(cm, { line: 1, ch: 3 }, true, makeVim())).toEqual({
      line: 2,
      ch: 3,
    });
  });

  test("a probe that teleports past a widget falls back one document line", () => {
    const cm = makeCM(["zero", "one", "two", "three"], [{ line: 0, ch: 0 }]);
    expect(move(cm, { line: 3, ch: 3 }, false, makeVim())).toEqual({
      line: 2,
      ch: 3,
    });
  });

  test("a lost probe does not swallow the remaining repeat", () => {
    const cm = makeCM(["zero", "one", "two"], [{ line: 0, ch: 2 }, { line: 2, ch: 0 }]);
    expect(move(cm, { line: 0, ch: 0 }, true, makeVim(), 2)).toEqual({
      line: 1,
      ch: 0,
    });
  });

  test("the goal column is kept across motion calls and clamped to the line", () => {
    const vim = makeVim();
    const cm = makeCM(["0123456789", "xy", "zzzzzzzzzz"], [{ line: 1, ch: 1 }]);
    move(cm, { line: 0, ch: 7 }, true, vim);
    vim.lastMotion = moveByDisplayRows;
    const cm2 = makeCM(["0123456789", "xy", "zzzzzzzzzz"], [{ line: 0, ch: 0 }]);
    expect(move(cm2, { line: 1, ch: 1 }, true, vim)).toEqual({
      line: 2,
      ch: 7,
    });
  });

  test("at the document edges it clamps to line start and end", () => {
    const cm = makeCM(["zero"], [{ line: 0, ch: 2 }]);
    expect(move(cm, { line: 0, ch: 0 }, false, makeVim())).toEqual({
      line: 0,
      ch: 0,
    });
    const cm2 = makeCM(["zero", "last line"], [{ line: 1, ch: 4 }]);
    expect(move(cm2, { line: 1, ch: 4 }, true, makeVim())).toEqual({
      line: 1,
      ch: 9,
    });
  });
});
