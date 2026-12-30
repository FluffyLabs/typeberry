import { asOpaqueType, type Opaque, seeThrough, type TokenOf } from "@typeberry/utils";
import type { Decode, Decoder } from "./decoder.js";
import type { Encode, Encoder, SizeHint } from "./encoder.js";

/** Infer the type described by descriptor `T`. */
export type DescribedBy<T> = T extends Descriptor<infer V> ? V : never;

export type CodecRecord<T> = {
  [K in PropertyKeys<T>]: T[K];
};

export type OptionalRecord<T> = {
  [K in PropertyKeys<T>]?: T[K];
};

export type DescriptorRecord<T> = {
  [K in PropertyKeys<T>]: Descriptor<T[K]>;
};

export type SimpleDescriptorRecord<T> = {
  [K in keyof T]: Descriptor<T[K]>;
};

export type PropertyKeys<T> = {
  // biome-ignore lint/complexity/noBannedTypes: We want to skip any function-like types here.
  [K in Extract<keyof T, string>]: T[K] extends Function ? never : K;
}[Extract<keyof T, string>];

export type ClassConstructor<T> = {
  name: string;
  create: (o: CodecRecord<T>) => T;
};

export type Codec<T> = Encode<T> & Decode<T>;

/** Type descriptor that can encode and decode values of type `T`. */
export class Descriptor<T> implements Codec<T> {
  public static new<T>(
    name: string,
    sizeHint: SizeHint,
    encode: Descriptor<T>["encode"],
    decode: Descriptor<T>["decode"],
  ) {
    return new Descriptor(name, sizeHint, encode, decode);
  }

  private constructor(
    public readonly name: string,
    public readonly sizeHint: SizeHint,
    public readonly encode: (e: Encoder, elem: T) => void,
    public readonly decode: (d: Decoder) => T,
  ) {}

  /** Return a new descriptor that converts data into some other type. */
  public convert<F>(input: (i: F) => T, output: (i: T) => F): Descriptor<F> {
    return new Descriptor(
      this.name,
      this.sizeHint,
      (e: Encoder, elem: F) => this.encode(e, input(elem)),
      (d: Decoder) => output(this.decode(d)),
    );
  }

  /** Safely cast the descriptor value to an opaque type. */
  public asOpaque<R>(): Descriptor<Opaque<T, TokenOf<R, T>>> {
    return this.convert(
      (i) => seeThrough(i),
      (o) => asOpaqueType<T, TokenOf<R, T>>(o),
    );
  }
}
