// Splits inside one tab. A tab holds a binary tree: a leaf is one shell, a
// node is two children side by side ("row") or one above the other ("col").
// Lifted from forge's terminalSplit.ts; persistence is the app's job here.

export type TerminalPane = { id: string };
export type SplitNode =
  | TerminalPane
  | {
      dir: "row" | "col";
      first: SplitNode;
      second: SplitNode;
      ratio: number;
    };

export type SplitDirection = "row" | "col";
export type SplitPath = readonly ("first" | "second")[];
export type AttachSide = "first" | "second";

export function isPane(node: SplitNode): node is TerminalPane {
  return "id" in node;
}

export function paneIDs(node: SplitNode): string[] {
  return isPane(node)
    ? [node.id]
    : [...paneIDs(node.first), ...paneIDs(node.second)];
}

// attachTree replaces the target leaf with a node holding it and an entire
// subtree on the requested side. This is tab merge: dropping one tab onto a
// pane moves all of its panes at once, keeping their shells.
export function attachTree(
  node: SplitNode,
  target: string,
  dir: SplitDirection,
  side: AttachSide,
  subtree: SplitNode,
): SplitNode {
  if (isPane(node)) {
    if (node.id !== target) return node;
    return side === "first"
      ? { dir, first: subtree, second: node, ratio: 0.5 }
      : { dir, first: node, second: subtree, ratio: 0.5 };
  }
  return {
    ...node,
    first: attachTree(node.first, target, dir, side, subtree),
    second: attachTree(node.second, target, dir, side, subtree),
  };
}

// attachPane replaces the target leaf with a node holding it and pane id on
// the requested side. This is the move primitive: id may be a brand-new pane
// (split) or an existing one being re-attached elsewhere (drag & drop).
export function attachPane(
  node: SplitNode,
  target: string,
  dir: SplitDirection,
  side: AttachSide,
  id: string,
): SplitNode {
  if (isPane(node)) {
    if (node.id !== target) return node;
    return side === "first"
      ? { dir, first: { id }, second: node, ratio: 0.5 }
      : { dir, first: node, second: { id }, ratio: 0.5 };
  }
  return {
    ...node,
    first: attachPane(node.first, target, dir, side, id),
    second: attachPane(node.second, target, dir, side, id),
  };
}

// splitPane replaces one leaf with a node holding it and a new shell. The new
// pane goes second, which is what "split right" and "split down" mean.
export function splitPane(
  node: SplitNode,
  target: string,
  dir: SplitDirection,
  newID: string,
): SplitNode {
  return attachPane(node, target, dir, "second", newID);
}

// closePane drops a leaf and collapses its parent onto the surviving sibling.
// Closing the last pane leaves it: the tab's own close is how you get rid of
// the tab.
export function closePane(node: SplitNode, target: string): SplitNode {
  if (isPane(node)) return node;
  if (isPane(node.first) && node.first.id === target) return node.second;
  if (isPane(node.second) && node.second.id === target) return node.first;
  return {
    ...node,
    first: closePane(node.first, target),
    second: closePane(node.second, target),
  };
}

// setRatio moves one divider. Panes are kept usable: neither side of a split
// can be squeezed past a tenth of the space.
export function setRatio(
  node: SplitNode,
  path: SplitPath,
  ratio: number,
): SplitNode {
  if (isPane(node)) return node;
  const clamped = Math.max(0.1, Math.min(0.9, ratio));
  if (path.length === 0) {
    return { ...node, ratio: clamped };
  }
  const [branch, ...rest] = path;
  return {
    ...node,
    [branch]: setRatio(node[branch], rest, ratio),
  };
}
