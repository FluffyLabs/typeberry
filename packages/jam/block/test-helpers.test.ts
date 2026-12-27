import assert from "node:assert";
import { describe, it } from "node:test";
import { inspect } from "@typeberry/utils";
import { testBlock } from "./test-helpers.js";

describe("test helpers", () => {
  it("block should have proper toString", () => {
    const block = testBlock();
    assert.ok(`${block}`.startsWith("Block {"));
  });

  it("block should not fail when inspecting", () => {
    const block = testBlock();
    assert.ok(`${inspect(block)}`.startsWith("Block {"));
  });
});
