import { expect, test } from "bun:test";
import {
  attachPane,
  attachTree,
  closePane,
  isPane,
  paneIDs,
  setRatio,
  splitPane,
  type SplitNode,
} from "./split";

test("split replaces the target leaf and keeps the old pane first", () => {
  const root: SplitNode = { id: "a" };
  const split = splitPane(root, "a", "row", "b");
  expect(paneIDs(split)).toEqual(["a", "b"]);
  expect(isPane(split)).toBe(false);
});

test("split only touches the targeted leaf", () => {
  let root: SplitNode = { id: "a" };
  root = splitPane(root, "a", "row", "b");
  root = splitPane(root, "b", "col", "c");
  expect(paneIDs(root)).toEqual(["a", "b", "c"]);
});

test("close collapses the parent onto the survivor", () => {
  let root: SplitNode = { id: "a" };
  root = splitPane(root, "a", "row", "b");
  root = closePane(root, "b");
  expect(paneIDs(root)).toEqual(["a"]);
  expect(isPane(root)).toBe(true);
});

test("closing the last pane leaves it", () => {
  const root: SplitNode = { id: "a" };
  expect(paneIDs(closePane(root, "a"))).toEqual(["a"]);
});

test("ratios clamp to a usable range", () => {
  let root: SplitNode = { id: "a" };
  root = splitPane(root, "a", "row", "b");
  const squeezed = setRatio(root, [], 0.01);
  expect(isPane(squeezed) ? 0 : squeezed.ratio).toBe(0.1);
  const stretched = setRatio(root, [], 0.99);
  expect(isPane(stretched) ? 0 : stretched.ratio).toBe(0.9);
});

test("attach on the first side puts the moved pane left/top", () => {
  const root: SplitNode = { id: "a" };
  const attached = attachPane(root, "a", "row", "first", "b");
  expect(paneIDs(attached)).toEqual(["b", "a"]);
  const below = attachPane(root, "a", "col", "first", "c");
  expect(paneIDs(below)).toEqual(["c", "a"]);
});

test("a move is close + attach, preserving the other panes", () => {
  // [ a | b ]  with b split down into c:  move a to the right of c.
  let root: SplitNode = { id: "a" };
  root = splitPane(root, "a", "row", "b");
  root = splitPane(root, "b", "col", "c");
  expect(paneIDs(root)).toEqual(["a", "b", "c"]);
  const removed = closePane(root, "a");
  const moved = attachPane(removed, "c", "row", "second", "a");
  expect(paneIDs(moved)).toEqual(["b", "c", "a"]);
});

test("attachTree merges a whole subtree at the target leaf", () => {
  // dst: [a | b], src subtree: {col, c, d} dropped right of a.
  const dst: SplitNode = {
    dir: "row",
    first: { id: "a" },
    second: { id: "b" },
    ratio: 0.5,
  };
  const src: SplitNode = {
    dir: "col",
    first: { id: "c" },
    second: { id: "d" },
    ratio: 0.5,
  };
  const merged = attachTree(dst, "a", "row", "second", src);
  expect(paneIDs(merged)).toEqual(["a", "c", "d", "b"]);
  // Dropping on a leaf that is not the target leaves the tree alone.
  expect(paneIDs(attachTree(dst, "zz", "row", "second", src))).toEqual([
    "a",
    "b",
  ]);
});

test("double-click equalize is just setRatio to a half", () => {
  let root: SplitNode = { id: "a" };
  root = splitPane(root, "a", "row", "b");
  root = setRatio(root, [], 0.1);
  const equal = setRatio(root, [], 0.5);
  expect(isPane(equal) ? 0 : equal.ratio).toBe(0.5);
});
