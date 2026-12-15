import { useEffect, useRef, useState } from "react";
import { Clipboard } from "/wails/runtime.js";
import { FitAddon } from "xterm-addon-fit";
import { WebLinksAddon } from "xterm-addon-web-links";
import { WebglAddon } from "xterm-addon-webgl";
import { SearchAddon, type ISearchOptions } from "xterm-addon-search";
import { Terminal } from "xterm";
import { bridge, type Config } from "../bridge";
import { consumeSoftwareGLNotice, probeWebGL } from "../gl";
import { IS_MAC } from "../platform";
import { themeByName } from "../theme";
import { registerScrollbackPane, restoredScrollbackText } from "../scrollback";
import { b64ToBytes, pasteText } from "../wire";

type Props = {
  id: string;
  cwd: string;
  scrollback?: string;
  config: Config;
  focused: boolean;
  showRing: boolean;
  closable: boolean;
  onClose: () => void;
  onFocus: () => void;
  onTitle: (title: string) => void;
  onNotify: (message: string) => void;
  onDragStart: (event: React.PointerEvent) => void;
  onMenu: (pos: {
    clientX: number;
    clientY: number;
    selection?: boolean;
  }) => void;
};

// TerminalPane is one shell: an xterm.js instance wired to one backend PTY.
// The pane lives as long as its id does; App's pane layer portals it into
// whatever slot it currently occupies, so splits, zoom and moves across
// tabs never unmount it — the shell and its scrollback survive.
export function TerminalPane({
  id,
  cwd,
  scrollback = "",
  config,
  focused,
  showRing,
  closable,
  onClose,
  onFocus,
  onTitle,
  onNotify,
  onDragStart,
  onMenu,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const resizeRef = useRef<() => void>(() => {});
  const restartRef = useRef<() => void>(() => {});
  const searchRef = useRef<SearchAddon | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [exited, setExited] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchCase, setSearchCase] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchResults, setSearchResults] = useState<{
    index: number;
    count: number;
  } | null>(null);
  // Latest callbacks without re-running the spawn effect.
  const onTitleRef = useRef(onTitle);
  onTitleRef.current = onTitle;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  // The pane's starting directory is fixed at creation; restored panes get
  // their saved cwd, new ones "" (home).
  const cwdRef = useRef(cwd);
  cwdRef.current = cwd;
  // GPU renderer is opt-in (config): it needs a hardware GL context, and the
  // pinned xterm-addon-webgl build is patched at build time for atlas, mipmap
  // and fractional-scaling glyph defects.
  const gpuRef = useRef(config.gpu_renderer);
  gpuRef.current = config.gpu_renderer;
  // Slow paste pacing, read at paste time so settings changes apply without
  // restarting the shell.
  const slowPasteRef = useRef({
    delay: config.slow_paste_delay_ms,
    chunk: config.slow_paste_chunk,
    always: config.slow_paste_default,
  });
  slowPasteRef.current = {
    delay: config.slow_paste_delay_ms,
    chunk: config.slow_paste_chunk,
    always: config.slow_paste_default,
  };
  const webglRef = useRef<WebglAddon | null>(null);
  const disposeWebgl = () => {
    webglRef.current?.dispose();
    webglRef.current = null;
  };
  const enableWebgl = (term: Terminal) => {
    // Refuse software GL up front: llvmpipe-backed WebGL is slower than
    // xterm's canvas renderer, so enabling it would only hurt.
    const gl = probeWebGL();
    if (!gl.available || gl.software) {
      console.info(
        `GPU rendering skipped (${gl.available ? `software GL: ${gl.renderer}` : "no WebGL"}) — using canvas`,
      );
      if (consumeSoftwareGLNotice()) {
        onNotifyRef.current(
          `GPU rendering unavailable (${gl.available ? `software GL: ${gl.renderer}` : "no WebGL"}) — using canvas renderer`,
        );
      }
      return;
    }
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => {
        webgl.dispose();
        if (webglRef.current === webgl) webglRef.current = null;
      });
      term.loadAddon(webgl);
      webglRef.current = webgl;
    } catch (error) {
      console.warn("webgl renderer unavailable, using canvas", error);
    }
  };

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    element.replaceChildren();
    let disposed = false;
    let started = false;
    let isExited = false;
    let pendingInput = "";
    let resizeFrame = 0;
    let backendRows = 0;
    let backendCols = 0;
    const term = new Terminal({
      allowProposedApi: true,
      convertEol: false,
      cursorBlink: config.cursor_blink,
      cursorStyle: config.cursor_style,
      fontFamily: config.font_family,
      fontSize: config.font_size,
      scrollback: config.scrollback,
      theme: themeByName(config.theme).term,
    });
    termRef.current = term;
    const fit = new FitAddon();
    term.loadAddon(fit);
    const search = new SearchAddon();
    term.loadAddon(search);
    searchRef.current = search;
    const searchSub = search.onDidChangeResults((res) =>
      setSearchResults({ index: res.resultIndex, count: res.resultCount }),
    );
    term.loadAddon(
      new WebLinksAddon((event, uri) => {
        if (!(IS_MAC ? event.metaKey : event.ctrlKey)) return;
        event.preventDefault();
        void bridge
          .openURL(uri)
          .catch((error: unknown) => onNotifyRef.current(String(error)));
      }),
    );
    term.open(element);
    const unregisterScrollback = registerScrollbackPane(id, term);
    // Restored history is written before the shell spawns so it sits above
    // the new prompt and arrives in the same xterm write queue as PTY output.
    if (scrollback) term.write(restoredScrollbackText(scrollback));

    if (gpuRef.current) {
      enableWebgl(term);
      // If a custom font finishes loading after the initial measurement,
      // discard the atlas built from the fallback metrics and refit.
      void document.fonts?.ready.then(() => {
        if (disposed || !webglRef.current) return;
        webglRef.current.clearTextureAtlas();
        term.refresh(0, term.rows - 1);
        resize();
      });
    }

    const resize = () => {
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = 0;
        if (element.closest(".terminal-workspace.resizing")) return;
        if (element.clientWidth < 2 || element.clientHeight < 2) return;
        fit.fit();
        if (
          started &&
          (term.rows !== backendRows || term.cols !== backendCols)
        ) {
          backendRows = term.rows;
          backendCols = term.cols;
          void bridge
            .resize(id, term.rows, term.cols)
            .catch((error: unknown) => onNotifyRef.current(String(error)));
        }
      });
    };
    resizeRef.current = resize;
    const offEvent = bridge.onTerm((event) => {
      if (event.id !== id) return;
      // Frames are base64 raw PTY bytes; xterm treats Uint8Array as UTF-8
      // and keeps decoder state across writes, so multi-byte characters
      // split across frames decode correctly. (Strings would be read as
      // UTF-16 and mojibake every non-ASCII byte.)
      if (event.data) term.write(b64ToBytes(event.data));
      if (event.closed) {
        started = false;
        isExited = true;
        setExited(true);
        term.writeln("\r\n[process exited]");
      }
    });
    const write = (data: string) => {
      void bridge
        .write(id, data)
        .catch((error: unknown) => onNotifyRef.current(String(error)));
    };
    const input = term.onData((data) => {
      if (!started) {
        if (isExited) {
          if (data === "\r" || data === "\n") restart();
          return;
        }
        pendingInput += data;
        return;
      }
      write(data);
    });
    const title = term.onTitleChange((t) => onTitleRef.current(t));
    // Paste comes from the native clipboard; slow paste hands the same bytes
    // to Go, which writes them a chunk at a time for links that cannot take
    // a burst (serial consoles). Nothing is written here until the clipboard
    // read returns, and typing meanwhile is queued behind it by the shell.
    const paste = (slow: boolean) => {
      void Clipboard.Text()
        .then((text) => {
          if (!text) return;
          const { delay, chunk, always } = slowPasteRef.current;
          if (!slow && !always) {
            term.paste(text);
            return;
          }
          // Slow paste is for dumb targets (a serial console, a bootloader
          // prompt). Bracketed-paste markers would reach those as literal
          // escape bytes, so this path sends plain text only.
          return bridge
            .writeSlow(id, pasteText(text, false), delay, chunk)
            .catch((error: unknown) =>
              onNotifyRef.current(`slow paste: ${String(error)}`),
            );
        })
        .catch((error: unknown) =>
          onNotifyRef.current(`paste failed: ${String(error)}`),
        );
    };
    term.attachCustomKeyEventHandler((event) =>
      handleCopyPaste(event, term, paste, onNotifyRef.current),
    );
    // App's menu and global shortcut reach the pane through this event, the
    // same way layout changes reach it through terminal-resize-end.
    const paneEl = element.closest<HTMLElement>(".terminal-pane");
    const onPasteEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ slow?: boolean }>).detail;
      paste(detail?.slow === true);
      // The menu that asked for this has taken focus; typing should land in
      // the shell again.
      term.focus();
    };
    paneEl?.addEventListener("terminal-paste", onPasteEvent);
    const onCopyEvent = () => {
      const selection = term.getSelection();
      if (!selection) return;
      void Clipboard.SetText(selection).catch((error: unknown) =>
        onNotifyRef.current(`copy failed: ${String(error)}`),
      );
      term.focus();
    };
    paneEl?.addEventListener("terminal-copy", onCopyEvent);
    const onClearEvent = () => {
      term.clear();
      term.focus();
    };
    paneEl?.addEventListener("terminal-clear", onClearEvent);
    const onRestartEvent = () => {
      restart();
    };
    paneEl?.addEventListener("terminal-restart", onRestartEvent);
    const onSearchEvent = () => {
      const sel = term.getSelection();
      if (sel && !sel.includes("\n")) setSearchQuery(sel);
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
    };
    paneEl?.addEventListener("terminal-search", onSearchEvent);
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    const workspace = element.closest(".terminal-workspace");
    workspace?.addEventListener("terminal-resize-end", resize);
    if (element.clientWidth >= 2 && element.clientHeight >= 2) fit.fit();
    backendRows = term.rows;
    backendCols = term.cols;
    const spawn = () => {
      void bridge
        .start(id, term.rows, term.cols, cwdRef.current)
        .then(() => {
          if (disposed) {
            void bridge.close(id);
            return;
          }
          started = true;
          isExited = false;
          setExited(false);
          resize();
          if (pendingInput) {
            write(pendingInput);
            pendingInput = "";
          }
        })
        .catch((error: unknown) => {
          if (!disposed) onNotifyRef.current(String(error));
        });
    };
    const restart = () => {
      if (started || disposed) return;
      pendingInput = "";
      isExited = false;
      setExited(false);
      term.write("\r\n");
      spawn();
      term.focus();
    };
    restartRef.current = restart;
    spawn();

    return () => {
      disposed = true;
      cancelAnimationFrame(resizeFrame);
      observer.disconnect();
      workspace?.removeEventListener("terminal-resize-end", resize);
      paneEl?.removeEventListener("terminal-paste", onPasteEvent);
      paneEl?.removeEventListener("terminal-copy", onCopyEvent);
      paneEl?.removeEventListener("terminal-clear", onClearEvent);
      paneEl?.removeEventListener("terminal-restart", onRestartEvent);
      paneEl?.removeEventListener("terminal-search", onSearchEvent);
      input.dispose();
      title.dispose();
      offEvent();
      restartRef.current = () => {};
      resizeRef.current = () => {};
      searchSub.dispose();
      searchRef.current = null;
      termRef.current = null;
      unregisterScrollback();
      disposeWebgl();
      term.dispose();
      element.replaceChildren();
      // Unmount means the pane is gone for good: end its shell.
      void bridge.close(id);
    };
    // Spawn once per pane id; settings apply through the effect below.
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Live settings: font, theme, scrollback apply without restarting shells.
  // A font change must rebuild the GPU glyph atlas — a stale one mixes old
  // and new metrics, which shows up as broken characters.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const term = termRef.current;
      if (!term) return;
      const fontChanged =
        term.options.fontFamily !== config.font_family ||
        term.options.fontSize !== config.font_size;
      term.options.theme = themeByName(config.theme).term;
      term.options.fontFamily = config.font_family;
      term.options.fontSize = config.font_size;
      term.options.scrollback = config.scrollback;
      term.options.cursorBlink = config.cursor_blink;
      term.options.cursorStyle = config.cursor_style;
      if (webglRef.current && (fontChanged || !config.gpu_renderer)) {
        disposeWebgl();
      }
      if (config.gpu_renderer && !webglRef.current) {
        enableWebgl(term);
      }
      term.refresh(0, term.rows - 1);
      resizeRef.current();
    });
    return () => cancelAnimationFrame(frame);
    // enableWebgl/disposeWebgl only touch refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config]);

  const searchOptions = (incremental = false): ISearchOptions => ({
    caseSensitive: searchCase,
    regex: searchRegex,
    incremental,
    decorations: {
      matchBackground: "#4a4a2a",
      matchOverviewRuler: "#888844",
      activeMatchBackground: "#7aa2f7",
      activeMatchColorOverviewRuler: "#7aa2f7",
    },
  });

  const closeSearch = () => {
    setSearchOpen(false);
    searchRef.current?.clearDecorations();
    setSearchResults(null);
    termRef.current?.focus();
  };

  useEffect(() => {
    if (!searchOpen) {
      searchRef.current?.clearDecorations();
      setSearchResults(null);
      return;
    }
    if (!searchQuery) {
      searchRef.current?.clearDecorations();
      setSearchResults(null);
      return;
    }
    try {
      searchRef.current?.findNext(searchQuery, searchOptions(true));
    } catch {
      setSearchResults({ index: -1, count: 0 });
    }
    // searchOptions is intentionally read from current state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen, searchQuery, searchCase, searchRegex]);

  // Focus follows the active pane (tab switch, split, click).
  useEffect(() => {
    if (focused && !searchOpen) termRef.current?.focus();
  }, [focused, searchOpen]);

  return (
    <div
      className={`terminal-pane ${showRing && focused ? "active" : ""}`}
      data-term-pane={id}
      onFocus={onFocus}
      onMouseDown={onFocus}
      onContextMenu={(event) => {
        // A selection makes right-click a copy request, which is what every
        // other terminal does; xterm itself keeps the selection through a
        // right-click for exactly this reason. Otherwise the pane menu opens,
        // except while the program in the pane is using the mouse (vim with
        // mouse=a, mc, htop): that right-click belongs to the program.
        const chrome = (event.target as HTMLElement).closest(".pane-chrome");
        const selection = termRef.current?.hasSelection() ?? false;
        const tracking =
          (termRef.current?.modes.mouseTrackingMode ?? "none") !== "none";
        if (!event.altKey && !chrome && !selection && tracking) return;
        event.preventDefault();
        event.stopPropagation();
        onMenu({
          clientX: event.clientX,
          clientY: event.clientY,
          selection,
        });
      }}
    >
      <div ref={host} className="terminal-host" />
      {exited ? (
        <div className="pane-exited-banner">
          <span>Process exited — press Enter to restart</span>
          <button
            type="button"
            className="pane-exited-btn"
            onClick={() => restartRef.current()}
          >
            Restart
          </button>
        </div>
      ) : null}
      {searchOpen ? (
        <div className="pane-search" onMouseDown={(e) => e.stopPropagation()}>
          <input
            ref={searchInputRef}
            className="pane-search-input"
            type="text"
            placeholder="Find…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                try {
                  if (e.shiftKey) {
                    searchRef.current?.findPrevious(
                      searchQuery,
                      searchOptions(false),
                    );
                  } else {
                    searchRef.current?.findNext(
                      searchQuery,
                      searchOptions(false),
                    );
                  }
                } catch {
                  setSearchResults({ index: -1, count: 0 });
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                closeSearch();
              }
            }}
          />
          <span className="pane-search-count">
            {!searchQuery
              ? ""
              : searchResults && searchResults.count > 0
                ? `${
                    searchResults.index >= 0 ? searchResults.index + 1 : "?"
                  }/${searchResults.count}`
                : "0/0"}
          </span>
          <button
            type="button"
            className={`pane-search-btn ${searchCase ? "active" : ""}`}
            title="Case sensitive"
            onClick={() => setSearchCase((v) => !v)}
          >
            Aa
          </button>
          <button
            type="button"
            className={`pane-search-btn ${searchRegex ? "active" : ""}`}
            title="Regex"
            onClick={() => setSearchRegex((v) => !v)}
          >
            .*
          </button>
          <button
            type="button"
            className="pane-search-btn"
            title="Previous match"
            onClick={() => {
              try {
                searchRef.current?.findPrevious(
                  searchQuery,
                  searchOptions(false),
                );
              } catch {
                setSearchResults({ index: -1, count: 0 });
              }
            }}
          >
            ↑
          </button>
          <button
            type="button"
            className="pane-search-btn"
            title="Next match"
            onClick={() => {
              try {
                searchRef.current?.findNext(searchQuery, searchOptions(false));
              } catch {
                setSearchResults({ index: -1, count: 0 });
              }
            }}
          >
            ↓
          </button>
          <button
            type="button"
            className="pane-search-btn"
            title="Close search"
            onClick={closeSearch}
          >
            ×
          </button>
        </div>
      ) : null}
      <div className="pane-chrome pane-controls">
        <button
          className="pane-grip"
          title="Drag to move this pane · right-click for the pane menu"
          onPointerDown={onDragStart}
        >
          ⠿
        </button>
        {closable ? (
          <button
            aria-label="Close this pane"
            className="terminal-pane-close"
            onClick={onClose}
            title="Close this pane"
          >
            ×
          </button>
        ) : null}
      </div>
    </div>
  );
}

// Copy/paste through Wails' native clipboard: the web Clipboard API needs
// permissions a webview never grants (WebKitGTK rejects readText outright),
// while the native path is the same pasteboard the rest of the OS uses.
// Plain Ctrl+C stays SIGINT on Linux; copy is Ctrl+Shift+C there and ⌘C on
// macOS. The slow-paste chord (Ctrl+Alt+V / ⌘⌥V) sends the same text paced,
// for serial links that cannot take a burst.
function handleCopyPaste(
  event: KeyboardEvent,
  term: Terminal,
  paste: (slow: boolean) => void,
  notify: (message: string) => void,
): boolean {
  if (event.type !== "keydown") return true;
  const key = event.key.toLowerCase();
  const copy = IS_MAC
    ? event.metaKey && !event.ctrlKey && !event.shiftKey && key === "c"
    : event.ctrlKey && event.shiftKey && key === "c";
  if (copy && term.hasSelection()) {
    // xterm's own key handler never runs for a key we return false on, which
    // means it also does not call preventDefault: without it the webview
    // would run its native copy on top of this one.
    event.preventDefault();
    void Clipboard.SetText(term.getSelection()).catch((error: unknown) =>
      notify(`copy failed: ${String(error)}`),
    );
    return false;
  }
  const slowPaste = IS_MAC
    ? event.metaKey && event.altKey && !event.ctrlKey && !event.shiftKey
    : event.ctrlKey && event.altKey && !event.shiftKey;
  if (slowPaste && key === "v") {
    event.preventDefault();
    paste(true);
    return false;
  }
  const fastPaste = IS_MAC
    ? event.metaKey && !event.ctrlKey && !event.altKey && key === "v"
    : event.ctrlKey && event.shiftKey && !event.altKey && key === "v";
  if (fastPaste) {
    // WebKit maps ⌘V / Ctrl+Shift+V to a native paste, which xterm's own
    // paste handler already forwards to the shell. Letting the default run
    // as well made every paste arrive twice.
    event.preventDefault();
    paste(false);
    return false;
  }
  return true;
}
