import { expect, test } from "bun:test";
import { b64ToBytes, pasteText, shellQuotePaths } from "./wire";

// The full encoding contract: Go base64s raw PTY bytes, the frontend turns
// them back into exactly those bytes for xterm's UTF-8 decoder. A byte
// string written as-is (the old bug) would mojibake every non-ASCII char.
test("base64 round trips UTF-8 bytes exactly", () => {
  const original = "é│▶ ok\n";
  const utf8 = new TextEncoder().encode(original);
  let b64 = "";
  for (const byte of utf8) b64 += String.fromCharCode(byte);
  b64 = btoa(b64);

  const bytes = b64ToBytes(b64);
  expect(bytes).toBeInstanceOf(Uint8Array);
  expect(new TextDecoder().decode(bytes)).toBe(original);
});

test("dropped paths are quoted for the shell", () => {
  expect(shellQuotePaths(["/home/cass/photo.png"])).toBe(
    "'/home/cass/photo.png' ",
  );
  expect(shellQuotePaths(["/tmp/my photo.png", "/tmp/it's.png"])).toBe(
    `'/tmp/my photo.png' '/tmp/it'\\''s.png' `,
  );
  expect(shellQuotePaths([])).toBe(" ");
});

test("slow paste sends exactly what a fast paste would", () => {
  // LF and CRLF both become CR, as xterm's own paste does; a shell would
  // otherwise see ^J instead of Enter.
  expect(pasteText("a\nb\r\nc", false)).toBe("a\rb\rc");
  // Bracketed-paste apps get the wrapper, so line-based editors treat the
  // pasted text as one block rather than as typed keys.
  expect(pasteText("a\nb", true)).toBe("\x1b[200~a\rb\x1b[201~");
  // Nothing to paste is nothing to send.
  expect(pasteText("", false)).toBe("");
});

test("empty and binary frames survive", () => {
  expect(b64ToBytes("").length).toBe(0);
  // \x1b (ESC) and \x00 must pass through untouched, not become U+FFFD.
  const bytes = b64ToBytes(btoa("\x1b[0m\x00"));
  expect(Array.from(bytes)).toEqual([0x1b, 0x5b, 0x30, 0x6d, 0x00]);
});
