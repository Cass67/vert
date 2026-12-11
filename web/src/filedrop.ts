// DOM-level file drop handling.
//
// Wails' native GTK drop chain (GtkDropTarget → HandlePlatformFileDrop →
// elementFromPoint lookup) silently misses drops on some builds, and its JS
// runtime does nothing with DOM drops on Linux. But the DOM drop event always
// arrives, and WebKitGTK exposes the dragged files to the page as
// text/uri-list — so we parse that and insert the paths ourselves. The native
// chain stays enabled as a belt-and-braces second source; isDuplicateDrop
// keeps the two from double-inserting.
import { shellQuotePaths } from "./wire";

let lastKey = "";
let lastAt = 0;
let emptyDropReported = false;

// True if these paths were already delivered moments ago by the other path.
export function isDuplicateDrop(paths: string[]): boolean {
  const key = paths.join("\u0000");
  const now = Date.now();
  const duplicate = key === lastKey && now - lastAt < 800;
  lastKey = key;
  lastAt = now;
  return duplicate;
}

export function installFileDrop(
  targetPane: () => string | null,
  write: (pane: string, text: string) => Promise<void>,
  notify: (message: string) => void,
): () => void {
  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault(); // never navigate the webview to the file
    const uris = (event.dataTransfer.getData("text/uri-list") || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#"));
    const paths = uris
      .filter((uri) => uri.startsWith("file://"))
      .map((uri) => {
        try {
          return decodeURIComponent(uri.slice("file://".length));
        } catch {
          return uri.slice("file://".length);
        }
      });
    if (paths.length === 0) {
      // Once per run, say what the webview actually gave us: an empty
      // uri-list means the next fix has to come from the native side.
      if (!emptyDropReported) {
        emptyDropReported = true;
        notify(
          `drop: webview exposed no file paths (uri-list: ${uris.length}, files: ${event.dataTransfer.files.length})`,
        );
      }
      return;
    }
    if (isDuplicateDrop(paths)) return;
    const pane = targetPane();
    if (!pane) return;
    void write(pane, shellQuotePaths(paths)).catch((error: unknown) =>
      notify(`drop write failed: ${String(error)}`),
    );
  };

  const onDragOver = (event: DragEvent) => {
    if (!event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
  };

  // Capture phase: run before the Wails runtime's own listeners so our
  // preventDefault and uri-list read see the event untouched.
  document.addEventListener("drop", onDrop, true);
  document.addEventListener("dragover", onDragOver, true);
  return () => {
    document.removeEventListener("drop", onDrop, true);
    document.removeEventListener("dragover", onDragOver, true);
  };
}
