// Wails bridge.
//
// The window has no HTTP server behind it: the frontend calls the bound Go
// services by method name and receives shell output as application events.
import { Call, Events } from "/wails/runtime.js";
import type { SaveLayout, SavedLayout } from "./session";

const TERM = "vert/internal/term.Service";
const CONFIG = "vert/internal/config.Service";
const SESSION = "vert/internal/session.Service";
const WINDOWS = "vert/internal/windows.Service";

// Go tags each terminal window in its URL. The term service routes pane
// output and file drops back to this id so windows never see each other's
// shells.
const WINDOW_ID = new URLSearchParams(window.location.search).get("w") ?? "";

// TermEvent.data is base64: binary-safe (UTF-8 split across frames survives)
// and cheap to JSON-encode (no \u001b escaping of every control byte).
export type TermEvent = { id: string; data?: string; closed?: boolean };

export type Config = {
  font_family: string;
  font_size: number;
  scrollback: number;
  shell: string;
  theme: string;
  tab_side: "left" | "right";
  cursor_blink: boolean;
  cursor_style: "block" | "underline" | "bar";
  restore_session: boolean;
  gpu_renderer: boolean;
  slow_paste_delay_ms: number;
  slow_paste_chunk: number;
  slow_paste_default: boolean;
  sidebar_width: number;
  sidebar_hidden: boolean;
};

export const DEFAULT_CONFIG: Config = {
  font_family: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  font_size: 13,
  scrollback: 5000,
  shell: "",
  theme: "vert-dark",
  tab_side: "left",
  cursor_blink: true,
  cursor_style: "block",
  restore_session: true,
  gpu_renderer: false,
  slow_paste_delay_ms: 20,
  slow_paste_chunk: 16,
  slow_paste_default: false,
  sidebar_width: 220,
  sidebar_hidden: false,
};

// Wails delivers a payload as event.data, sometimes wrapped in an array.
function payload<T>(event: unknown): T {
  const data = (event as { data?: unknown })?.data;
  return (Array.isArray(data) ? data[0] : data) as T;
}

export const bridge = {
  start: (id: string, rows: number, cols: number, cwd: string) =>
    Call.ByName(
      `${TERM}.Start`,
      id,
      rows,
      cols,
      cwd,
      WINDOW_ID,
    ) as Promise<void>,
  write: (id: string, data: string) =>
    Call.ByName(`${TERM}.Write`, id, data) as Promise<void>,
  writeSlow: (id: string, data: string, delayMS: number, chunk: number) =>
    Call.ByName(`${TERM}.WriteSlow`, id, data, delayMS, chunk) as Promise<void>,
  resize: (id: string, rows: number, cols: number) =>
    Call.ByName(`${TERM}.Resize`, id, rows, cols) as Promise<void>,
  close: (id: string) => Call.ByName(`${TERM}.Close`, id) as Promise<void>,
  cwd: (id: string) => Call.ByName(`${TERM}.CWD`, id) as Promise<string>,

  newWindow: () => Call.ByName(`${WINDOWS}.NewWindow`) as Promise<void>,
  openURL: (url: string) =>
    Call.ByName(`${WINDOWS}.OpenURL`, url) as Promise<void>,

  config: () => Call.ByName(`${CONFIG}.Get`) as Promise<Config>,
  saveConfig: (cfg: Config) =>
    Call.ByName(`${CONFIG}.Save`, cfg) as Promise<Config>,
  openSettings: () => Call.ByName(`${CONFIG}.Open`) as Promise<void>,
  onConfig: (fn: (cfg: Config) => void) =>
    Events.On("vert:config", (event: unknown) => fn(payload<Config>(event))),

  saveSession: (layout: SaveLayout) =>
    Call.ByName(`${SESSION}.Save`, layout) as Promise<void>,
  loadSession: () => Call.ByName(`${SESSION}.Load`) as Promise<SavedLayout>,
  clearSession: () => Call.ByName(`${SESSION}.Clear`) as Promise<void>,

  // OS file drags arrive as a window event, not DOM drops: the webview
  // swallows them (and without interception would navigate to the file,
  // killing the app).
  onFilesDropped: (fn: (paths: string[]) => void) =>
    Events.On("vert:files", (event: unknown) => {
      const data = (event as { data?: unknown })?.data;
      const raw =
        Array.isArray(data) && Array.isArray(data[0]) ? data[0] : data;
      fn(
        Array.isArray(raw)
          ? raw.filter((v): v is string => typeof v === "string")
          : [],
      );
    }),

  onTerm: (fn: (event: TermEvent) => void) =>
    Events.On("vert:term", (event: unknown) => fn(payload<TermEvent>(event))),
};
