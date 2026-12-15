import { expect, test } from "bun:test";
import { buildLayout, makeTab, newPaneID, rebuildLayout } from "./session";
import { paneIDs, splitPane } from "./split";

test("save/restore round trip keeps layout, colors, dirs, focus", () => {
  const a = makeTab();
  const b = makeTab();
  const extra = newPaneID(a.id);
  a.tree = splitPane(a.tree, paneIDs(a.tree)[0], "row", extra);
  a.dirs = { [paneIDs(a.tree)[0]]: "/home/x", [extra]: "/tmp/y" };
  a.name = "work";
  a.renamed = true;
  a.color = "#ff0000";

  const saved = buildLayout([a, b], b.id, {
    [a.id]: extra,
    [b.id]: paneIDs(b.tree)[0],
  });
  expect(saved.tabs[0].pane_ids.length).toBe(2);

  // What Go would write back: cwds resolved from the live shells, no ids.
  const file = {
    version: 1,
    active_tab: saved.active_tab,
    tabs: [
      {
        ...saved.tabs[0],
        pane_ids: undefined,
        cwds: ["/home/x", "/tmp/y"],
      },
      { ...saved.tabs[1], pane_ids: undefined, cwds: [""] },
    ],
  };

  const restored = rebuildLayout(
    file as unknown as Parameters<typeof rebuildLayout>[0],
  );
  expect(restored).not.toBeNull();
  expect(restored!.tabs.length).toBe(2);

  const first = restored!.tabs[0];
  expect(first.name).toBe("work");
  expect(first.renamed).toBe(true);
  expect(first.color).toBe("#ff0000");
  const ids = paneIDs(first.tree);
  expect(ids.length).toBe(2);
  expect(first.dirs[ids[0]]).toBe("/home/x");
  expect(first.dirs[ids[1]]).toBe("/tmp/y");

  expect(restored!.active).toBe(restored!.tabs[1].id);
  expect(restored!.activePanes[first.id]).toBe(ids[1]);

  // Restored ids are fresh: creating another tab cannot collide with them.
  const c = makeTab();
  expect(paneIDs(c.tree)[0]).not.toBe(ids[0]);
});

test("garbage layouts are refused, never crash the boot", () => {
  expect(rebuildLayout(null)).toBeNull();
  expect(rebuildLayout({ version: 2, active_tab: 0, tabs: [] })).toBeNull();
  expect(rebuildLayout({ version: 1, active_tab: 0, tabs: [] })).toBeNull();
  expect(
    rebuildLayout({
      version: 1,
      active_tab: 0,
      tabs: [
        {
          name: "x",
          renamed: false,
          color: "",
          tree: 3,
          cwds: [],
          active_pane: 0,
        },
      ],
    }),
  ).toBeNull();
  expect(
    rebuildLayout({
      version: 1,
      active_tab: 0,
      tabs: [
        {
          name: "x",
          renamed: false,
          color: "",
          tree: { dir: "row", first: 5, second: "nope", ratio: 0.5 },
          cwds: ["/a"],
          active_pane: 0,
        },
      ],
    }),
  ).toBeNull();
});

test("out-of-range indices clamp instead of corrupting", () => {
  const layout = {
    version: 1,
    active_tab: 9,
    tabs: [
      {
        name: "x",
        renamed: false,
        color: "",
        tree: 7,
        cwds: ["/a", "/b"],
        active_pane: 99,
      },
    ],
  };
  const restored = rebuildLayout(layout);
  expect(restored).not.toBeNull();
  const ids = paneIDs(restored!.tabs[0].tree);
  expect(ids.length).toBe(1);
  expect(restored!.tabs[0].dirs[ids[0]]).toBe("/b");
  expect(restored!.active).toBe(restored!.tabs[0].id);
  expect(restored!.activePanes[restored!.tabs[0].id]).toBe(ids[0]);
});

test("makeTab seeds the initial pane directory", () => {
  const tab = makeTab("/some/path");
  const ids = paneIDs(tab.tree);
  expect(ids.length).toBe(1);
  expect(tab.dirs[ids[0]]).toBe("/some/path");

  const def = makeTab();
  const defIDs = paneIDs(def.tree);
  expect(defIDs.length).toBe(1);
  expect(def.dirs[defIDs[0]]).toBe("");
});

test("scrollback round trips with panes and legacy files default empty", () => {
  const a = makeTab();
  const b = makeTab();
  const extra = newPaneID(a.id);
  a.tree = splitPane(a.tree, paneIDs(a.tree)[0], "row", extra);
  const ids = paneIDs(a.tree);

  const saved = buildLayout(
    [a, b],
    b.id,
    { [b.id]: paneIDs(b.tree)[0] },
    {
      [ids[0]]: "old output\n$ ",
      [extra]: "",
    },
  );
  expect(saved.tabs[0].scrollbacks).toEqual(["old output\n$ ", ""]);

  const file = {
    version: 1,
    active_tab: saved.active_tab,
    tabs: [
      {
        ...saved.tabs[0],
        pane_ids: undefined,
        cwds: ["/home/x", "/tmp/y"],
        scrollbacks: saved.tabs[0].scrollbacks,
      },
      {
        ...saved.tabs[1],
        pane_ids: undefined,
        cwds: [""],
        scrollbacks: undefined,
      },
    ],
  };
  const restored = rebuildLayout(
    file as unknown as Parameters<typeof rebuildLayout>[0],
  );
  expect(restored).not.toBeNull();
  const restoredA = restored!.tabs[0];
  const restoredIDs = paneIDs(restoredA.tree);
  expect(restoredA.scrollback[restoredIDs[0]]).toBe("old output\n$ ");
  expect(restoredA.scrollback[restoredIDs[1]]).toBeUndefined();
  expect(restored!.tabs[1].scrollback).toEqual({});
});
