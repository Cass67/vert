import { expect, test } from "bun:test";
import { filterCommands, type PaletteCommand } from "./palette";

const NOOP = () => {};

const commands: PaletteCommand[] = [
  { id: "a", label: "New Tab", category: "Action", run: NOOP },
  { id: "b", label: "Split Right", category: "Action", run: NOOP },
  { id: "c", label: "Vert Light", category: "Theme", run: NOOP },
  { id: "d", label: "build server", category: "Tab", run: NOOP },
];

test("an empty query keeps every command in order", () => {
  expect(filterCommands(commands, "").map((c) => c.id)).toEqual([
    "a",
    "b",
    "c",
    "d",
  ]);
  expect(filterCommands(commands, "   ").length).toBe(commands.length);
});

test("matching is case-insensitive and spans category and label", () => {
  expect(filterCommands(commands, "new tab").map((c) => c.id)).toEqual(["a"]);
  expect(filterCommands(commands, "NEW").map((c) => c.id)).toEqual(["a"]);
  expect(filterCommands(commands, "theme").map((c) => c.id)).toEqual(["c"]);
  expect(filterCommands(commands, "light").map((c) => c.id)).toEqual(["c"]);
});

test("every word must match, in any order", () => {
  expect(filterCommands(commands, "right split").map((c) => c.id)).toEqual([
    "b",
  ]);
  expect(filterCommands(commands, "tab new").map((c) => c.id)).toEqual(["a"]);
  expect(filterCommands(commands, "tab vert").map((c) => c.id)).toEqual([]);
});

test("no match returns an empty list", () => {
  expect(filterCommands(commands, "zzz")).toEqual([]);
});
