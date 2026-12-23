import { test } from "node:test";
import assert from "node:assert/strict";
import { STYLES, getStyle, listStyles, hasStyle, registerStyle } from "../lib/studio/style-registry.mjs";

test("style-registry: contains plan styles", () => {
  for (const id of ["roblox", "vox", "kurzgesagt", "low-poly", "minecraft", "ps2", "sims", "blender-explainer", "character-explainer", "motion-reel", "zach-d-films", "blocky-horror", "3b1b"]) {
    assert.ok(hasStyle(id), id);
  }
});

test("style-registry: getStyle returns entry", () => {
  const s = getStyle("zach-d-films");
  assert.equal(s.id, "zach-d-films");
  assert.equal(s.scriptFormula, "Myth -> Twist -> Mechanism A -> Mechanism B -> Kicker");
});

test("style-registry: listStyles non-empty", () => {
  assert.ok(listStyles().length >= 13);
});

test("style-registry: registerStyle adds new style", () => {
  registerStyle("test-style", { engine: "Three.js", skill: "x" });
  assert.ok(hasStyle("test-style"));
  assert.equal(getStyle("test-style").id, "test-style");
});
