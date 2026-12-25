/**
 * Test utilities (Node-only; imported via `@typeberry/utils/test.js`).
 */
import { inspect } from "./debug.js";
import { TEST_COMPARE_USING } from "./opaque.js";
import type { Result } from "./result.js";

function callCompareFunction(object: unknown) {
  if (object !== null && typeof object === "object" && TEST_COMPARE_USING in object) {
    const fn = object[TEST_COMPARE_USING];
    if (typeof fn !== "function") {
      throw new Error(`${String(TEST_COMPARE_USING)} of ${object} is not a function!`);
    }
    return fn.call(object);
  }
  return object;
}

function isBytesBlobLike(x: unknown): x is { raw: Uint8Array; toString(): string } {
  return (
    x !== null &&
    typeof x === "object" &&
    "raw" in x &&
    x.raw instanceof Uint8Array &&
    !(TEST_COMPARE_USING in x) &&
    typeof x.toString === "function" &&
    Object.prototype.toString !== x.toString
  );
}

/** Equality comparison options. */
export type DeepEqualOptions = {
  /** Initial context, i.e. name of the variable we are comparing. */
  context?: string | string[];
  /** A list of ignored paths (for instance `result.details`). */
  ignore?: string[];
  /** Internal errors collector for recursive calls. */
  errorsCollector?: ErrorsCollector;
};

/** Deeply compare `actual` and `expected` values. */
export function deepEqual<T>(
  actual: T | undefined,
  expected: T | undefined,
  { context = [], errorsCollector, ignore = [] }: DeepEqualOptions = {},
) {
  const ctx = Array.isArray(context) ? context : [context];
  const errors = errorsCollector ?? new ErrorsCollector();

  if (ignore.includes(ctx.join("."))) {
    return;
  }

  errors.enter();

  if (actual === null || expected === null || actual === undefined || expected === undefined) {
    errors.tryAndCatch(() => {
      const actualDisp = actual === null || actual === undefined ? actual : `${inspect(actual)}`;
      const expectedDisp = expected === null || expected === undefined ? expected : `${inspect(expected)}`;
      strictEqual(actualDisp, expectedDisp);
    }, ctx);
    return errors.exitOrThrow();
  }

  if (
    (typeof actual === "object" && TEST_COMPARE_USING in actual) ||
    (typeof expected === "object" && TEST_COMPARE_USING in expected)
  ) {
    deepEqual(callCompareFunction(actual), callCompareFunction(expected), {
      context: ctx,
      errorsCollector: errors,
      ignore,
    });
    return errors.exitOrThrow();
  }

  if (isBytesBlobLike(actual) && isBytesBlobLike(expected)) {
    deepEqual(actual.toString(), expected.toString(), { context: ctx, errorsCollector: errors, ignore });
    return errors.exitOrThrow();
  }

  if (isResult(actual) && isResult(expected)) {
    if (actual.isOk && !expected.isOk) {
      errors.tryAndCatch(() => {
        throw new Error(`Got OK, expected ERROR: ${expected.error}: ${expected.details}`);
      }, ctx);
    }
    if (!actual.isOk && expected.isOk) {
      errors.tryAndCatch(() => {
        throw new Error(`Expected OK, Got ERROR: ${actual.error}: ${actual.details}`);
      }, ctx);
    }
    if (actual.isOk && expected.isOk) {
      deepEqual(actual.ok, expected.ok, { context: ctx.concat(["ok"]), errorsCollector: errors, ignore });
    }
    if (actual.isError && expected.isError) {
      deepEqual(actual.error, expected.error, { context: ctx.concat(["error"]), errorsCollector: errors, ignore });
      deepEqual(actual.details(), expected.details(), {
        context: ctx.concat(["details"]),
        errorsCollector: errors,
        ignore: actual.error === expected.error ? ignore : [],
      });
    }
    return errors.exitOrThrow();
  }

  if (Array.isArray(actual) && Array.isArray(expected)) {
    errors.tryAndCatch(() => {
      if (actual.length !== expected.length) {
        throw new Error(`Invalid array length: ${actual.length} !== ${expected.length} ${ctx.join(".")}`);
      }
    }, ctx);
    const len = Math.max(actual.length, expected.length);
    for (let i = 0; i < len; i++) {
      deepEqual(actual[i], expected[i], { context: ctx.concat([`[${i}]`]), errorsCollector: errors, ignore });
    }
    return errors.exitOrThrow();
  }

  if (actual instanceof Map && expected instanceof Map) {
    const toArray = (input: Map<unknown, unknown>) =>
      Array.from(input.entries())
        .map(([key, value]) => ({ key, value }))
        .sort((a, b) => {
          const aKey = `${a.key}`;
          const bKey = `${b.key}`;
          return aKey < bKey ? -1 : aKey > bKey ? 1 : 0;
        });

    deepEqual(toArray(actual), toArray(expected), {
      context: ctx.concat(["[map]"]),
      errorsCollector: errors,
      ignore,
    });
    return errors.exitOrThrow();
  }

  if (typeof actual === "object" && typeof expected === "object") {
    const actualKeys = Object.keys(actual) as (keyof T)[];
    const expectedKeys = Object.keys(expected) as (keyof T)[];
    actualKeys.sort();
    expectedKeys.sort();

    const allKeys = Array.from(new Set(actualKeys.concat(expectedKeys))).sort();
    for (const key of allKeys) {
      deepEqual(actual[key], expected[key], { context: ctx.concat([String(key)]), errorsCollector: errors, ignore });
    }
    deepEqual(actualKeys, expectedKeys, { context: ctx.concat(["[keys]"]), errorsCollector: errors, ignore });
    return errors.exitOrThrow();
  }

  errors.tryAndCatch(() => {
    strictEqual(actual, expected);
  }, ctx);

  return errors.exitOrThrow();
}

class ErrorsCollector {
  readonly errors: { context: string[]; e: unknown }[] = [];
  private nested = 0;

  enter() {
    this.nested += 1;
  }

  tryAndCatch(cb: () => void, context: string[]) {
    try {
      cb();
    } catch (e) {
      this.errors.push({ context, e });
    }
  }

  exitOrThrow() {
    this.nested -= 1;
    if (this.nested > 0 || this.errors.length === 0) {
      return this;
    }

    const addContext = (e: unknown, context: string[]) => {
      const preamble = `❌  DATA MISMATCH @ ${context.join(".")}\n`;
      if (e instanceof Error) {
        if (context.length > 0) {
          e.stack = `${preamble}${e.stack}`;
        }
        return e;
      }
      return new Error(`${preamble}${e}`);
    };

    if (this.errors.length === 1) {
      const { context, e } = this.errors[0];
      throw addContext(e, context);
    }

    const noOfErrors = this.errors.length;
    const stack = this.errors
      .map(({ context, e }) => addContext(e, context))
      .map((e, idx) => `===== ${idx + 1}/${noOfErrors} =====\n ${idx !== 0 ? trimStack(e.stack) : e.stack}`)
      .join("\n");

    const e = new Error();
    e.stack = stack;
    throw e;
  }
}

function strictEqual(actual: unknown, expected: unknown, message?: Error): void {
  if (!Object.is(actual, expected)) {
    throw message ?? new Error(`Expected ${inspect(actual)} to strictly equal ${inspect(expected)}`);
  }
}

function trimStack(stack = "") {
  const res = stack.match(/([\s\S]+?)\s+at /);
  return res !== null ? res[1] : stack;
}

function isResult(x: unknown): x is Result<unknown, unknown> {
  return (
    x !== null &&
    typeof x === "object" &&
    "isOk" in x &&
    "isError" in x &&
    typeof x.isOk === "boolean" &&
    typeof x.isError === "boolean"
  );
}
