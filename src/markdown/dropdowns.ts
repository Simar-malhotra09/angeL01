import { maskCodeFences } from "./code-fences";

export interface DropdownBlock {
  openLine: number;
  closeLine: number;
  label: string;
}

interface OpenDropdown {
  openLine: number;
  label: string;
}

const OPEN_RE = /^(\s*)::>\s*(.+?)\s*$/;
const CLOSE_RE = /^\s*<::\s*$/;

export function findDropdownBlocks(doc: string): DropdownBlock[] {
  const lines = doc.split("\n");
  const maskedLines = maskCodeFences(doc).split("\n");
  const open: OpenDropdown[] = [];
  const blocks: DropdownBlock[] = [];

  for (let line = 0; line < maskedLines.length; line += 1) {
    const text = lines[line] ?? "";
    if (OPEN_RE.test(maskedLines[line] ?? "")) {
      const match = OPEN_RE.exec(text);
      if (match !== null && match[2] !== undefined) {
        open.push({ openLine: line, label: match[2] });
      }
      continue;
    }
    if (CLOSE_RE.test(maskedLines[line] ?? "")) {
      const parent = open.pop();
      if (parent !== undefined) {
        blocks.push({ ...parent, closeLine: line });
      }
    }
  }

  return blocks.sort((a, b) => a.openLine - b.openLine);
}
