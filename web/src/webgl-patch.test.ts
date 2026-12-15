import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

test("xterm webgl addon bundle carries the correctness patches", () => {
  const source = readFileSync(
    new URL(
      "../node_modules/xterm-addon-webgl/lib/xterm-addon-webgl.js",
      import.meta.url,
    ),
    "utf8",
  );
  expect(source).toContain("__vertAtlasVersion");
  expect(source).toContain("__vertAtlasLayoutChanged");
  expect(source).toContain("e.TEXTURE_MIN_FILTER,e.LINEAR");
  expect(source).toContain("Math.round(this._charSizeService.width");
  expect(source).not.toContain("e.generateMipmap(e.TEXTURE_2D)");
});
