/** Get current time in milliseconds (works in both Node and browser). */
export const now = () => performance.now();

/**
 * Runtime assertion without `node:assert` to stay browser-compatible.
 * Intended as a tagged template string to avoid formatting work on passing checks.
 */
export function check(
  strings: TemplateStringsArray,
  condition: boolean,
  ...data: unknown[]
): asserts condition is true {
  if (!condition) {
    data.unshift("");
    const message = strings.map((v, index) => `${v}${data[index] ?? ""}`);
    throw new Error(`Assertion failure:${message.join("")}`);
  }
}

/** Assert exhaustiveness at compile time and runtime. */
export function assertNever(value: never): never {
  throw new Error(`Unexpected value: ${value}`);
}

/** Assert that an object has no unexpected keys. */
export function assertEmpty<T extends Record<string, never>>(value: T) {
  const keys = Object.keys(value);
  if (keys.length > 0) {
    throw new Error(`Unexpected keys: ${keys.join(", ")}`);
  }
}

/** Debug print an object. */
export function inspect<T>(val: T): string {
  return inspectInternal(val, new WeakSet());
}

function inspectInternal<T>(val: T, seen: WeakSet<object>): string {
  const nest = (v: string) =>
    v
      .split("\n")
      .map((x) => `  ${x}`)
      .join("\n")
      .trim();

  if (val === null) {
    return "<null>";
  }
  if (val === undefined) {
    return "<undefined>";
  }
  if (Array.isArray(val)) {
    return `[${val.map((x) => inspectInternal(x, seen))}]`;
  }
  if (val instanceof Map) {
    return inspectInternal(Array.from(val.entries()), seen);
  }
  if (typeof val === "number") {
    return `${val} (0x${val.toString(16)})`;
  }
  if (typeof val !== "object") {
    return `${val}`;
  }
  if (seen.has(val)) {
    return "<circular>";
  }
  seen.add(val);

  if (
    "toString" in val &&
    Object.prototype.toString !== val.toString &&
    WithDebug.prototype.toString !== val.toString
  ) {
    return `${val}`;
  }

  const name = val.constructor.name;
  let v = name !== "Object" ? `${name} {` : "{";
  const keys = Object.keys(val);
  const oneLine = keys.length < 3;
  for (const k of keys) {
    v += oneLine ? "" : "\n  ";
    v += `${k}: ${nest(inspectInternal(val[k as keyof T], seen))}`;
    v += oneLine ? "," : "";
  }
  v += oneLine ? "}" : "\n}";
  return v;
}

/** Measure time taken for some operation [ms]. */
export function measure(id: string) {
  const response = {
    id,
    start: 0,
    duration() {
      return now() - this.start;
    },
    toString() {
      return `${this.id} took ${this.duration().toFixed(2)}ms`;
    },
  };

  return () => {
    response.start = now();
    return response;
  };
}

/** Base class that formats all properties via `inspect`. */
export abstract class WithDebug {
  toString() {
    return inspect(this);
  }
}

export function lazyInspect<T>(obj: T) {
  return {
    toString() {
      return inspect(obj);
    },
  };
}
