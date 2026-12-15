// Applies correctness fixes to the pinned xterm-addon-webgl 0.16.0 bundle.
//
// The addon is not maintained separately from xterm 5.3.0 anymore, and its
// stock build has several atlas defects that show up as corrupted glyphs or
// drifting text on fractional DPR displays and Linux/Wayland GPU stacks. We
// pin the exact package version and fail loudly if the bundle shape changes,
// so an upgrade cannot silently drop these fixes.
//
// Fixes:
//  - no mipmap generation for the non-power-of-two atlas texture; explicit
//    LINEAR min/mag filters instead (glyph corruption on Wayland/ANGLE).
//  - round fractional device char metrics instead of floor/ceil (grid drift
//    under fractional scaling, e.g. WebKitGTK at 125%/150%).
//  - give multi-glyph atlas canvases one pixel of slack per glyph so
//    fractional advances do not clip the right edge.
//  - monotonic atlas-page versions and a per-renderer atlas layout version,
//    so page merges/clears invalidate every terminal sharing the atlas.
//  - clamp the texture upload loop to allocated texture units.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXPECTED_VERSION = "0.16.0";
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const addonDir = join(root, "node_modules", "xterm-addon-webgl");
const pkgPath = join(addonDir, "package.json");
const target = join(addonDir, "lib", "xterm-addon-webgl.js");

const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
if (pkg.version !== EXPECTED_VERSION) {
  throw new Error(
    `patch-xterm-webgl expects xterm-addon-webgl ${EXPECTED_VERSION}, found ${pkg.version}; review the upstream bundle and update scripts/patch-xterm-webgl.mjs`,
  );
}

let source = readFileSync(target, "utf8");
if (source.includes("__vertAtlasVersion")) {
  console.log("xterm-addon-webgl: already patched");
  process.exit(0);
}

const replacements = [
  [
    "mipmap generation",
    "e.generateMipmap(e.TEXTURE_2D),",
    "e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),",
  ],
  [
    "fractional char width rounding",
    "this.dimensions.device.char.width=Math.floor(this._charSizeService.width*this._devicePixelRatio)",
    "this.dimensions.device.char.width=Math.round(this._charSizeService.width*this._devicePixelRatio)",
  ],
  [
    "fractional char height rounding",
    "this.dimensions.device.char.height=Math.ceil(this._charSizeService.height*this._devicePixelRatio)",
    "this.dimensions.device.char.height=Math.round(this._charSizeService.height*this._devicePixelRatio)",
  ],
  [
    "multi-glyph atlas slack",
    "this._config.deviceCellWidth*Math.max(h.length,2)+4",
    "this._config.deviceCellWidth*Math.max(h.length,2)+4+h.length",
  ],
  [
    "initial atlas page version",
    "this.version=0,this.currentRow=",
    "this.version=__vertNextAtlasVersion(),this.currentRow=",
  ],
  [
    "cleared atlas page version",
    "this.fixedRows.length=0,this.version++}",
    "this.fixedRows.length=0,this.version=__vertNextAtlasVersion()}",
  ],
  [
    "glyph add atlas page version",
    "U.addGlyph(k),U.version++,k}",
    "U.addGlyph(k),U.version=__vertNextAtlasVersion(),k}",
  ],
  [
    "merged atlas page version",
    "n.version++;for(let e=r.length-1;",
    "n.version=__vertNextAtlasVersion();for(let e=r.length-1;",
  ],
  [
    "deleted atlas page version",
    "t.texturePage--;e.version++}}getRasterizedGlyphCombinedChar",
    "t.texturePage--;e.version=__vertNextAtlasVersion()}}getRasterizedGlyphCombinedChar",
  ],
  [
    "atlas merge layout invalidation",
    "this._requestClearModel=!0,this._onAddTextureAtlasCanvas.fire(n.canvas)}",
    "this._requestClearModel=!0,__vertAtlasLayoutChanged(),this._onAddTextureAtlasCanvas.fire(n.canvas)}",
  ],
  [
    "atlas clear layout invalidation",
    "this._didWarmUp=!1}}_createNewPage()",
    "this._didWarmUp=!1,__vertAtlasLayoutChanged()}}_createNewPage()",
  ],
  [
    "per-renderer atlas layout tracking",
    "beginFrame(){return!this._atlas||this._atlas.beginFrame()}",
    "beginFrame(){if(!this._atlas)return!0;const e=__vertAtlasLayout;return this._lastAtlasLayout!==e&&(this._lastAtlasLayout=e,!0)}",
  ],
  [
    "atlas set layout baseline",
    "setAtlas(e){this._atlas=e;for(const e of this._atlasTextures)e.version=-1}",
    "setAtlas(e){this._atlas=e,this._lastAtlasLayout=-1;for(const e of this._atlasTextures)e.version=-1}",
  ],
  [
    "texture upload loop clamp",
    "for(let e=0;e<this._atlas.pages.length;e++)this._atlas.pages[e].version!==this._atlasTextures[e].version&&this._bindAtlasPageTexture(t,this._atlas,e);",
    "for(let e=0;e<Math.min(this._atlas.pages.length,this._atlasTextures.length);e++)this._atlas.pages[e].version!==this._atlasTextures[e].version&&this._bindAtlasPageTexture(t,this._atlas,e);",
  ],
];

for (const [name, find, replace] of replacements) {
  const first = source.indexOf(find);
  if (first < 0) {
    throw new Error(
      `patch-xterm-webgl: pattern for ${name} not found in the pinned bundle`,
    );
  }
  if (source.indexOf(find, first + find.length) >= 0) {
    throw new Error(
      `patch-xterm-webgl: pattern for ${name} is not unique in the pinned bundle`,
    );
  }
  source = source.replace(find, replace);
}

const marker = '"use strict";';
const injectAt = source.indexOf(marker);
if (injectAt < 0) {
  throw new Error("patch-xterm-webgl: bundle marker not found");
}
const helpers =
  "var __vertAtlasVersion=0,__vertAtlasLayout=0;" +
  "function __vertNextAtlasVersion(){return++__vertAtlasVersion}" +
  "function __vertAtlasLayoutChanged(){return++__vertAtlasLayout}";
source =
  source.slice(0, injectAt + marker.length) +
  helpers +
  source.slice(injectAt + marker.length);

writeFileSync(target, source);
console.log("xterm-addon-webgl: applied correctness patches");
