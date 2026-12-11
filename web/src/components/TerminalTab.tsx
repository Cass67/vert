import { useRef } from "react";
import { isPane, setRatio, type SplitNode, type SplitPath } from "../split";

type Props = {
  tabID: string;
  tree: SplitNode;
  zoom: string | null;
  registerSlot: (id: string) => (element: HTMLDivElement | null) => void;
  onTreeChange: (tree: SplitNode) => void;
};

// TerminalTab is pure structure now: the slot divs panes attach to and the
// dividers between them. The panes themselves live in App's pane layer so
// they survive moves across trees and tabs.
export function TerminalTab({
  tabID,
  tree,
  zoom,
  registerSlot,
  onTreeChange,
}: Props) {
  const frameRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef(tree);
  treeRef.current = tree;

  // A divider drags along its own axis, measured against the tab so a nested
  // split still tracks the pointer. Double-click equalizes it.
  const startDrag =
    (path: SplitPath, dir: "row" | "col", element: HTMLElement | null) =>
    (event: React.PointerEvent) => {
      event.preventDefault();
      const split = element?.parentElement;
      const first = element?.previousElementSibling as HTMLElement | null;
      const second = element?.nextElementSibling as HTMLElement | null;
      const box = split?.getBoundingClientRect();
      if (!box || !first || !second) return;
      const workspace = frameRef.current;
      workspace?.classList.add("resizing");
      let frame = 0;
      let nextRatio: number | null = null;
      let appliedRatio: number | null = null;
      const apply = () => {
        frame = 0;
        if (nextRatio === null) return;
        const ratio = Math.max(0.1, Math.min(0.9, nextRatio));
        nextRatio = null;
        appliedRatio = ratio;
        first.style.flex = `${ratio} 1 0px`;
        second.style.flex = `${1 - ratio} 1 0px`;
      };
      const move = (pointer: PointerEvent) => {
        nextRatio =
          dir === "row"
            ? (pointer.clientX - box.left) / box.width
            : (pointer.clientY - box.top) / box.height;
        if (!frame) frame = requestAnimationFrame(apply);
      };
      const stop = () => {
        if (frame) {
          cancelAnimationFrame(frame);
          apply();
        }
        if (appliedRatio !== null) {
          const ratio = appliedRatio;
          onTreeChange(setRatio(treeRef.current, path, ratio));
        }
        workspace?.classList.remove("resizing");
        requestAnimationFrame(() =>
          workspace?.dispatchEvent(new Event("terminal-resize-end")),
        );
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", stop);
        window.removeEventListener("pointercancel", stop);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", stop);
      window.addEventListener("pointercancel", stop);
    };

  const slot = (id: string) => (
    <div
      className="terminal-pane-slot"
      data-pane-id={id}
      key={id}
      ref={registerSlot(id)}
    />
  );

  const render = (node: SplitNode, path: SplitPath = []): React.ReactNode => {
    if (isPane(node)) return slot(node.id);
    return (
      <div
        className={`terminal-split ${node.dir}`}
        key={path.join(".") || "root"}
      >
        <div style={{ flex: `${node.ratio} 1 0` }} className="terminal-branch">
          {render(node.first, [...path, "first"])}
        </div>
        <div
          className={`terminal-divider ${node.dir}`}
          onPointerDown={(event) =>
            startDrag(path, node.dir, event.currentTarget)(event)
          }
          onDoubleClick={() =>
            onTreeChange(setRatio(treeRef.current, path, 0.5))
          }
          role="separator"
          title="Drag to resize · double-click to equalize"
        />
        <div
          style={{ flex: `${1 - node.ratio} 1 0` }}
          className="terminal-branch"
        >
          {render(node.second, [...path, "second"])}
        </div>
      </div>
    );
  };

  return (
    <section className="terminal-workspace" ref={frameRef} data-tab-id={tabID}>
      <div className="terminal-tree">{zoom ? slot(zoom) : render(tree)}</div>
    </section>
  );
}
