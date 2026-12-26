import assert from "node:assert";
import { describe, it } from "node:test";
import { rewriteImportsContent } from "./build-lib.js";

describe("build-lib import rewriting", () => {
  const packageMap = {
    "@typeberry/block": "packages/jam/block",
    "@typeberry/bytes": "packages/core/bytes",
  };

  it("rewrites static import/export statements and inline import() type queries", () => {
    const input = [
      'import { Bytes } from "@typeberry/bytes";',
      'export * from "@typeberry/block/header.js";',
      'export declare const helper: import("@typeberry/block/header.js").Header & {',
      '  x: import("@typeberry/bytes").Bytes<32>;',
      '  y: import("./local.js").Local;',
      '  z: import("zod").ZodType;',
      "};",
    ].join("\n");

    const { content, modified } = rewriteImportsContent(input, packageMap);

    assert.strictEqual(modified, true);
    assert.strictEqual(
      content,
      [
        'import { Bytes } from "#@typeberry/bytes";',
        'export * from "#@typeberry/block/header.js";',
        'export declare const helper: import("#@typeberry/block/header.js").Header & {',
        '  x: import("#@typeberry/bytes").Bytes<32>;',
        '  y: import("./local.js").Local;',
        '  z: import("zod").ZodType;',
        "};",
      ].join("\n"),
    );
  });
});
