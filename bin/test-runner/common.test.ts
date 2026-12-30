import assert from "node:assert";
import { describe, it, mock } from "node:test";
import { deepEqual } from "@typeberry/utils/test.js";
import { HELP_MESSAGE, parseArgs } from "./common.js";

describe("test runner common", () => {
  it("should parse default arguments", () => {
    const args = ["file1.json", "file2.json"];
    const result = parseArgs(args);
    deepEqual(result, { initialFiles: ["file1.json", "file2.json"] });
  });

  it("should print help with --help", () => {
    const args = ["--help"];
    const logMock = mock.method(console, "log");
    const exitMock = mock.method(process, "exit");

    parseArgs(args);

    logMock.mock.restore();
    exitMock.mock.restore();

    assert.strictEqual(exitMock.mock.calls.length, 1);
    assert.strictEqual(logMock.mock.calls.length, 1);
    const output = logMock.mock.calls[0].arguments[0] as string;
    assert.strictEqual(output, HELP_MESSAGE);
  });
});
