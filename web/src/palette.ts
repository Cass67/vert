// Command palette data helpers. Kept free of React and the DOM so the
// filtering rules can be unit tested without a browser environment.

export type PaletteCommand = {
  id: string;
  label: string;
  category: string;
  shortcut?: string;
  run: () => void;
};

// Match by lowercase substring over "category label", token by token: every
// word the user types must appear in the target. An empty query keeps
// everything, in the order given (actions first, then tabs, then themes).
export function filterCommands(
  commands: PaletteCommand[],
  query: string,
): PaletteCommand[] {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return commands;
  return commands.filter((command) => {
    const haystack = `${command.category} ${command.label}`.toLowerCase();
    return tokens.every((token) => haystack.includes(token));
  });
}
