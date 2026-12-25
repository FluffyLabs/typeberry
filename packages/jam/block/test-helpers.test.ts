import assert from "node:assert";
import { describe, it } from "node:test";
import { inspect } from "@typeberry/utils";
import { testBlockView } from "./test-helpers.js";

describe("test helpers", () => {
  it("block should have proper toString", () => {
    const block = testBlockView();
    assert.ok(`${block}`.startsWith("Block {"));
  });

  it("block should not fail when inspecting", () => {
    const block = testBlockView();
    assert.ok(`${inspect(block)}`.startsWith("Block {"));
  });
});
