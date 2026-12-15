// Serialises live xterm buffers into the session file and writes restored
// text back into a fresh pane. The registry is keyed by pane id because App
// saves the layout but TerminalPane owns the xterm instance (and therefore
// the scrollback).
import type { Terminal } from "xterm";

const MAX_LINES = 5000;
const MAX_CHARS = 256 * 1024;
const MAX_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const encoder = new TextEncoder();

const panes = new Map<string, Terminal>();

// registerScrollbackPane lets App collect a pane's buffer at save time. The
// returned cleanup only removes the entry if it still points at term, so a
// fast close/remount of the same pane id cannot unregister the new terminal.
export function registerScrollbackPane(id: string, term: Terminal): () => void {
  panes.set(id, term);
  return () => {
    if (panes.get(id) === term) panes.delete(id);
  };
}

// serializeScrollback returns the normal buffer's visible text, keeping the
// most recent lines within the per-pane caps. The alternate buffer is skipped:
// a restored shell starts on the normal screen, so a vim/htop frame from the
// old process would be misleading noise.
export function serializeScrollback(term: Terminal): string {
  const buffer = term.buffer.normal;
  if (!buffer || buffer.length === 0) return "";

  // Skip blank rows below the last output; xterm's screen has unused rows at
  // the bottom, and restoring them would add a block of empty lines.
  let y = buffer.length - 1;
  for (; y >= 0; y--) {
    const line = buffer.getLine(y);
    const text = line ? line.translateToString(true) : "";
    if (text !== "") break;
  }
  if (y < 0) return "";

  const lines: string[] = [];
  let chars = 0;
  for (; y >= 0; y--) {
    const line = buffer.getLine(y);
    let text = line ? line.translateToString(true) : "";
    if (lines.length === 0 && text.length > MAX_CHARS) {
      text = text.slice(text.length - MAX_CHARS);
    }
    if (lines.length >= MAX_LINES) break;
    if (lines.length > 0 && chars + text.length + 1 > MAX_CHARS) break;
    lines.push(text);
    chars += text.length + 1;
  }
  lines.reverse();

  // UTF-8 bytes can be larger than the JS string length for non-ASCII text.
  // Drop whole lines from the oldest end until the encoded tail fits.
  let bytes = encoder.encode(lines.join("\n")).length;
  let drop = 0;
  while (bytes > MAX_BYTES && drop < lines.length) {
    bytes -= encoder.encode(lines[drop]).length;
    if (drop < lines.length - 1) bytes -= 1;
    drop++;
  }
  if (drop > 0) lines.splice(0, drop);
  return lines.join("\n");
}

// collectScrollbacks returns the live scrollback for every requested pane id,
// bounded so a window full of busy shells cannot produce a multi-megabyte IPC
// payload. Go clamps again before writing the session file.
export function collectScrollbacks(ids: string[]): Record<string, string> {
  const result: Record<string, string> = {};
  let remaining = MAX_TOTAL_BYTES;
  for (const id of ids) {
    const term = panes.get(id);
    if (!term || remaining <= 0) continue;
    try {
      const text = serializeScrollback(term);
      if (!text) continue;
      const bytes = encoder.encode(text).length;
      if (bytes > remaining) continue;
      result[id] = text;
      remaining -= bytes;
    } catch (error) {
      console.warn("scrollback capture failed", id, error);
    }
  }
  return result;
}

// restoredScrollbackText normalises saved text for term.write: lines become
// CRLF so xterm's parser starts each restored line at column 0, and the final
// line ends with a newline so the new shell's prompt begins on its own row.
export function restoredScrollbackText(saved: string): string {
  if (!saved) return "";
  const normalised = saved
    .replace(/\r\n?/g, "\n")
    // Buffer lines should hold printable cells, but strip stray C0 controls
    // (except newline) so restored text cannot inject terminal escapes.
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ")
    .replace(/\n/g, "\r\n");
  return normalised.endsWith("\r\n") ? normalised : `${normalised}\r\n`;
}
