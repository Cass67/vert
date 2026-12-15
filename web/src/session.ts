// The tab model and its conversation with the session file on disk. Tree
// leaves are pane IDs in memory but indices into cwds/scrollbacks in the saved
// file, so restore can hand every pane a fresh id and never collide with tabs
// created later.
import { isPane, paneIDs, type SplitNode } from "./split";

export type Tab = {
  id: string;
  name: string;
  renamed: boolean;
  color: string;
  tree: SplitNode;
  dirs: Record<string, string>;
  // Initial scrollback text captured from the previous session, keyed by
  // pane id. It is written into the fresh xterm buffer on mount and then the
  // live buffer (which includes it) is collected again on the next save.
  scrollback: Record<string, string>;
  zoom: string | null;
};

let tabCounter = 0;
let paneCounter = 0;

// Every window in the process runs its own copy of this module, so both would
// mint "t1:p1" and share one PTY. Namespace ids by the window id Go puts in
// the URL; the settings window has none.
const windowID =
  typeof window === "undefined"
    ? ""
    : (new URLSearchParams(window.location.search).get("w") ?? "");
const idPrefix = windowID ? `w${windowID}:` : "";

export function newPaneID(tabID: string): string {
  return `${idPrefix}${tabID}:p${++paneCounter}`;
}

export function newTabID(): string {
  return `${idPrefix}t${++tabCounter}`;
}

export function makeTab(cwd = ""): Tab {
  const id = newTabID();
  const pane = newPaneID(id);
  return {
    id,
    name: "shell",
    renamed: false,
    color: "",
    dirs: { [pane]: cwd },
    scrollback: {},
    tree: { id: pane },
    zoom: null,
  };
}

export type SavedNode =
  | number
  | { dir: "row" | "col"; first: SavedNode; second: SavedNode; ratio: number };

export type SavedTab = {
  name: string;
  renamed: boolean;
  color: string;
  tree: SavedNode;
  cwds: string[];
  // Optional for sessions written before scrollback restore existed.
  scrollbacks?: string[];
  active_pane: number;
};

export type SavedLayout = {
  version: number;
  active_tab: number;
  tabs: SavedTab[];
};

// What Save sends: Go fills in cwds from the live shell processes and keeps
// scrollbacks aligned with pane_ids.
export type SaveTab = Omit<SavedTab, "cwds"> & { pane_ids: string[] };
export type SaveLayout = {
  version: number;
  active_tab: number;
  tabs: SaveTab[];
};

export function buildLayout(
  tabs: Tab[],
  active: string,
  activePanes: Record<string, string>,
  scrollbacks: Record<string, string> = {},
): SaveLayout {
  const convert = (node: SplitNode, index: Map<string, number>): SavedNode =>
    isPane(node)
      ? (index.get(node.id) ?? 0)
      : {
          dir: node.dir,
          first: convert(node.first, index),
          second: convert(node.second, index),
          ratio: node.ratio,
        };
  return {
    version: 1,
    active_tab: Math.max(
      0,
      tabs.findIndex((t) => t.id === active),
    ),
    tabs: tabs.map((tab) => {
      const ids = paneIDs(tab.tree);
      const index = new Map(ids.map((id, i) => [id, i]));
      return {
        name: tab.name,
        renamed: tab.renamed,
        color: tab.color,
        tree: convert(tab.tree, index),
        pane_ids: ids,
        scrollbacks: ids.map((id) => scrollbacks[id] ?? ""),
        active_pane: Math.max(0, ids.indexOf(activePanes[tab.id] ?? ids[0])),
      };
    }),
  };
}

function isSavedNode(value: unknown): value is SavedNode {
  if (typeof value === "number") return Number.isInteger(value) && value >= 0;
  if (value && typeof value === "object") {
    const node = value as Record<string, unknown>;
    return (
      (node.dir === "row" || node.dir === "col") &&
      isSavedNode(node.first) &&
      isSavedNode(node.second) &&
      typeof node.ratio === "number"
    );
  }
  return false;
}

export type Restored = {
  tabs: Tab[];
  active: string;
  activePanes: Record<string, string>;
};

// rebuildLayout turns a loaded file back into live tabs, or returns null for
// anything malformed so the app can fall back to a fresh tab.
export function rebuildLayout(layout: SavedLayout | null): Restored | null {
  if (
    !layout ||
    layout.version !== 1 ||
    !Array.isArray(layout.tabs) ||
    layout.tabs.length === 0
  ) {
    return null;
  }
  try {
    const tabs: Tab[] = [];
    const activePanes: Record<string, string> = {};
    for (const saved of layout.tabs) {
      if (
        typeof saved?.name !== "string" ||
        !Array.isArray(saved.cwds) ||
        saved.cwds.length === 0 ||
        !isSavedNode(saved.tree)
      ) {
        return null;
      }
      const tabID = newTabID();
      const ids = saved.cwds.map(() => newPaneID(tabID));
      const dirs: Record<string, string> = {};
      const scrollback: Record<string, string> = {};
      const savedScrollbacks = Array.isArray(saved.scrollbacks)
        ? saved.scrollbacks
        : [];
      ids.forEach((id, i) => {
        dirs[id] = typeof saved.cwds[i] === "string" ? saved.cwds[i] : "";
        const text = savedScrollbacks[i];
        if (typeof text === "string" && text !== "") scrollback[id] = text;
      });
      const convert = (node: SavedNode): SplitNode =>
        typeof node === "number"
          ? { id: ids[Math.min(node, ids.length - 1)] }
          : {
              dir: node.dir,
              first: convert(node.first),
              second: convert(node.second),
              ratio: node.ratio,
            };
      tabs.push({
        id: tabID,
        name: saved.name || "shell",
        renamed: !!saved.renamed,
        color: typeof saved.color === "string" ? saved.color : "",
        tree: convert(saved.tree),
        dirs,
        scrollback,
        zoom: null,
      });
      activePanes[tabID] =
        ids[Math.min(Math.max(0, saved.active_pane), ids.length - 1)];
    }
    const active =
      tabs[Math.min(Math.max(0, layout.active_tab), tabs.length - 1)].id;
    return { tabs, active, activePanes };
  } catch (error) {
    console.warn("session restore failed", error);
    return null;
  }
}
