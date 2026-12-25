import assert from "node:assert";
import { describe, it } from "node:test";
import { Logger } from "./logger.js";
import { Level } from "./logger-options.js";

describe("Logger", () => {
  it("should emit messages with correct log levels and invalidate cache on reconfigure", () => {
    const calls: Array<{ level: Level; moduleName: string; message: string }> = [];
    const sink = (level: Level, moduleName: string, message: string) => {
      calls.push({ level, moduleName, message });
    };

    Logger.configureAllFromOptions({ workingDir: "", defaultLevel: Level.INSANE, modules: new Map() }, sink);
    const logger = Logger.new("test");
    logger.insane`insane message`;
    logger.trace`trace message`;
    logger.log`log message`;
    logger.info`info message`;
    logger.warn`warn message`;
    logger.error`error message`;

    assert.strictEqual(calls.length, 6);
    assert.strictEqual(calls[0].level, Level.INSANE);
    assert.strictEqual(calls[5].level, Level.ERROR);
    assert.strictEqual(calls[0].moduleName, "test");

    // Reconfiguring invalidates cached level on existing logger instance.
    Logger.configureAllFromOptions({ workingDir: "", defaultLevel: Level.ERROR, modules: new Map() }, sink);
    assert.strictEqual(logger.getLevel(), Level.ERROR);
    calls.length = 0;
    logger.info`should not appear`;
    logger.error`should appear`;
    assert.strictEqual(calls.length, 1);
    assert.strictEqual(calls[0].level, Level.ERROR);
  });

  it("should respect module-specific log levels", () => {
    const calls: Array<{ level: Level; moduleName: string; message: string }> = [];
    Logger.configureAllFromOptions(
      { workingDir: "", defaultLevel: Level.TRACE, modules: new Map([["pvm", Level.INSANE]]) },
      (level, moduleName, message) => {
        calls.push({ level, moduleName, message });
      },
    );

    const pvmLogger = Logger.new("pvm");
    const otherLogger = Logger.new("other");
    pvmLogger.insane`pvm insane`;
    pvmLogger.trace`pvm trace`;
    otherLogger.insane`other insane`;
    otherLogger.trace`other trace`;

    assert.strictEqual(calls.filter((c) => c.moduleName === "pvm").length, 2);
    assert.strictEqual(calls.filter((c) => c.moduleName === "other").length, 1);
  });
});
