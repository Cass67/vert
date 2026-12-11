// Wire decoding for terminal frames. The Go side base64-encodes raw PTY
// bytes; xterm.js treats Uint8Array input as UTF-8 (with decoder state kept
// across writes, so sequences split across frames survive) but treats string
// input as UTF-16 — so atob's byte string must become bytes, never a string.
export function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i) & 0xff;
  }
  return bytes;
}

// Dropped files land in the shell as typed text, the way iTerm2 and GNOME
// Terminal do it: single-quoted so spaces and friends survive, with the
// only embedded-quote escape the shell has.
export function shellQuotePaths(paths: string[]): string {
  return `${paths.map((p) => `'${p.replace(/'/g, `'\\''`)}'`).join(" ")} `;
}

// What xterm does to a paste before it reaches the shell: line endings become
// CR, and apps that negotiated bracketed paste get the 200~/201~ wrapper so
// they can tell a paste from typing. Slow paste sends the same bytes it would
// have sent all at once, just paced, so it must transform them the same way.
export function pasteText(text: string, bracketed: boolean): string {
  const normalized = text.replace(/\r?\n/g, "\r");
  return bracketed ? `\x1b[200~${normalized}\x1b[201~` : normalized;
}
