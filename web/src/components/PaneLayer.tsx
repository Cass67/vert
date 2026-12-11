import { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { TerminalPane } from "./TerminalPane";

// Split-tree changes and cross-tab moves insert and remove wrapper elements
// around panes. Keeping each pane in a detached, stable root lets that root
// move to its new slot — in another tree, another tab, or back after a zoom —
// without unmounting TerminalPane, closing its PTY, or losing scrollback.
// App renders one host per live pane; TerminalTab only provides slot targets.
//
// Visibility is gated on the root itself, not inherited from the tab page:
// a stale or mis-parented portal target must never paint another tab's pane.
export function TerminalPaneHost({
  target,
  visible,
  ...pane
}: React.ComponentProps<typeof TerminalPane> & {
  target: HTMLDivElement | null;
  visible: boolean;
}) {
  const [root] = useState(() => document.createElement("div"));

  useLayoutEffect(() => {
    root.className = "terminal-pane-mount";
    target?.appendChild(root);
  }, [root, target]);

  useLayoutEffect(() => {
    root.style.display = visible ? "" : "none";
  }, [root, visible]);

  useEffect(() => () => root.remove(), [root]);

  return createPortal(<TerminalPane {...pane} />, root);
}
