// biome-ignore-all lint/suspicious/noConsole: logger

import { findLevel, Level, type Options, parseLoggerOptions } from "./logger-options.js";

export type LogSink = (level: Level, moduleName: string, message: string) => void;

const defaultSink: LogSink = (level, moduleName, message) => {
  const line = `${Level[level].padEnd(5)} [${moduleName.padStart(8, " ")}] ${message}`;
  if (level === Level.WARN) {
    console.warn(line);
  } else if (level === Level.ERROR) {
    console.error(line);
  } else {
    console.info(line);
  }
};

let globalOptions: Options = {
  workingDir: "",
  defaultLevel: Level.LOG,
  modules: new Map(),
};
let globalSink: LogSink = defaultSink;
let globalVersion = 0;

/** Simple structured logger with module-level filtering and automatic cache invalidation. */
export class Logger {
  static new(fileName?: string, moduleName?: string) {
    return new Logger(moduleName ?? fileName ?? "unknown");
  }

  static configureAllFromOptions(options: Options, sink: LogSink = defaultSink) {
    globalOptions = options;
    globalSink = sink;
    globalVersion += 1;
  }

  static configureAll(input: string, defaultLevel: Level, workingDir?: string) {
    Logger.configureAllFromOptions(parseLoggerOptions(input, defaultLevel, workingDir));
  }

  private cachedVersion = -1;
  private cachedLevel: Level = Level.LOG;
  private cachedName = "";

  private constructor(private readonly moduleName: string) {}

  getLevel(): Level {
    this.ensureCache();
    return this.cachedLevel;
  }

  private ensureCache() {
    if (this.cachedVersion !== globalVersion) {
      this.cachedLevel = findLevel(globalOptions, this.moduleName);
      this.cachedName = this.moduleName.replace(globalOptions.workingDir, "");
      this.cachedVersion = globalVersion;
    }
  }

  private emit(level: Level, strings: TemplateStringsArray, data: unknown[]) {
    this.ensureCache();
    if (level < this.cachedLevel) {
      return;
    }
    let message = "";
    for (let i = 0; i < strings.length; i++) {
      message += strings[i];
      if (i < data.length) {
        message += String(data[i]);
      }
    }
    globalSink(level, this.cachedName, message);
  }

  insane(strings: TemplateStringsArray, ...data: unknown[]) {
    this.emit(Level.INSANE, strings, data);
  }
  trace(strings: TemplateStringsArray, ...data: unknown[]) {
    this.emit(Level.TRACE, strings, data);
  }
  log(strings: TemplateStringsArray, ...data: unknown[]) {
    this.emit(Level.LOG, strings, data);
  }
  info(strings: TemplateStringsArray, ...data: unknown[]) {
    this.emit(Level.INFO, strings, data);
  }
  warn(strings: TemplateStringsArray, ...data: unknown[]) {
    this.emit(Level.WARN, strings, data);
  }
  error(strings: TemplateStringsArray, ...data: unknown[]) {
    this.emit(Level.ERROR, strings, data);
  }
}
