import assert from "node:assert";
import { describe, it } from "node:test";
import { rewriteImportsContent } from "./build-lib.js";

describe("build-lib import rewriting", () => {
  const packageMap = {
    "@typeberry/bytes": "packages/core/bytes",
    "@typeberry/workers-api": "packages/workers/api",
  };

  it("rewrites static import/export statements and inline import() type queries", () => {
    const input = [
      'import { Bytes } from "@typeberry/bytes";',
      'export * from "@typeberry/workers-api/types.js";',
      'export declare const protocol: import("@typeberry/workers-api/types.js").LousyProtocol<{',
      '  x: import("@typeberry/bytes").Bytes<32>;',
      '  y: import("./local.js").Local;',
      '  z: import("eventemitter3").EventEmitter;',
      "}>;",
    ].join("\n");

    const { content, modified } = rewriteImportsContent(input, packageMap);

    assert.strictEqual(modified, true);
    assert.strictEqual(
      content,
      [
        'import { Bytes } from "#@typeberry/bytes";',
        'export * from "#@typeberry/workers-api/types.js";',
        'export declare const protocol: import("#@typeberry/workers-api/types.js").LousyProtocol<{',
        '  x: import("#@typeberry/bytes").Bytes<32>;',
        '  y: import("./local.js").Local;',
        '  z: import("eventemitter3").EventEmitter;',
        "}>;",
      ].join("\n"),
    );
  });
});
