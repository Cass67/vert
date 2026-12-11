// Color themes: one entry drives both the app chrome (CSS variables) and the
// xterm.js palette, so the terminal and its frame always match.
import type { ITheme } from "xterm";

export type Theme = {
  label: string;
  ui: {
    bg: string;
    panel: string;
    border: string;
    text: string;
    muted: string;
    accent: string;
    err: string;
  };
  term: ITheme;
};

export const THEMES: Record<string, Theme> = {
  "vert-dark": {
    label: "Vert Dark",
    ui: {
      bg: "#16181d",
      panel: "#1d2026",
      border: "#2a2e37",
      text: "#d6d9e0",
      muted: "#8b90a0",
      accent: "#7aa2f7",
      err: "#f7768e",
    },
    term: {
      background: "#16181d",
      foreground: "#d6d9e0",
      cursor: "#c0caf5",
      cursorAccent: "#16181d",
      selectionBackground: "#33467c",
      black: "#15161e",
      red: "#f7768e",
      green: "#9ece6a",
      yellow: "#e0af68",
      blue: "#7aa2f7",
      magenta: "#bb9af7",
      cyan: "#7dcfff",
      white: "#a9b1d6",
      brightBlack: "#414868",
      brightRed: "#f7768e",
      brightGreen: "#9ece6a",
      brightYellow: "#e0af68",
      brightBlue: "#7aa2f7",
      brightMagenta: "#bb9af7",
      brightCyan: "#7dcfff",
      brightWhite: "#c0caf5",
    },
  },
  "vert-light": {
    label: "Vert Light",
    ui: {
      bg: "#f5f6f8",
      panel: "#eceef1",
      border: "#d4d8de",
      text: "#24292f",
      muted: "#6e7681",
      accent: "#0969da",
      err: "#cf222e",
    },
    term: {
      background: "#f5f6f8",
      foreground: "#24292f",
      cursor: "#24292f",
      cursorAccent: "#f5f6f8",
      selectionBackground: "#b6d7ff",
      black: "#24292f",
      red: "#cf222e",
      green: "#116329",
      yellow: "#4d2d00",
      blue: "#0969da",
      magenta: "#8250df",
      cyan: "#1b7c83",
      white: "#6e7681",
      brightBlack: "#57606a",
      brightRed: "#a40e26",
      brightGreen: "#1a7f37",
      brightYellow: "#633c01",
      brightBlue: "#218bff",
      brightMagenta: "#a475f9",
      brightCyan: "#3192aa",
      brightWhite: "#8c959f",
    },
  },
  "solarized-dark": {
    label: "Solarized Dark",
    ui: {
      bg: "#002b36",
      panel: "#073642",
      border: "#124552",
      text: "#93a1a1",
      muted: "#657b83",
      accent: "#268bd2",
      err: "#dc322f",
    },
    term: {
      background: "#002b36",
      foreground: "#839496",
      cursor: "#93a1a1",
      cursorAccent: "#002b36",
      selectionBackground: "#073642",
      black: "#073642",
      red: "#dc322f",
      green: "#859900",
      yellow: "#b58900",
      blue: "#268bd2",
      magenta: "#d33682",
      cyan: "#2aa198",
      white: "#eee8d5",
      brightBlack: "#586e75",
      brightRed: "#cb4b16",
      brightGreen: "#586e75",
      brightYellow: "#657b83",
      brightBlue: "#839496",
      brightMagenta: "#6c71c4",
      brightCyan: "#93a1a1",
      brightWhite: "#fdf6e3",
    },
  },
};

export function themeByName(name: string): Theme {
  return THEMES[name] ?? THEMES["vert-dark"];
}

// Tab color palette (the dot in the sidebar). "" means no color.
export const TAB_COLORS = [
  "",
  "#f7768e",
  "#ff9e64",
  "#e0af68",
  "#9ece6a",
  "#73daca",
  "#7aa2f7",
  "#bb9af7",
  "#c0caf5",
];
