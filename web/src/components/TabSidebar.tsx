import { useEffect, useRef, useState } from "react";
import { IS_MAC } from "../platform";
import type { Tab } from "../session";
import { TAB_COLORS } from "../theme";

type Props = {
  tabs: Tab[];
  active: string;
  dropHint: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onNewWindow: () => void;
  onSplit: (dir: "row" | "col") => void;
  onPaste: () => void;
  onPasteSlow: () => void;
  onClose: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onColor: (id: string, color: string) => void;
  onTabDragStart: (id: string, event: React.PointerEvent) => void;
  onSettings: () => void;
  width: number;
  hidden: boolean;
  side: "left" | "right";
  onResizeWidth: (width: number) => void;
  onCommitWidth: (width: number) => void;
  onToggleSidebar: () => void;
};

type Menu = { id: string; x: number; y: number };
type Pos = { x: number; y: number };

const MOD = IS_MAC ? "⌘" : "Ctrl+";
// Splits share one chord on macOS and another on Linux; see App's key handler.
const KEY_SPLIT_RIGHT = IS_MAC ? `${MOD}D` : `${MOD}Shift+D`;
const KEY_SPLIT_DOWN = IS_MAC ? `${MOD}Shift+D` : `${MOD}Shift+E`;
const KEY_PASTE = IS_MAC ? `${MOD}V` : `${MOD}Shift+V`;
const KEY_PASTE_SLOW = IS_MAC ? `${MOD}⌥V` : `${MOD}Alt+V`;
const KEY_TOGGLE_SIDEBAR = IS_MAC ? `${MOD}B` : `${MOD}Shift+B`;

// TabSidebar is the point of the whole app: tabs down the side, each with a
// name and a color. Right-click (or the dot) opens the tab menu; double-click
// renames inline. Dragging uses pointer events, not HTML5 drag-and-drop:
// WebKitGTK's DnD is unreliable, especially under Wayland. App owns the drag
// and decides between a click (select), a reorder, a drop onto a pane, or a
// move to the end.
export function TabSidebar({
  tabs,
  active,
  dropHint,
  onSelect,
  onNew,
  onNewWindow,
  onSplit,
  onPaste,
  onPasteSlow,
  onClose,
  onRename,
  onColor,
  onTabDragStart,
  onSettings,
  width,
  hidden,
  side,
  onResizeWidth,
  onCommitWidth,
  onToggleSidebar,
}: Props) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [menu, setMenu] = useState<Menu | null>(null);
  // The app menu (☰): the conventional way in for people who do not know the
  // shortcuts. Same dismissal rules as the tab menu, one is open at a time.
  const [appMenu, setAppMenu] = useState<Pos | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const appMenuBtnRef = useRef<HTMLButtonElement>(null);

  const openMenu = (id: string, x: number, y: number) => {
    // Keep the menu on screen even near the bottom/right edge.
    setMenu({
      id,
      x: Math.min(x, window.innerWidth - 216),
      y: Math.min(y, window.innerHeight - 170),
    });
    setAppMenu(null);
  };

  const toggleAppMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    setMenu(null);
    if (appMenu) {
      setAppMenu(null);
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    setAppMenu({
      x: Math.max(8, Math.min(box.left, window.innerWidth - 236)),
      y: box.bottom + 4,
    });
  };

  // The menus behave like native menus: click anywhere else, Escape, or
  // losing focus dismisses them.
  useEffect(() => {
    if (!menu && !appMenu) return;
    const close = () => {
      setMenu(null);
      setAppMenu(null);
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target)) return;
      // The trigger's own click decides open/close, so do not dismiss here.
      if (appMenuBtnRef.current?.contains(target)) {
        setMenu(null);
        return;
      }
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("blur", close);
    };
  }, [menu, appMenu]);

  const commit = (id: string) => {
    onRename(id, draft.trim());
    setEditing(null);
  };

  const startRename = (id: string) => {
    const tab = tabs.find((t) => t.id === id);
    setEditing(id);
    setDraft(tab?.name ?? "");
    setMenu(null);
  };

  if (hidden) {
    return null;
  }

  return (
    <aside
      className={`tab-sidebar ${dropHint ? "drop-hint" : ""}`}
      data-sidebar="1"
      style={{ width }}
    >
      <div
        className="sidebar-resizer"
        title="Drag to resize sidebar"
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          const startX = event.clientX;
          const startWidth = width;
          let lastWidth = startWidth;
          const onMove = (e: PointerEvent) => {
            const delta =
              side === "left" ? e.clientX - startX : startX - e.clientX;
            const next = Math.min(
              480,
              Math.max(140, Math.round(startWidth + delta)),
            );
            lastWidth = next;
            onResizeWidth(next);
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            window.removeEventListener("pointercancel", onUp);
            onCommitWidth(lastWidth);
            for (const workspace of document.querySelectorAll(
              ".terminal-workspace",
            )) {
              workspace.dispatchEvent(new Event("terminal-resize-end"));
            }
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
          window.addEventListener("pointercancel", onUp);
        }}
      />
      <div className="sidebar-head">
        <span className="app-name">vert</span>
        <div className="sidebar-actions">
          <button className="icon-btn" onClick={onNew} title="New tab">
            +
          </button>
          <button
            className="icon-btn"
            ref={appMenuBtnRef}
            onClick={toggleAppMenu}
            title="Menu"
            aria-haspopup="menu"
            aria-expanded={appMenu !== null}
          >
            ☰
          </button>
        </div>
      </div>
      <ul
        className="tab-list"
        onScroll={() => setMenu(null)}
        onDoubleClick={(event) => {
          // Empty strip space: browsers and iTerm2 open a tab here.
          if (event.target === event.currentTarget) onNew();
        }}
      >
        {tabs.map((tab, index) => (
          <li
            key={tab.id}
            data-drop-tab={tab.id}
            data-drop-index={index}
            className={`tab-item ${tab.id === active ? "active" : ""}`}
            onPointerDown={(event) => {
              if (event.button !== 0) return;
              const target = event.target as HTMLElement;
              if (target.closest("button") || target.closest("input")) return;
              onTabDragStart(tab.id, event);
            }}
            onClick={() => onSelect(tab.id)}
            onContextMenu={(event) => {
              event.preventDefault();
              onSelect(tab.id);
              openMenu(tab.id, event.clientX, event.clientY);
            }}
          >
            <button
              className="tab-color"
              style={
                tab.color
                  ? { background: tab.color, borderColor: tab.color }
                  : undefined
              }
              title="Tab color — right-click for options"
              onClick={(event) => {
                event.stopPropagation();
                const box = event.currentTarget.getBoundingClientRect();
                onSelect(tab.id);
                openMenu(tab.id, box.right + 4, box.top);
              }}
            />
            {editing === tab.id ? (
              <input
                className="tab-rename"
                autoFocus
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onClick={(event) => event.stopPropagation()}
                onBlur={() => commit(tab.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") commit(tab.id);
                  if (event.key === "Escape") setEditing(null);
                  event.stopPropagation();
                }}
              />
            ) : (
              <span
                className="tab-name"
                title={`${tab.name} — right-click for options`}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  startRename(tab.id);
                }}
              >
                {tab.name}
              </span>
            )}
            <button
              className="tab-close"
              title="Close tab"
              onClick={(event) => {
                event.stopPropagation();
                onClose(tab.id);
              }}
            >
              ×
            </button>
          </li>
        ))}
      </ul>
      <div className="sidebar-foot">
        <button className="icon-btn" onClick={onSettings} title="Settings">
          ⚙
        </button>
      </div>
      {appMenu ? (
        <div
          className="tab-menu app-menu"
          ref={menuRef}
          style={{ left: appMenu.x, top: appMenu.y }}
        >
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onPaste();
            }}
          >
            Paste<span className="menu-key">{KEY_PASTE}</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onPasteSlow();
            }}
          >
            Paste Slowly<span className="menu-key">{KEY_PASTE_SLOW}</span>
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onNewWindow();
            }}
          >
            New Window<span className="menu-key">{MOD}Shift+N</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onNew();
            }}
          >
            New Tab<span className="menu-key">{MOD}Shift+T</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onSplit("row");
            }}
          >
            Split Right<span className="menu-key">{KEY_SPLIT_RIGHT}</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onSplit("col");
            }}
          >
            Split Down<span className="menu-key">{KEY_SPLIT_DOWN}</span>
          </button>
          <div className="menu-sep" />
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onToggleSidebar();
            }}
          >
            Hide Sidebar<span className="menu-key">{KEY_TOGGLE_SIDEBAR}</span>
          </button>
          <button
            className="menu-item has-key"
            onClick={() => {
              setAppMenu(null);
              onSettings();
            }}
          >
            Settings<span className="menu-key">{MOD},</span>
          </button>
        </div>
      ) : null}
      {menu ? (
        <div
          className="tab-menu"
          ref={menuRef}
          style={{ left: menu.x, top: menu.y }}
        >
          <button className="menu-item" onClick={() => startRename(menu.id)}>
            Rename…
          </button>
          <div className="menu-colors">
            <span className="menu-label">Color</span>
            <div className="menu-swatches">
              {TAB_COLORS.map((color) => (
                <button
                  key={color || "none"}
                  className={`palette-swatch ${
                    color === tabs.find((t) => t.id === menu.id)?.color
                      ? "chosen"
                      : ""
                  }`}
                  style={color ? { background: color } : undefined}
                  title={color || "No color"}
                  onClick={() => {
                    onColor(menu.id, color);
                    setMenu(null);
                  }}
                />
              ))}
            </div>
          </div>
          <div className="menu-sep" />
          <button
            className="menu-item danger"
            onClick={() => {
              onClose(menu.id);
              setMenu(null);
            }}
          >
            Close Tab
          </button>
        </div>
      ) : null}
    </aside>
  );
}
