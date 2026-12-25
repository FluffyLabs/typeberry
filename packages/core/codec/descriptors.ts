import { type BitVec, type Bytes, BytesBlob } from "@typeberry/bytes";
import { check, tryAsU32, type U8, type U16, type U32, type U64 } from "@typeberry/utils";
import { type Decoder, EndOfDataError } from "./decoder.js";
import {
  type ClassConstructor,
  type CodecRecord,
  Descriptor,
  type DescriptorRecord,
  type OptionalRecord,
  type SimpleDescriptorRecord,
} from "./descriptor.js";
import { addSizeHints, type Encoder, type SizeHint } from "./encoder.js";
import { type LengthRange, validateLength } from "./validation.js";

const TYPICAL_SEQUENCE_LENGTH = 64;
export const TYPICAL_DICTIONARY_LENGTH = 32;

export function readonlyArray<T>(desc: Descriptor<T[]>): Descriptor<readonly T[]> {
  return desc.convert(
    (x) => {
      check`${Array.isArray(x)} Non-arrays are not supported as 'readonly': got ${typeof x}, ${x}`;
      return x as T[];
    },
    (x) => x,
  );
}

function exactHint(bytes: number): SizeHint {
  return { bytes, isExact: true };
}

export const bytes = (() => {
  const cache = new Map<number, unknown>();
  return <N extends number>(len: N): Descriptor<Bytes<N>> => {
    let ret = cache.get(len) as Descriptor<Bytes<N>>;
    if (ret === undefined) {
      ret = Descriptor.new<Bytes<N>>(
        `Bytes<${len}>`,
        exactHint(len),
        (e, v) => e.bytes(v),
        (d) => d.bytes(len),
      );
      cache.set(len, ret);
    }
    return ret;
  };
})();

export const nothing = Descriptor.new<void>(
  "void",
  { bytes: 0, isExact: true },
  () => {},
  () => {},
);

export const varU32 = Descriptor.new<U32>(
  "var_u32",
  { bytes: 4, isExact: false },
  (e, v) => e.varU32(v),
  (d) => d.varU32(),
);

export const varU64 = Descriptor.new<U64>(
  "var_u64",
  { bytes: 8, isExact: false },
  (e, v) => e.varU64(v),
  (d) => d.varU64(),
);

export const u64 = Descriptor.new<U64>(
  "u64",
  exactHint(8),
  (e, v) => e.i64(v),
  (d) => d.u64(),
);

export const u32 = Descriptor.new<U32>(
  "u32",
  exactHint(4),
  (e, v) => e.i32(v),
  (d) => d.u32(),
);

export const u16 = Descriptor.new<U16>(
  "u16",
  exactHint(2),
  (e, v) => e.i16(v),
  (d) => d.u16(),
);

export const u8 = Descriptor.new<U8>(
  "u8",
  exactHint(1),
  (e, v) => e.i8(v),
  (d) => d.u8(),
);

export const i64 = Descriptor.new<bigint>(
  "i64",
  exactHint(8),
  (e, v) => e.i64(v),
  (d) => d.i64(),
);

export const bool = Descriptor.new<boolean>(
  "bool",
  exactHint(1),
  (e, v) => e.bool(v),
  (d) => d.bool(),
);

export const blob = Descriptor.new<BytesBlob>(
  "BytesBlob",
  { bytes: TYPICAL_SEQUENCE_LENGTH, isExact: false },
  (e, v) => e.bytesBlob(v),
  (d) => d.bytesBlob(),
);

export const string = Descriptor.new<string>(
  "string",
  { bytes: TYPICAL_SEQUENCE_LENGTH, isExact: false },
  (e, v) => e.bytesBlob(BytesBlob.blobFrom(new TextEncoder().encode(v))),
  (d) => new TextDecoder("utf8", { fatal: true }).decode(d.bytesBlob().raw),
);

export const bitVecFixLen = (bitLen: number) =>
  Descriptor.new<BitVec>(
    `BitVec[${bitLen}]`,
    exactHint(bitLen >>> 3),
    (e, v) => e.bitVecFixLen(v),
    (d) => d.bitVecFixLen(bitLen),
  );

export const optional = <T>(type: Descriptor<T>): Descriptor<T | null> =>
  Descriptor.new<T | null>(
    `Optional<${type.name}>`,
    addSizeHints({ bytes: 1, isExact: false }, type.sizeHint),
    (e, v) => e.optional(type, v),
    (d) => d.optional(type),
  );

export type SequenceVarLenOptions = LengthRange & {
  typicalLength?: number;
};

export const sequenceVarLen = <T>(
  type: Descriptor<T>,
  options: SequenceVarLenOptions = {
    minLength: 0,
    maxLength: 2 ** 32 - 1,
  },
): Descriptor<T[]> => {
  const name = `Sequence<${type.name}>[?]`;
  const typicalLength = options.typicalLength ?? TYPICAL_SEQUENCE_LENGTH;
  return Descriptor.new<T[]>(
    name,
    { bytes: typicalLength * type.sizeHint.bytes, isExact: false },
    (e, v) => {
      validateLength(options, v.length, name);
      e.sequenceVarLen(type, v);
    },
    (d) => {
      const len = d.varU32();
      validateLength(options, len, name);
      return d.sequenceFixLen(type, len);
    },
  );
};

export const sequenceFixLen = <T>(type: Descriptor<T>, len: number): Descriptor<T[]> =>
  Descriptor.new<T[]>(
    `Sequence<${type.name}>[${len}]`,
    { bytes: len * type.sizeHint.bytes, isExact: type.sizeHint.isExact },
    (e, v) => e.sequenceFixLen(type, v),
    (d) => d.sequenceFixLen(type, len),
  );

export const dictionary = <K, V>(
  key: Descriptor<K>,
  value: Descriptor<V>,
  {
    sortKeys,
    fixedLength,
  }: {
    sortKeys: (a: K, b: K) => number;
    fixedLength?: number;
  },
): Descriptor<Map<K, V>> =>
  Descriptor.new<Map<K, V>>(
    `Dictionary<${key.name}, ${value.name}>[${fixedLength ?? "?"}]`,
    {
      bytes:
        fixedLength !== undefined
          ? fixedLength * addSizeHints(key.sizeHint, value.sizeHint).bytes
          : TYPICAL_DICTIONARY_LENGTH * addSizeHints(key.sizeHint, value.sizeHint).bytes,
      isExact: fixedLength !== undefined ? key.sizeHint.isExact && value.sizeHint.isExact : false,
    },
    (e, v) => {
      const data = Array.from(v.entries());
      data.sort((a, b) => sortKeys(a[0], b[0]));
      if (fixedLength === undefined) {
        e.varU32(tryAsU32(data.length));
      }
      for (const [k, val] of data) {
        key.encode(e, k);
        value.encode(e, val);
      }
    },
    (d) => {
      const map = new Map<K, V>();
      const len = fixedLength ?? d.varU32();
      let prevKey = null as null | K;
      for (let i = 0; i < len; i += 1) {
        const k = key.decode(d);
        const val = value.decode(d);
        if (map.has(k)) {
          throw new Error(`Duplicate item in the dictionary encoding: "${k}"!`);
        }
        if (prevKey !== null && sortKeys(prevKey, k) >= 0) {
          throw new Error(`The keys in dictionary encoding are not sorted "${prevKey}" >= "${k}"!`);
        }
        map.set(k, val);
        prevKey = k;
      }
      return map;
    },
  );

export const pair = <A, B>(a: Descriptor<A>, b: Descriptor<B>): Descriptor<[A, B]> =>
  Descriptor.new<[A, B]>(
    `Pair<${a.name}, ${b.name}>`,
    addSizeHints(a.sizeHint, b.sizeHint),
    (e, elem) => {
      a.encode(e, elem[0]);
      b.encode(e, elem[1]);
    },
    (d) => [a.decode(d), b.decode(d)],
  );

export const custom = <T>(
  {
    name,
    sizeHint = { bytes: 0, isExact: false },
  }: {
    name: string;
    sizeHint: SizeHint;
  },
  encode: (e: Encoder, x: T) => void,
  decode: (d: Decoder) => T,
): Descriptor<T> => Descriptor.new(name, sizeHint, encode, decode);

type UnionDescriptorRecord<TKind extends number, T extends { kind: TKind }> = {
  [K in TKind]: Descriptor<Omit<Extract<T, { kind: K }>, "kind">>;
};

export const union = <
  TKind extends number,
  T extends { kind: TKind },
  TVariants extends UnionDescriptorRecord<TKind, T> = UnionDescriptorRecord<TKind, T>,
>(
  name: string,
  variants: TVariants,
): Descriptor<T> => {
  const keys = Object.keys(variants).map(Number) as TKind[];
  const variantMap = Object.fromEntries(keys.map((key, idx) => [key, idx]));
  const indexToKey = Object.fromEntries(keys.map((key, idx) => [idx, key]));
  const maxVariantSize = Math.max(...keys.map((key) => variants[key].sizeHint.bytes));

  return Descriptor.new(
    name,
    { bytes: 1 + maxVariantSize, isExact: false },
    (e, x) => {
      const idx = variantMap[x.kind];
      if (idx === undefined) {
        throw new Error(`Unknown variant type: ${x.kind} for ${name}`);
      }
      e.varU32(tryAsU32(idx));
      variants[x.kind].encode(e, x as unknown as Omit<Extract<T, { kind: number }>, "kind">);
    },
    (d) => {
      const idx = d.varU32();
      const kind = indexToKey[idx];
      if (kind === undefined) {
        throw new Error(`Unknown variant index: ${idx} for ${name}`);
      }
      const value = variants[kind].decode(d);
      return { kind, ...value } as unknown as T;
    },
  );
};

export const select = <T>(
  { name, sizeHint }: { name: string; sizeHint: SizeHint },
  chooser: (ctx: unknown | null) => Descriptor<T>,
): Descriptor<T> =>
  Descriptor.new(
    name,
    sizeHint,
    (e, x) => chooser(e.getContext()).encode(e, x),
    (d) => chooser(d.getContext()).decode(d),
  );

export const object = <T>(
  descriptors: SimpleDescriptorRecord<T>,
  name = "object",
  create: (o: CodecRecord<T>) => T = (o) => o as T,
): Descriptor<T> => Class({ name, create }, descriptors);

export const Class = <T, D extends DescriptorRecord<T> = DescriptorRecord<T>>(
  ClassCtor: ClassConstructor<T>,
  descriptors: D,
): Descriptor<T> => {
  let sizeHint = exactHint(0);
  forEachDescriptor(descriptors, (_k, val) => {
    sizeHint = addSizeHints(sizeHint, val.sizeHint);
  });

  return Descriptor.new<T>(
    ClassCtor.name,
    sizeHint,
    (e, t) => {
      forEachDescriptor(descriptors, (key, descriptor) => {
        descriptor.encode(e, t[key]);
      });
    },
    (d) => {
      const constructorParams: OptionalRecord<T> = {};
      forEachDescriptor(descriptors, (key, descriptor) => {
        constructorParams[key] = descriptor.decode(d);
      });
      return ClassCtor.create(constructorParams as CodecRecord<T>);
    },
  );
};

export function forEachDescriptor<T>(
  descriptors: DescriptorRecord<T>,
  f: <K extends keyof DescriptorRecord<T>>(key: K, val: Descriptor<T[K]>) => void,
) {
  for (const key in descriptors) {
    if (typeof key === "string" && key in descriptors) {
      const k = key as keyof DescriptorRecord<T>;
      try {
        f(k, descriptors[k]);
      } catch (e) {
        if (e instanceof EndOfDataError) {
          throw new EndOfDataError(`${key}: ${e}`);
        }
        throw new Error(`${key}: ${e}`);
      }
    }
  }
}
