import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bridge, DEFAULT_CONFIG, type Config } from "./bridge";
import {
  buildLayout,
  makeTab,
  newPaneID,
  newTabID,
  rebuildLayout,
  type Tab,
} from "./session";
import {
  attachPane,
  attachTree,
  closePane as closePaneNode,
  paneIDs,
  splitPane,
  type AttachSide,
  type SplitDirection,
  type SplitNode,
} from "./split";
import { IS_MAC } from "./platform";
import { THEMES, themeByName } from "./theme";
import type { PaletteCommand } from "./palette";
import { installFileDrop, isDuplicateDrop } from "./filedrop";
import { collectScrollbacks } from "./scrollback";
import { shellQuotePaths } from "./wire";
import { TabSidebar } from "./components/TabSidebar";
import { TerminalTab } from "./components/TerminalTab";
import { TerminalPaneHost } from "./components/PaneLayer";
import { CommandPalette } from "./components/CommandPalette";

type Rect = { left: number; top: number; width: number; height: number };

// Where a drag lands:
// - "pane":    onto a pane's edge → split it there (pane drags and tab drags
//              both move one shell; a tab drag moves its active pane)
// - "tabjoin": a pane dropped on a sidebar tab → join that tab
// - "tabslot": a tab dropped between tabs → reorder to that index
// - "sidebar": a pane → new tab of its own; a tab → move to the end
type PaneDrop = {
  kind: "pane";
  tabID: string;
  paneID: string;
  dir: SplitDirection;
  side: AttachSide;
  rect: Rect;
};
type DropTarget =
  | PaneDrop
  | { kind: "tabjoin"; tabID: string }
  | { kind: "tabslot"; index: number; rect: Rect }
  | { kind: "sidebar" };

type DragState =
  | {
      kind: "pane";
      paneID: string;
      fromTab: string;
      label: string;
      x: number;
      y: number;
      drop: DropTarget | null;
    }
  | {
      kind: "tab";
      tabID: string;
      label: string;
      startX: number;
      startY: number;
      x: number;
      y: number;
      // A tab press under ~5px of movement is a click, not a drag.
      started: boolean;
      drop: DropTarget | null;
    };

type PaneMenuState = {
  tabID: string;
  paneID: string;
  x: number;
  y: number;
  // Whether the pane had a selection when the menu opened, so Copy can be
  // offered only when there is something to copy.
  selection: boolean;
};

const CLICK_SLOP = 5;

// The first window restores and saves the session; windows opened later start
// fresh and leave the saved layout alone.
const IS_PRIMARY =
  new URLSearchParams(window.location.search).get("primary") === "1";

export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [active, setActive] = useState("");
  const [activePanes, setActivePanes] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  // Session-scoped font zoom (Ctrl+Shift++/-/0), like a browser page zoom:
  // applied on top of the configured size, never persisted.
  const [zoomDelta, setZoomDelta] = useState(0);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [paneMenu, setPaneMenu] = useState<PaneMenuState | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Draft width while dragging the sidebar resizer; null means "use config".
  const [sidebarWidthDraft, setSidebarWidthDraft] = useState<number | null>(
    null,
  );
  // Slot registry: pane id → the DOM element its host portals into. Owned
  // here, not per tab, so a pane survives moving between trees and tabs.
  const [paneSlots, setPaneSlots] = useState<
    Record<string, HTMLDivElement | null>
  >({});
  const slotRefs = useRef(
    new Map<string, (element: HTMLDivElement | null) => void>(),
  );
  const registerSlot = useCallback((id: string) => {
    let assign = slotRefs.current.get(id);
    if (!assign) {
      assign = (element: HTMLDivElement | null) =>
        setPaneSlots((current) =>
          current[id] === element ? current : { ...current, [id]: element },
        );
      slotRefs.current.set(id, assign);
    }
    return assign;
  }, []);

  // Refs mirror state for stable callbacks (drag/pointer handlers).
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeRef = useRef(active);
  activeRef.current = active;
  const activePanesRef = useRef(activePanes);
  activePanesRef.current = activePanes;
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const configRef = useRef(config);
  configRef.current = config;

  const toggleSidebar = useCallback(() => {
    const cfg = configRef.current;
    if (!cfg) return;
    const next = { ...cfg, sidebar_hidden: !cfg.sidebar_hidden };
    setConfig(next);
    void bridge.saveConfig(next).catch(() => {});
    requestAnimationFrame(() => {
      for (const workspace of document.querySelectorAll(
        ".terminal-workspace",
      )) {
        workspace.dispatchEvent(new Event("terminal-resize-end"));
      }
    });
  }, []);

  const commitSidebarWidth = useCallback((w: number) => {
    setSidebarWidthDraft(null);
    const cfg = configRef.current;
    if (!cfg || cfg.sidebar_width === w) return;
    const next = { ...cfg, sidebar_width: w };
    setConfig(next);
    void bridge.saveConfig(next).catch(() => {});
  }, []);

  // Paste reaches the focused pane as a DOM event: the pane owns the
  // terminal, the clipboard read and the slow-paste pacing, so App only
  // says which pane should receive it. The selector is data-term-pane, not
  // data-pane-id: the layout slot carries that one and has no terminal.
  const pasteInto = useCallback((paneID: string | null, slow: boolean) => {
    if (!paneID) return;
    document
      .querySelector(`[data-term-pane="${paneID}"]`)
      ?.dispatchEvent(new CustomEvent("terminal-paste", { detail: { slow } }));
  }, []);

  // Same route for copy: the pane owns the selection, so it does the work.
  const copyFrom = useCallback((paneID: string) => {
    document
      .querySelector(`[data-term-pane="${paneID}"]`)
      ?.dispatchEvent(new CustomEvent("terminal-copy"));
  }, []);

  const clearPane = useCallback((paneID: string | null) => {
    if (!paneID) return;
    document
      .querySelector(`[data-term-pane="${paneID}"]`)
      ?.dispatchEvent(new CustomEvent("terminal-clear"));
  }, []);

  const searchPane = useCallback((paneID: string | null) => {
    if (!paneID) return;
    document
      .querySelector(`[data-term-pane="${paneID}"]`)
      ?.dispatchEvent(new CustomEvent("terminal-search"));
  }, []);

  // The pane keyboard input goes to: active tab's focused pane.
  const focusedPaneID = useCallback((): string | null => {
    const tab = tabsRef.current.find((t) => t.id === activeRef.current);
    if (!tab) return null;
    return activePanesRef.current[tab.id] ?? paneIDs(tab.tree)[0] ?? null;
  }, []);

  // Boot: load settings, then either restore the saved session or open one
  // fresh tab. A corrupt or unreadable session silently costs the restore,
  // never the launch.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const cfg = await bridge.config().catch(() => DEFAULT_CONFIG);
      if (cancelled) return;
      setConfig(cfg);
      if (cfg.restore_session && IS_PRIMARY) {
        const layout = await bridge.loadSession().catch(() => null);
        const restored = rebuildLayout(layout);
        if (cancelled) return;
        if (restored) {
          setTabs(restored.tabs);
          setActive(restored.active);
          setActivePanes(restored.activePanes);
          return;
        }
      }
      if (cancelled) return;
      const first = makeTab();
      setTabs([first]);
      setActive(first.id);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // The settings window saves through Go; every save lands here as an event
  // so the chrome and all panes update live.
  useEffect(() => bridge.onConfig(setConfig), []);

  // Dropped files become typed text in the focused shell, quoted so paths
  // with spaces survive. Two sources: the DOM drop event (filedrop.ts, the
  // reliable one on Linux) and Wails' native chain; dedupe keeps them from
  // double-inserting.
  useEffect(
    () =>
      bridge.onFilesDropped((paths) => {
        if (paths.length === 0 || isDuplicateDrop(paths)) return;
        const pane = focusedPaneID();
        if (!pane) return;
        void bridge
          .write(pane, shellQuotePaths(paths))
          .catch((error: unknown) =>
            console.warn("dropped-path write failed", error),
          );
      }),
    [],
  );

  useEffect(
    () =>
      installFileDrop(
        focusedPaneID,
        (pane, text) => bridge.write(pane, text),
        setNotice,
      ),
    [],
  );

  // Session autosave: debounced on layout changes (structure is captured the
  // moment it happens), plus a slow timer so shells wandering into new
  // directories get recorded too, plus window blur for quit-adjacent moments.
  useEffect(() => {
    if (!config || !config.restore_session || !IS_PRIMARY || tabs.length === 0)
      return;
    const save = () => {
      const ids = tabs.flatMap((tab) => paneIDs(tab.tree));
      const scrollbacks = collectScrollbacks(ids);
      void bridge
        .saveSession(buildLayout(tabs, active, activePanes, scrollbacks))
        .catch((error: unknown) => console.warn("session save failed", error));
    };
    const debounce = window.setTimeout(save, 800);
    const interval = window.setInterval(save, 15000);
    window.addEventListener("blur", save);
    return () => {
      window.clearTimeout(debounce);
      window.clearInterval(interval);
      window.removeEventListener("blur", save);
    };
  }, [tabs, active, activePanes, config]);

  // The theme drives the app chrome through CSS variables.
  useEffect(() => {
    if (!config) return;
    const { ui } = themeByName(config.theme);
    const root = document.documentElement;
    root.style.setProperty("--bg", ui.bg);
    root.style.setProperty("--panel", ui.panel);
    root.style.setProperty("--border", ui.border);
    root.style.setProperty("--text", ui.text);
    root.style.setProperty("--muted", ui.muted);
    root.style.setProperty("--accent", ui.accent);
    root.style.setProperty("--err", ui.err);
  }, [config]);

  const addTab = useCallback(() => {
    void (async () => {
      const pane = focusedPaneID();
      const cwd = pane ? await bridge.cwd(pane).catch(() => "") : "";
      const tab = makeTab(cwd);
      setTabs((ts) => [...ts, tab]);
      setActive(tab.id);
    })();
  }, [focusedPaneID]);

  const closeTab = useCallback((id: string) => {
    const ts = tabsRef.current;
    const index = ts.findIndex((t) => t.id === id);
    if (index < 0) return;
    const next = ts.filter((t) => t.id !== id);
    if (next.length === 0) {
      // Always keep a terminal on screen; closing the last tab starts fresh.
      const fresh = makeTab();
      setTabs([fresh]);
      setActive(fresh.id);
      return;
    }
    setTabs(next);
    if (activeRef.current === id) {
      setActive(next[Math.min(index, next.length - 1)].id);
    }
  }, []);

  const renameTab = useCallback((id: string, name: string) => {
    setTabs((ts) =>
      ts.map((t) =>
        t.id === id ? { ...t, name: name || "shell", renamed: name !== "" } : t,
      ),
    );
  }, []);

  const colorTab = useCallback((id: string, color: string) => {
    setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, color } : t)));
  }, []);

  const moveTab = useCallback((from: number, to: number) => {
    setTabs((ts) => {
      if (from < 0 || from >= ts.length || to < 0 || to >= ts.length) {
        return ts;
      }
      const next = [...ts];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, []);

  // moveTabAdjusted takes the drop-line index: the position in the list as
  // the user sees it. Moving down shifts it by the removed item.
  const moveTabAdjusted = useCallback(
    (from: number, to: number) => {
      moveTab(from, from < to ? to - 1 : to);
    },
    [moveTab],
  );

  const focusPane = useCallback((tabID: string, paneID: string) => {
    setActivePanes((ap) => ({ ...ap, [tabID]: paneID }));
  }, []);

  const setTree = useCallback((tabID: string, tree: SplitNode) => {
    setTabs((ts) => ts.map((t) => (t.id === tabID ? { ...t, tree } : t)));
  }, []);

  const splitAt = useCallback(
    (tabID: string, paneID: string, dir: SplitDirection) => {
      void (async () => {
        const cwd = await bridge.cwd(paneID).catch(() => "");
        const id = newPaneID(tabID);
        setTabs((ts) =>
          ts.map((t) => {
            if (t.id !== tabID || !paneIDs(t.tree).includes(paneID)) return t;
            return {
              ...t,
              tree: splitPane(t.tree, paneID, dir, id),
              dirs: { ...t.dirs, [id]: cwd },
              zoom: null,
            };
          }),
        );
        focusPane(tabID, id);
      })();
    },
    [focusPane],
  );

  const splitActive = useCallback(
    (dir: SplitDirection) => {
      const tab = tabsRef.current.find((t) => t.id === activeRef.current);
      if (!tab) return;
      const pane = activePanesRef.current[tab.id] ?? paneIDs(tab.tree)[0];
      splitAt(tab.id, pane, dir);
    },
    [splitAt],
  );

  const toggleZoom = useCallback((tabID: string, paneID: string) => {
    setTabs((ts) =>
      ts.map((t) =>
        t.id === tabID ? { ...t, zoom: t.zoom === paneID ? null : paneID } : t,
      ),
    );
  }, []);

  const closePaneOrTab = useCallback(
    (tabID: string, paneID: string) => {
      const tab = tabsRef.current.find((t) => t.id === tabID);
      if (!tab) return;
      if (paneIDs(tab.tree).length <= 1) {
        closeTab(tabID);
        return;
      }
      const next = closePaneNode(tab.tree, paneID);
      setTabs((ts) =>
        ts.map((t) =>
          t.id === tabID
            ? { ...t, tree: next, zoom: t.zoom === paneID ? null : t.zoom }
            : t,
        ),
      );
      focusPane(tabID, paneIDs(next)[0]);
    },
    [closeTab, focusPane],
  );

  // detachToTab moves a pane — shell and scrollback intact — into a new tab
  // beside its old one.
  const detachToTab = useCallback(
    (srcTabID: string, paneID: string) => {
      const srcTab = tabsRef.current.find((t) => t.id === srcTabID);
      if (!srcTab || paneIDs(srcTab.tree).length <= 1) return;
      const srcTree = closePaneNode(srcTab.tree, paneID);
      const tabID = newTabID();
      const tab: Tab = {
        id: tabID,
        name: "shell",
        renamed: false,
        color: "",
        tree: { id: paneID },
        dirs: { [paneID]: srcTab.dirs[paneID] ?? "" },
        scrollback: srcTab.scrollback?.[paneID]
          ? { [paneID]: srcTab.scrollback[paneID] }
          : {},
        zoom: null,
      };
      setTabs((ts) => {
        const idx = ts.findIndex((t) => t.id === srcTabID);
        if (idx < 0) return ts;
        const next = [...ts];
        const src = next[idx];
        next[idx] = {
          ...src,
          tree: srcTree,
          zoom: src.zoom === paneID ? null : src.zoom,
        };
        next.splice(idx + 1, 0, tab);
        return next;
      });
      setActive(tabID);
      focusPane(tabID, paneID);
    },
    [focusPane],
  );

  // The move itself: close-then-attach on the pure tree functions, the same
  // remove+add shape forge's dock uses. If the source tab empties out, it
  // closes — the pane took its place elsewhere.
  const applyPaneDrop = useCallback(
    (fromTabID: string, paneID: string, t: PaneDrop) => {
      const ts = tabsRef.current;
      const srcTab = ts.find((tab) => tab.id === fromTabID);
      const dstTab = ts.find((tab) => tab.id === t.tabID);
      if (!srcTab || !dstTab || t.paneID === paneID) return;
      const srcTree = closePaneNode(srcTab.tree, paneID);
      const srcLeft = paneIDs(srcTree).length;
      const srcDir = srcTab.dirs[paneID] ?? "";
      if (dstTab.id === srcTab.id) {
        if (srcLeft === 0) return;
        const tree = attachPane(srcTree, t.paneID, t.dir, t.side, paneID);
        setTabs((all) =>
          all.map((tab) =>
            tab.id === srcTab.id ? { ...tab, tree, zoom: null } : tab,
          ),
        );
      } else {
        const tree = attachPane(dstTab.tree, t.paneID, t.dir, t.side, paneID);
        setTabs((all) =>
          all.flatMap((tab) => {
            if (tab.id === dstTab.id) {
              return [
                {
                  ...tab,
                  tree,
                  dirs: { ...tab.dirs, [paneID]: srcDir },
                  zoom: null,
                },
              ];
            }
            if (tab.id === srcTab.id) {
              return srcLeft === 0
                ? []
                : [
                    {
                      ...tab,
                      tree: srcTree,
                      zoom: tab.zoom === paneID ? null : tab.zoom,
                    },
                  ];
            }
            return [tab];
          }),
        );
        setActive(dstTab.id);
      }
      focusPane(dstTab.id, paneID);
    },
    [focusPane],
  );

  // mergeTabInto drops a whole tab — every pane, shell and scrollback — onto
  // a pane's edge in another tab. The dragged tab then ceases to exist: a
  // tab is a unit, so re-dragging can never pile panes up.
  const mergeTabInto = useCallback(
    (srcTabID: string, t: PaneDrop) => {
      const ts = tabsRef.current;
      const srcTab = ts.find((tab) => tab.id === srcTabID);
      const dstTab = ts.find((tab) => tab.id === t.tabID);
      if (!srcTab || !dstTab || srcTab.id === dstTab.id) return;
      const srcPanes = paneIDs(srcTab.tree);
      if (srcPanes.some((id) => paneIDs(dstTab.tree).includes(id))) return;
      const tree = attachTree(
        dstTab.tree,
        t.paneID,
        t.dir,
        t.side,
        srcTab.tree,
      );
      const srcActive = activePanesRef.current[srcTab.id] ?? srcPanes[0];
      setTabs((all) =>
        all.flatMap((tab) => {
          if (tab.id === srcTabID) return [];
          if (tab.id === dstTab.id) {
            return [
              {
                ...tab,
                tree,
                dirs: { ...tab.dirs, ...srcTab.dirs },
                scrollback: { ...tab.scrollback, ...srcTab.scrollback },
                zoom: null,
              },
            ];
          }
          return [tab];
        }),
      );
      setActive(dstTab.id);
      focusPane(dstTab.id, srcActive);
    },
    [focusPane],
  );

  // Shell titles (OSC 0/2) name the tab until the user names it themselves.
  const paneTitle = useCallback(
    (tabID: string, _paneID: string, title: string) => {
      setTabs((ts) =>
        ts.map((t) =>
          t.id === tabID && !t.renamed && title ? { ...t, name: title } : t,
        ),
      );
    },
    [],
  );

  // ---- unified dragging (pointer events; HTML5 DnD is unreliable in
  // WebKitGTK, so nothing here uses it) ---------------------------------
  const startPaneDrag = useCallback(
    (tabID: string, paneID: string, label: string) =>
      (event: React.PointerEvent) => {
        event.preventDefault();
        event.stopPropagation();
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Capture is best-effort; window listeners carry the drag anyway.
        }
        setDrag({
          kind: "pane",
          paneID,
          fromTab: tabID,
          label,
          x: event.clientX,
          y: event.clientY,
          drop: null,
        });
      },
    [],
  );

  const startTabDrag = useCallback(
    (tabID: string, label: string) => (event: React.PointerEvent) => {
      if (event.button !== 0) return;
      // No preventDefault here: clicks and double-click-to-rename must
      // keep working. CSS user-select keeps the drag from selecting text.
      setDrag({
        kind: "tab",
        tabID,
        label,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
        started: false,
        drop: null,
      });
    },
    [],
  );

  const hitTest = useCallback(
    (d: DragState, x: number, y: number): DropTarget | null => {
      const el = document.elementFromPoint(x, y);
      if (!el) return null;
      const srcTabID = d.kind === "pane" ? d.fromTab : d.tabID;
      const srcPane = d.kind === "pane" ? d.paneID : "";

      const paneEl = el.closest<HTMLElement>("[data-pane-id]");
      if (paneEl) {
        const paneID = paneEl.dataset.paneId ?? "";
        const page = paneEl.closest<HTMLElement>("[data-tab-id]");
        if (!page) return null;
        // Never a drop on the thing being dragged itself.
        if (paneID === srcPane) return null;
        if (d.kind === "tab" && page.dataset.tabId === d.tabID) return null;
        const r = paneEl.getBoundingClientRect();
        if (r.width < 8 || r.height < 8) return null;
        const fx = (x - r.left) / r.width;
        const fy = (y - r.top) / r.height;
        const EDGE = 0.3;
        const tabID = page.dataset.tabId ?? "";
        if (fx < EDGE) {
          return {
            kind: "pane",
            tabID,
            paneID,
            dir: "row",
            side: "first",
            rect: {
              left: r.left,
              top: r.top,
              width: r.width / 2,
              height: r.height,
            },
          };
        }
        if (fx > 1 - EDGE) {
          return {
            kind: "pane",
            tabID,
            paneID,
            dir: "row",
            side: "second",
            rect: {
              left: r.left + r.width / 2,
              top: r.top,
              width: r.width / 2,
              height: r.height,
            },
          };
        }
        if (fy < EDGE) {
          return {
            kind: "pane",
            tabID,
            paneID,
            dir: "col",
            side: "first",
            rect: {
              left: r.left,
              top: r.top,
              width: r.width,
              height: r.height / 2,
            },
          };
        }
        if (fy > 1 - EDGE) {
          return {
            kind: "pane",
            tabID,
            paneID,
            dir: "col",
            side: "second",
            rect: {
              left: r.left,
              top: r.top + r.height / 2,
              width: r.width,
              height: r.height / 2,
            },
          };
        }
        return null;
      }

      const li = el.closest<HTMLElement>("[data-drop-tab]");
      if (li) {
        const tabID = li.dataset.dropTab ?? "";
        if (tabID === srcTabID) return null;
        if (d.kind === "pane") return { kind: "tabjoin", tabID };
        const r = li.getBoundingClientRect();
        const index = Number(li.dataset.dropIndex ?? 0);
        const after = y - r.top > r.height / 2;
        return {
          kind: "tabslot",
          index: after ? index + 1 : index,
          rect: {
            left: r.left + 4,
            top: (after ? r.bottom : r.top) - 1.5,
            width: r.width - 8,
            height: 3,
          },
        };
      }

      if (el.closest("[data-sidebar]")) return { kind: "sidebar" };
      return null;
    },
    [],
  );

  const executeDrop = useCallback(
    (d: DragState) => {
      const target = d.drop;
      if (!target) return;
      if (d.kind === "pane") {
        if (target.kind === "pane") {
          applyPaneDrop(d.fromTab, d.paneID, target);
        } else if (target.kind === "tabjoin") {
          const dstTab = tabsRef.current.find((t) => t.id === target.tabID);
          if (!dstTab) return;
          const overID =
            activePanesRef.current[dstTab.id] ?? paneIDs(dstTab.tree)[0];
          if (!overID) return;
          applyPaneDrop(d.fromTab, d.paneID, {
            kind: "pane",
            tabID: dstTab.id,
            paneID: overID,
            dir: "row",
            side: "second",
            rect: { left: 0, top: 0, width: 0, height: 0 },
          });
        } else if (target.kind === "sidebar") {
          detachToTab(d.fromTab, d.paneID);
        }
        return;
      }
      // Tab drags.
      const ts = tabsRef.current;
      const from = ts.findIndex((t) => t.id === d.tabID);
      if (target.kind === "pane") {
        mergeTabInto(d.tabID, target);
      } else if (target.kind === "tabslot") {
        if (from >= 0) moveTabAdjusted(from, target.index);
      } else if (target.kind === "sidebar") {
        if (from >= 0) moveTabAdjusted(from, ts.length);
      }
    },
    [applyPaneDrop, detachToTab, mergeTabInto, moveTabAdjusted],
  );

  const dragActive = drag !== null;
  useEffect(() => {
    if (!dragActive) return;
    const move = (event: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (d.kind === "tab" && !d.started) {
        const dist = Math.hypot(
          event.clientX - d.startX,
          event.clientY - d.startY,
        );
        if (dist < CLICK_SLOP) {
          setDrag({ ...d, x: event.clientX, y: event.clientY });
          return;
        }
        const started = { ...d, started: true };
        setDrag({
          ...started,
          x: event.clientX,
          y: event.clientY,
          drop: hitTest(started, event.clientX, event.clientY),
        });
        return;
      }
      setDrag({
        ...d,
        x: event.clientX,
        y: event.clientY,
        drop: hitTest(d, event.clientX, event.clientY),
      });
    };
    const up = () => {
      const d = dragRef.current;
      setDrag(null);
      if (!d) return;
      if (d.kind === "tab" && !d.started) {
        // It was a click: select the tab.
        setActive(d.tabID);
        return;
      }
      if (d.drop) executeDrop(d);
    };
    const cancel = () => setDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
    };
  }, [dragActive, hitTest, executeDrop]);

  // ---- pane context menu ---------------------------------------------
  const paneMenuRef = useRef<HTMLDivElement>(null);
  const openPaneMenu = useCallback(
    (tabID: string, paneID: string) =>
      (pos: { clientX: number; clientY: number; selection?: boolean }) => {
        setPaneMenu({
          tabID,
          paneID,
          x: Math.min(pos.clientX, window.innerWidth - 210),
          y: Math.min(pos.clientY, window.innerHeight - 300),
          selection: pos.selection === true,
        });
      },
    [],
  );
  useEffect(() => {
    if (!paneMenu) return;
    const onPointer = (event: PointerEvent) => {
      if (!paneMenuRef.current?.contains(event.target as Node)) {
        setPaneMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPaneMenu(null);
    };
    const onBlur = () => setPaneMenu(null);
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", onBlur);
    };
  }, [paneMenu]);

  // ---- global shortcuts ------------------------------------------------
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Held keys auto-repeat; a stuck split shortcut must not chain-split.
      if (event.repeat) return;
      const mod = IS_MAC ? event.metaKey : event.ctrlKey;
      const key = event.key;
      const lower = key.toLowerCase();

      // The palette toggle works from anywhere, including the palette's own
      // input, so it is checked before the "is the user typing?" guard.
      if (mod && event.shiftKey && !event.altKey && lower === "p") {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }

      const target = event.target as HTMLElement | null;
      const typing =
        (target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          target instanceof HTMLSelectElement) &&
        !target.classList.contains("xterm-helper-textarea");
      if (typing) return;

      // A pane that already acted on the key (its terminal, copy/paste)
      // must not be acted on again here.
      if (event.defaultPrevented) return;

      if (mod && event.altKey && !event.shiftKey && lower === "v") {
        event.preventDefault();
        pasteInto(focusedPaneID(), true);
        return;
      }
      if (
        (IS_MAC && mod && !event.shiftKey && !event.altKey && lower === "k") ||
        (!IS_MAC &&
          event.ctrlKey &&
          event.shiftKey &&
          !event.altKey &&
          lower === "k")
      ) {
        event.preventDefault();
        clearPane(focusedPaneID());
        return;
      }
      if (
        (IS_MAC && mod && !event.shiftKey && !event.altKey && lower === "b") ||
        (!IS_MAC &&
          event.ctrlKey &&
          event.shiftKey &&
          !event.altKey &&
          lower === "b")
      ) {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      if (
        (IS_MAC && mod && !event.shiftKey && !event.altKey && lower === "f") ||
        (!IS_MAC &&
          event.ctrlKey &&
          event.shiftKey &&
          !event.altKey &&
          lower === "f")
      ) {
        event.preventDefault();
        searchPane(focusedPaneID());
        return;
      }
      if (mod && key === ",") {
        event.preventDefault();
        void bridge.openSettings();
        return;
      }
      if (mod && event.shiftKey && (key === "+" || key === "=")) {
        event.preventDefault();
        setZoomDelta((z) => Math.min(z + 1, 42));
        return;
      }
      if (mod && event.shiftKey && (key === "-" || key === "_")) {
        event.preventDefault();
        setZoomDelta((z) => Math.max(z - 1, -7));
        return;
      }
      if (mod && event.shiftKey && (key === ")" || key === "0")) {
        event.preventDefault();
        setZoomDelta(0);
        return;
      }
      if (mod && event.shiftKey && key === "Enter") {
        event.preventDefault();
        const tab = tabsRef.current.find((t) => t.id === activeRef.current);
        if (tab) {
          const pane = activePanesRef.current[tab.id] ?? paneIDs(tab.tree)[0];
          toggleZoom(tab.id, pane);
        }
        return;
      }
      if (mod && event.shiftKey && lower === "n") {
        event.preventDefault();
        void bridge.newWindow();
        return;
      }
      if (mod && event.shiftKey && lower === "t") {
        event.preventDefault();
        addTab();
        return;
      }
      const closeCurrent = () => {
        const tab = tabsRef.current.find((t) => t.id === activeRef.current);
        if (!tab) return;
        const pane = activePanesRef.current[tab.id] ?? paneIDs(tab.tree)[0];
        closePaneOrTab(tab.id, pane);
      };
      if (mod && event.shiftKey && lower === "w") {
        event.preventDefault();
        closeCurrent();
        return;
      }
      if (IS_MAC && mod && !event.shiftKey && lower === "w") {
        event.preventDefault();
        closeCurrent();
        return;
      }
      // Ctrl+Tab everywhere: ⌘+Tab belongs to the OS app switcher.
      if (event.ctrlKey && key === "Tab") {
        event.preventDefault();
        const ts = tabsRef.current;
        const index = ts.findIndex((t) => t.id === activeRef.current);
        if (index < 0 || ts.length < 2) return;
        const delta = event.shiftKey ? -1 : 1;
        setActive(ts[(index + delta + ts.length) % ts.length].id);
        return;
      }
      if (mod && !event.shiftKey && !event.altKey && /^[1-9]$/.test(key)) {
        const index = Number(key) - 1;
        if (index < tabsRef.current.length) {
          event.preventDefault();
          setActive(tabsRef.current[index].id);
        }
        return;
      }
      if (IS_MAC) {
        if (mod && !event.shiftKey && lower === "d") {
          event.preventDefault();
          splitActive("row");
          return;
        }
        if (mod && event.shiftKey && lower === "d") {
          event.preventDefault();
          splitActive("col");
          return;
        }
      } else {
        if (event.ctrlKey && event.shiftKey && lower === "d") {
          event.preventDefault();
          splitActive("row");
          return;
        }
        if (event.ctrlKey && event.shiftKey && lower === "e") {
          event.preventDefault();
          splitActive("col");
          return;
        }
      }
      const focusMod = IS_MAC
        ? event.metaKey && event.altKey
        : event.altKey && event.shiftKey;
      if (
        focusMod &&
        ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key)
      ) {
        event.preventDefault();
        const tab = tabsRef.current.find((t) => t.id === activeRef.current);
        if (!tab) return;
        const ids = paneIDs(tab.tree);
        const index = ids.indexOf(activePanesRef.current[tab.id] ?? ids[0]);
        const forward = key === "ArrowRight" || key === "ArrowDown";
        const next =
          ids[(index + (forward ? 1 : -1) + ids.length) % ids.length];
        focusPane(tab.id, next);
        return;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    addTab,
    closePaneOrTab,
    splitActive,
    focusPane,
    toggleZoom,
    pasteInto,
    clearPane,
    searchPane,
    focusedPaneID,
    toggleSidebar,
  ]);

  const allPanes = useMemo(
    () => tabs.flatMap((tab) => paneIDs(tab.tree).map((id) => ({ tab, id }))),
    [tabs],
  );

  // Panes see the configured size plus the session zoom; everything else
  // (theme, chrome) reads the base config.
  const paneConfig = useMemo(
    () =>
      config
        ? {
            ...config,
            font_size: Math.min(48, Math.max(6, config.font_size + zoomDelta)),
          }
        : null,
    [config, zoomDelta],
  );

  // Every palette entry routes through the same callbacks the menus and
  // shortcuts use, so the palette never grows its own logic — only labels.
  const paletteCommands = useMemo<PaletteCommand[]>(() => {
    const focused = () => {
      const tab = tabs.find((t) => t.id === active);
      if (!tab) return null;
      const pane = activePanes[tab.id] ?? paneIDs(tab.tree)[0];
      return pane ? { tab, pane } : null;
    };
    const commands: PaletteCommand[] = [
      {
        id: "action:new-tab",
        label: "New Tab",
        category: "Action",
        shortcut: IS_MAC ? "⌘⇧T" : "Ctrl+Shift+T",
        run: addTab,
      },
      {
        id: "action:new-window",
        label: "New Window",
        category: "Action",
        shortcut: IS_MAC ? "⌘⇧N" : "Ctrl+Shift+N",
        run: () => void bridge.newWindow(),
      },
      {
        id: "action:split-right",
        label: "Split Right",
        category: "Action",
        shortcut: IS_MAC ? "⌘D" : "Ctrl+Shift+D",
        run: () => splitActive("row"),
      },
      {
        id: "action:split-down",
        label: "Split Down",
        category: "Action",
        shortcut: IS_MAC ? "⌘⇧D" : "Ctrl+Shift+E",
        run: () => splitActive("col"),
      },
      {
        id: "action:zoom-pane",
        label: "Zoom / Unzoom Pane",
        category: "Action",
        shortcut: IS_MAC ? "⌘⇧↩" : "Ctrl+Shift+↩",
        run: () => {
          const f = focused();
          if (f) toggleZoom(f.tab.id, f.pane);
        },
      },
      {
        id: "action:find-pane",
        label: "Find in Pane",
        category: "Action",
        shortcut: IS_MAC ? "⌘F" : "Ctrl+Shift+F",
        run: () => searchPane(focusedPaneID()),
      },
      {
        id: "action:clear-scrollback",
        label: "Clear Scrollback",
        category: "Action",
        shortcut: IS_MAC ? "⌘K" : "Ctrl+Shift+K",
        run: () => clearPane(focusedPaneID()),
      },
      {
        id: "action:toggle-sidebar",
        label: "Toggle Tab Sidebar",
        category: "Action",
        shortcut: IS_MAC ? "⌘B" : "Ctrl+Shift+B",
        run: toggleSidebar,
      },
      {
        id: "action:paste",
        label: "Paste",
        category: "Action",
        shortcut: IS_MAC ? "⌘V" : "Ctrl+Shift+V",
        run: () => pasteInto(focusedPaneID(), false),
      },
      {
        id: "action:paste-slowly",
        label: "Paste Slowly",
        category: "Action",
        shortcut: IS_MAC ? "⌘⌥V" : "Ctrl+Alt+V",
        run: () => pasteInto(focusedPaneID(), true),
      },
      {
        id: "action:settings",
        label: "Settings",
        category: "Action",
        shortcut: IS_MAC ? "⌘," : "Ctrl+,",
        run: () => void bridge.openSettings(),
      },
    ];
    for (const tab of tabs) {
      commands.push({
        id: `tab:${tab.id}`,
        label: tab.name,
        category: "Tab",
        run: () => setActive(tab.id),
      });
    }
    for (const [name, theme] of Object.entries(THEMES)) {
      commands.push({
        id: `theme:${name}`,
        label: theme.label,
        category: "Theme",
        run: () => {
          const cfg = configRef.current;
          if (!cfg || cfg.theme === name) return;
          const next = { ...cfg, theme: name };
          setConfig(next);
          void bridge.saveConfig(next).catch(() => {});
        },
      });
    }
    return commands;
  }, [
    tabs,
    active,
    activePanes,
    addTab,
    splitActive,
    toggleZoom,
    searchPane,
    clearPane,
    toggleSidebar,
    pasteInto,
    focusedPaneID,
  ]);

  if (!config || !paneConfig) return <div className="boot">vert</div>;

  const menuTab = paneMenu ? tabs.find((t) => t.id === paneMenu.tabID) : null;
  const menuPaneCount = menuTab ? paneIDs(menuTab.tree).length : 0;
  const dropRect = drag?.drop && "rect" in drag.drop ? drag.drop.rect : null;

  return (
    <div
      className={`app ${config.tab_side} ${drag ? "dragging" : ""}`}
      // Wails only delivers OS file drops inside elements carrying this
      // attribute; without it the drop is swallowed silently. The runtime
      // adds .file-drop-target-active here while a file hovers.
      data-file-drop-target
    >
      <TabSidebar
        tabs={tabs}
        active={active}
        dropHint={drag?.drop?.kind === "sidebar"}
        onSelect={setActive}
        onNew={addTab}
        onNewWindow={() => void bridge.newWindow()}
        onSplit={splitActive}
        onPaste={() => pasteInto(focusedPaneID(), false)}
        onPasteSlow={() => pasteInto(focusedPaneID(), true)}
        onClose={closeTab}
        onRename={renameTab}
        onColor={colorTab}
        onTabDragStart={(tabID, event) => {
          const tab = tabs.find((t) => t.id === tabID);
          startTabDrag(tabID, tab?.name ?? "tab")(event);
        }}
        onSettings={() => void bridge.openSettings()}
        width={sidebarWidthDraft ?? config.sidebar_width}
        hidden={config.sidebar_hidden}
        side={config.tab_side}
        onResizeWidth={setSidebarWidthDraft}
        onCommitWidth={commitSidebarWidth}
        onToggleSidebar={toggleSidebar}
      />
      {config.sidebar_hidden ? (
        <button
          type="button"
          className="sidebar-reveal-btn"
          title={`Show sidebar (${IS_MAC ? "⌘B" : "Ctrl+Shift+B"})`}
          onClick={toggleSidebar}
        >
          ☰
        </button>
      ) : null}
      <main className="content">
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`tab-page ${tab.id === active ? "shown" : ""}`}
          >
            <TerminalTab
              tabID={tab.id}
              tree={tab.tree}
              zoom={tab.zoom}
              registerSlot={registerSlot}
              onTreeChange={(tree) => setTree(tab.id, tree)}
            />
          </div>
        ))}
      </main>
      {/* One host per live pane at app level: panes outlive their slot, so
          moving between trees and tabs never kills the shell. */}
      {allPanes.map(({ tab, id }) => {
        const ids = paneIDs(tab.tree);
        const visible = tab.id === active && (!tab.zoom || tab.zoom === id);
        const focused = visible && id === (activePanes[tab.id] ?? ids[0]);
        return (
          <TerminalPaneHost
            key={id}
            id={id}
            cwd={tab.dirs[id] ?? ""}
            scrollback={tab.scrollback?.[id] ?? ""}
            config={paneConfig}
            visible={visible}
            focused={focused}
            showRing={visible && ids.length > 1}
            closable={ids.length > 1}
            onClose={() => closePaneOrTab(tab.id, id)}
            onFocus={() => {
              if (tab.id !== active) setActive(tab.id);
              focusPane(tab.id, id);
            }}
            onTitle={(title) => paneTitle(tab.id, id, title)}
            onNotify={setNotice}
            onDragStart={startPaneDrag(tab.id, id, tab.name)}
            onMenu={openPaneMenu(tab.id, id)}
            target={paneSlots[id] ?? null}
          />
        );
      })}
      {drag && (drag.kind === "pane" || drag.started) ? (
        <div
          className="drag-ghost"
          style={{ left: drag.x + 12, top: drag.y + 12 }}
        >
          ⬛ {drag.label}
        </div>
      ) : null}
      {dropRect ? (
        <div
          className="drop-zone"
          style={{
            left: dropRect.left,
            top: dropRect.top,
            width: dropRect.width,
            height: dropRect.height,
          }}
        />
      ) : null}
      {paneMenu && menuTab ? (
        <div
          className="tab-menu"
          ref={paneMenuRef}
          style={{ left: paneMenu.x, top: paneMenu.y }}
        >
          <button
            className="menu-item has-key"
            disabled={!paneMenu.selection}
            onClick={() => {
              copyFrom(paneMenu.paneID);
              setPaneMenu(null);
            }}
          >
            Copy
            <span className="menu-key">{IS_MAC ? "⌘C" : "Ctrl+Shift+C"}</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              pasteInto(paneMenu.paneID, false);
              setPaneMenu(null);
            }}
          >
            Paste
            <span className="menu-key">{IS_MAC ? "⌘V" : "Ctrl+Shift+V"}</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              pasteInto(paneMenu.paneID, true);
              setPaneMenu(null);
            }}
          >
            Paste slowly
            <span className="menu-key">{IS_MAC ? "⌘⌥V" : "Ctrl+Alt+V"}</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              clearPane(paneMenu.paneID);
              setPaneMenu(null);
            }}
          >
            Clear scrollback
            <span className="menu-key">{IS_MAC ? "⌘K" : "Ctrl+Shift+K"}</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              searchPane(paneMenu.paneID);
              setPaneMenu(null);
            }}
          >
            Find…
            <span className="menu-key">{IS_MAC ? "⌘F" : "Ctrl+Shift+F"}</span>
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => {
              splitAt(paneMenu.tabID, paneMenu.paneID, "row");
              setPaneMenu(null);
            }}
          >
            Split right
          </button>
          <button
            className="menu-item"
            onClick={() => {
              splitAt(paneMenu.tabID, paneMenu.paneID, "col");
              setPaneMenu(null);
            }}
          >
            Split down
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item"
            onClick={() => {
              toggleZoom(paneMenu.tabID, paneMenu.paneID);
              setPaneMenu(null);
            }}
          >
            {menuTab.zoom === paneMenu.paneID ? "Unzoom pane" : "Zoom pane"}
          </button>
          <button
            className="menu-item"
            disabled={menuPaneCount <= 1}
            onClick={() => {
              detachToTab(paneMenu.tabID, paneMenu.paneID);
              setPaneMenu(null);
            }}
          >
            Move to new tab
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item danger"
            onClick={() => {
              closePaneOrTab(paneMenu.tabID, paneMenu.paneID);
              setPaneMenu(null);
            }}
          >
            {menuPaneCount > 1 ? "Close pane" : "Close tab"}
          </button>
        </div>
      ) : null}
      {notice ? (
        <div
          className="notice"
          onClick={() => setNotice("")}
          title="Click to dismiss"
        >
          {notice}
        </div>
      ) : null}
      <CommandPalette
        open={paletteOpen}
        commands={paletteCommands}
        onClose={() => setPaletteOpen(false)}
      />
    </div>
  );
}
