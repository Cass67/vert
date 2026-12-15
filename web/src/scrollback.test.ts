import { expect, test } from "bun:test";
import type { Terminal } from "xterm";
import {
  collectScrollbacks,
  registerScrollbackPane,
  restoredScrollbackText,
  serializeScrollback,
} from "./scrollback";

function fakeTerm(lines: string[]): Terminal {
  const normal = {
    length: lines.length,
    getLine: (y: number) =>
      y >= 0 && y < lines.length
        ? { translateToString: () => lines[y] }
        : undefined,
  };
  return { buffer: { normal, alternate: normal } } as unknown as Terminal;
}

test("serializeScrollback trims trailing blank rows and keeps line breaks", () => {
  const term = fakeTerm(["one", "two  ", "", "prompt", "", ""]);
  expect(serializeScrollback(term)).toBe("one\ntwo  \n\nprompt");
});

test("serializeScrollback caps output by lines and keeps the tail", () => {
  const lines = Array.from({ length: 6000 }, (_, i) => `line ${i}`);
  const text = serializeScrollback(fakeTerm(lines));
  const kept = text.split("\n");
  expect(kept.length).toBeLessThanOrEqual(5000);
  expect(kept[kept.length - 1]).toBe("line 5999");
});

test("registry collects only requested live panes", () => {
  const term = fakeTerm(["hello"]);
  const off = registerScrollbackPane("pane-a", term);
  expect(collectScrollbacks(["pane-a", "pane-b"])).toEqual({
    "pane-a": "hello",
  });
  off();
  expect(collectScrollbacks(["pane-a"])).toEqual({});
});

test("restored text uses CRLF and ends on a fresh row", () => {
  expect(restoredScrollbackText("a\nb")).toBe("a\r\nb\r\n");
  expect(restoredScrollbackText("a\r\nb\r\n")).toBe("a\r\nb\r\n");
  expect(restoredScrollbackText("")).toBe("");
});
