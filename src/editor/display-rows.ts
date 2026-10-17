import type { MotionFn } from "@replit/codemirror-vim";

// j/k move one display (wrapped) row. The vim shim's pixel motion behind
// gj/gk gets lost around tall block widgets (image and typst preview
// blocks): it scans in half-text-height steps, and once every probe lands
// back on the widget anchor it walks past the viewport edge and returns a
// position on the far side of the document. So each probed step is checked
// here: a display row moves in the direction of travel and crosses at most
// one document line. A probe that fails either check falls back to one
// document line, which crosses a widget block in a single press.
export const moveByDisplayRows: MotionFn = (cm, head, motionArgs, vim) => {
  let goalCh = head.ch;
  if (vim.lastMotion === moveByDisplayRows) {
    goalCh = vim.lastHPos;
  } else {
    vim.lastHPos = goalCh;
    vim.lastHSPos = cm.charCoords(head, "div").left;
  }
  const dir = motionArgs.forward ? 1 : -1;
  const repeat = motionArgs.repeat + (motionArgs.repeatOffset ?? 0);
  let pos = head;
  for (let i = 0; i < repeat; i++) {
    const probed = cm.findPosV(pos, dir, "line", vim.lastHSPos);
    const dLine = probed.line - pos.line;
    const step = dLine === 0 ? probed.ch - pos.ch : dLine;
    if (step * dir > 0 && Math.abs(dLine) <= 1) {
      pos = probed;
      continue;
    }
    // Probe lost near a block widget, or already at the document edge.
    const line = pos.line + dir;
    if (line < cm.firstLine()) {
      return { line: cm.firstLine(), ch: 0 };
    }
    if (line > cm.lastLine()) {
      return { line: cm.lastLine(), ch: cm.getLine(cm.lastLine()).length };
    }
    pos = { line, ch: Math.min(goalCh, cm.getLine(line).length) };
  }
  return pos;
};
