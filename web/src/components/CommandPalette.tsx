import { useEffect, useMemo, useRef, useState } from "react";
import { filterCommands, type PaletteCommand } from "../palette";

export { filterCommands };
export type { PaletteCommand };

type Props = {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
};

// CommandPalette is a modal fuzzy command list: type to filter, arrows to
// move, Enter to run, Escape (or a backdrop click) to dismiss. Running a
// command always closes the palette, so the action lands on the terminal.
export function CommandPalette({ open, commands, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(
    () => filterCommands(commands, query),
    [commands, query],
  );

  // Every open starts clean: empty query, first row highlighted.
  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelected(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  // Keep the selection in range as the query narrows the list.
  useEffect(() => {
    setSelected((current) =>
      current < matches.length ? current : Math.max(0, matches.length - 1),
    );
  }, [matches]);

  // Keep the highlighted row scrolled into view during arrow navigation.
  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(".palette-item.selected")
      ?.scrollIntoView({ block: "nearest" });
  }, [selected, matches]);

  if (!open) return null;

  const run = (command: PaletteCommand | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setSelected((current) =>
        matches.length === 0 ? 0 : (current + 1) % matches.length,
      );
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setSelected((current) =>
        matches.length === 0
          ? 0
          : (current - 1 + matches.length) % matches.length,
      );
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      run(matches[selected]);
    }
  };

  return (
    <div className="palette-backdrop" onPointerDown={onClose}>
      <div
        className="palette-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          value={query}
          placeholder="Type a command or tab name…"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setQuery(event.target.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div className="palette-list" ref={listRef}>
          {matches.length === 0 ? (
            <div className="palette-empty">No matching commands</div>
          ) : (
            matches.map((command, index) => (
              <button
                key={command.id}
                type="button"
                className={`palette-item ${index === selected ? "selected" : ""}`}
                onPointerEnter={() => setSelected(index)}
                onClick={() => run(command)}
              >
                <span className="palette-cat">{command.category}</span>
                <span className="palette-label">{command.label}</span>
                {command.shortcut ? (
                  <span className="palette-key">{command.shortcut}</span>
                ) : null}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
