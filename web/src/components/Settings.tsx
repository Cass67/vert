import { useEffect, useRef, useState, type ReactNode } from "react";
import { Window } from "/wails/runtime.js";
import { bridge, DEFAULT_CONFIG, type Config } from "../bridge";
import { probeWebGL } from "../gl";
import { IS_MAC } from "../platform";
import { THEMES } from "../theme";

type Category = "appearance" | "terminal" | "shortcuts";

const CATEGORIES: { id: Category; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "terminal", label: "Terminal" },
  { id: "shortcuts", label: "Shortcuts" },
];

function PrefRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pref-row">
      <span className="pref-label">{label}</span>
      <span className="pref-control">{children}</span>
    </div>
  );
}

// SettingsApp is the preferences window: its own native window with a
// category list, like a desktop app — not a drawer over the terminal. Every
// change applies live (the main window hears the save event) and persists.
export function SettingsApp() {
  const [config, setConfig] = useState<Config | null>(null);
  const [category, setCategory] = useState<Category>("appearance");
  const [error, setError] = useState("");
  const saveSeq = useRef(0);

  useEffect(() => {
    bridge
      .config()
      .catch(() => DEFAULT_CONFIG)
      .then(setConfig);
  }, []);

  // Escape or ⌘W/Ctrl+W closes the window, like any preferences dialog.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = IS_MAC ? event.metaKey : event.ctrlKey;
      if (event.key === "Escape" || (mod && event.key.toLowerCase() === "w")) {
        event.preventDefault();
        void Window.Close();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const change = (patch: Partial<Config>) => {
    if (!config) return;
    const next = { ...config, ...patch };
    setConfig(next);
    setError("");
    const seq = ++saveSeq.current;
    void bridge
      .saveConfig(next)
      .then((saved) => {
        // Ignore stale responses from rapid edits (e.g. typing a font name).
        if (seq === saveSeq.current) setConfig(saved);
      })
      .catch((err: unknown) => setError(String(err)));
  };

  const number =
    (
      field:
        | "font_size"
        | "scrollback"
        | "slow_paste_delay_ms"
        | "slow_paste_chunk",
    ) =>
    (event: React.ChangeEvent<HTMLInputElement>) => {
      const value = Number(event.target.value);
      if (!Number.isNaN(value)) change({ [field]: value });
    };

  if (!config) return <div className="boot">Settings</div>;
  const mod = IS_MAC ? "⌘" : "Ctrl+";

  return (
    <div className="settings-app">
      <nav className="settings-nav">
        {CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            className={`settings-nav-item ${category === cat.id ? "active" : ""}`}
            onClick={() => setCategory(cat.id)}
          >
            {cat.label}
          </button>
        ))}
      </nav>
      <div className="settings-content">
        {category === "appearance" ? (
          <section className="pref-group">
            <h3>Appearance</h3>
            <PrefRow label="Theme">
              <select
                value={config.theme}
                onChange={(event) => change({ theme: event.target.value })}
              >
                {Object.entries(THEMES).map(([name, theme]) => (
                  <option key={name} value={name}>
                    {theme.label}
                  </option>
                ))}
              </select>
            </PrefRow>
            <PrefRow label="Tab bar side">
              <select
                value={config.tab_side}
                onChange={(event) =>
                  change({ tab_side: event.target.value as Config["tab_side"] })
                }
              >
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </PrefRow>
            <PrefRow label="Font family">
              <input
                value={config.font_family}
                onChange={(event) =>
                  change({ font_family: event.target.value })
                }
              />
            </PrefRow>
            <PrefRow label="Font size">
              <input
                type="number"
                min={6}
                max={48}
                value={config.font_size}
                onChange={number("font_size")}
              />
            </PrefRow>
            <PrefRow label="Cursor style">
              <select
                value={config.cursor_style}
                onChange={(event) =>
                  change({
                    cursor_style: event.target.value as Config["cursor_style"],
                  })
                }
              >
                <option value="block">Block</option>
                <option value="bar">Bar</option>
                <option value="underline">Underline</option>
              </select>
            </PrefRow>
            <PrefRow label="Cursor">
              <label className="check">
                <input
                  type="checkbox"
                  checked={config.cursor_blink}
                  onChange={(event) =>
                    change({ cursor_blink: event.target.checked })
                  }
                />
                Blink
              </label>
            </PrefRow>
            <PrefRow label="GPU rendering">
              <label className="check">
                <input
                  type="checkbox"
                  checked={config.gpu_renderer}
                  onChange={(event) =>
                    change({ gpu_renderer: event.target.checked })
                  }
                />
                WebGL
              </label>
            </PrefRow>
            <p className="pref-note">
              {(() => {
                const gl = probeWebGL();
                return gl.available
                  ? `GL renderer: ${gl.renderer || "unknown"}${gl.software ? " (software — GPU rendering will be skipped)" : ""}`
                  : "WebGL unavailable in this webview.";
              })()}
            </p>
          </section>
        ) : null}
        {category === "terminal" ? (
          <section className="pref-group">
            <h3>Terminal</h3>
            <PrefRow label="Scrollback lines">
              <input
                type="number"
                min={0}
                max={1000000}
                step={1000}
                value={config.scrollback}
                onChange={number("scrollback")}
              />
            </PrefRow>
            <PrefRow label="Shell">
              <input
                value={config.shell}
                placeholder="$SHELL"
                onChange={(event) => change({ shell: event.target.value })}
              />
            </PrefRow>
            <PrefRow label="Slow paste delay (ms)">
              <input
                type="number"
                min={0}
                max={2000}
                step={5}
                value={config.slow_paste_delay_ms}
                onChange={number("slow_paste_delay_ms")}
              />
            </PrefRow>
            <PrefRow label="Slow paste chunk (bytes)">
              <input
                type="number"
                min={1}
                max={4096}
                value={config.slow_paste_chunk}
                onChange={number("slow_paste_chunk")}
              />
            </PrefRow>
            <PrefRow label="Always paste slowly">
              <label className="check">
                <input
                  type="checkbox"
                  checked={config.slow_paste_default}
                  onChange={(event) =>
                    change({ slow_paste_default: event.target.checked })
                  }
                />
                On
              </label>
            </PrefRow>
            <PrefRow label="Restore tabs on launch">
              <label className="check">
                <input
                  type="checkbox"
                  checked={config.restore_session}
                  onChange={(event) =>
                    change({ restore_session: event.target.checked })
                  }
                />
                On
              </label>
            </PrefRow>
            <p className="pref-note">
              Tabs, splits, names, colors, working directories and recent
              scrollback save automatically (scrollback is capped per pane and
              across the layout; the session file can contain terminal output).
              Empty shell means your login shell ($SHELL); shell changes apply
              to new panes. Paste Slowly sends the clipboard this many bytes at
              a time with this pause, for serial links that drop a burst of
              input; it sends plain text, never bracketed-paste escapes. Always
              paste slowly makes the ordinary paste chords slow too.
            </p>
            <button
              className="pref-button"
              onClick={() =>
                void bridge
                  .clearSession()
                  .catch((err: unknown) => setError(String(err)))
              }
            >
              Forget saved session
            </button>
          </section>
        ) : null}
        {category === "shortcuts" ? (
          <section className="pref-group">
            <h3>Shortcuts</h3>
            <dl className="shortcuts">
              <dt>{mod}Shift+N</dt>
              <dd>New window</dd>
              <dt>{mod}Shift+T</dt>
              <dd>New tab</dd>
              <dt>{mod}Shift+W</dt>
              <dd>Close pane, or tab when last</dd>
              <dt>Ctrl+Tab</dt>
              <dd>Next tab (Shift = previous)</dd>
              <dt>{mod}1…9</dt>
              <dd>Jump to tab</dd>
              {IS_MAC ? (
                <>
                  <dt>⌘D</dt>
                  <dd>Split right</dd>
                  <dt>⌘⇧D</dt>
                  <dd>Split down</dd>
                  <dt>⌘⌥ arrows</dt>
                  <dd>Focus pane</dd>
                  <dt>⌘⇧↩</dt>
                  <dd>Zoom / unzoom pane</dd>
                </>
              ) : (
                <>
                  <dt>Ctrl+Shift+D</dt>
                  <dd>Split right</dd>
                  <dt>Ctrl+Shift+E</dt>
                  <dd>Split down</dd>
                  <dt>Alt+Shift+arrows</dt>
                  <dd>Focus pane</dd>
                  <dt>Ctrl+Shift+↩</dt>
                  <dd>Zoom / unzoom pane</dd>
                </>
              )}
              <dt>{mod},</dt>
              <dd>Settings</dd>
              <dt>{IS_MAC ? "⌘⇧P" : "Ctrl+Shift+P"}</dt>
              <dd>Command palette</dd>
              <dt>{IS_MAC ? "⌘C / ⌘V" : "Ctrl+Shift+C / V"}</dt>
              <dd>Copy / paste</dd>
              <dt>{IS_MAC ? "⌘⌥V" : "Ctrl+Alt+V"}</dt>
              <dd>Paste slowly (serial links)</dd>
              <dt>{IS_MAC ? "⌘F" : "Ctrl+Shift+F"}</dt>
              <dd>Find in pane</dd>
              <dt>{IS_MAC ? "⌘K" : "Ctrl+Shift+K"}</dt>
              <dd>Clear scrollback</dd>
              <dt>{IS_MAC ? "⌘B" : "Ctrl+Shift+B"}</dt>
              <dd>Toggle tab sidebar</dd>
              <dt>{IS_MAC ? "⌘+click" : "Ctrl+click"}</dt>
              <dd>Open URL in browser</dd>
              <dt>{mod}Shift++ / -</dt>
              <dd>Zoom text in / out (session only)</dd>
              <dt>{mod}Shift+0</dt>
              <dd>Reset zoom</dd>
            </dl>
            <p className="pref-note">
              Tabs: drag between tabs to reorder, onto a pane's edge to merge
              the whole tab there (it leaves the bar), or right-click to rename,
              color, close; double-click empty bar space for a new tab. Panes:
              drag the ⠿ grip onto another pane's edge, onto a tab, or onto
              empty sidebar space; Alt+right-click inside a pane for its menu;
              double-click a divider to equalize it.
            </p>
          </section>
        ) : null}
        <footer className="settings-foot">
          {error ? (
            <span className="settings-error">{error}</span>
          ) : (
            <span>
              Changes apply immediately · saved to ~/.config/vert/config.toml
            </span>
          )}
        </footer>
      </div>
    </div>
  );
}
