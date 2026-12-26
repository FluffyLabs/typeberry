# @typeberry/lib

Convenience package providing unified access to all Typeberry core packages.

## Overview

`@typeberry/lib` is a meta-package that re-exports all Typeberry modules through subpath imports. This simplifies imports when working with multiple Typeberry packages and ensures version compatibility across the entire stack.

All imports use the pattern `@typeberry/lib/<module>` to access individual packages with full ESM and CommonJS support.

## Usage

### Installation

```bash
npm install @typeberry/lib
```

### Importing

Instead of installing and importing individual packages:

```typescript
// Without @typeberry/lib - requires installing each package separately
import { Blake2b } from "@typeberry/crypto";
import { Encoder } from "@typeberry/codec";
import { ed25519 } from "@typeberry/crypto";
```

Import directly from `@typeberry/lib` using subpath imports:

```typescript
// With @typeberry/lib - single package installation
import { Blake2b, ed25519 } from "@typeberry/lib/crypto";
import { Encoder } from "@typeberry/lib/codec";

const blake2b = await Blake2b.createHasher();
const encoded = Encoder.encodeObject(schema, value);
const keypair = await ed25519.generateKeypair();
```

### Available Modules

The following modules are available as subpath imports (e.g., `@typeberry/lib/block`):

- `block` - Block structures, types, and JSON serialization
- `bytes` - Byte array utilities
- `codec` - JAM/GP codec implementation
- `config` - Chain specification and configuration types
- `crypto` - Cryptographic primitives (Blake2b, Keccak, Ed25519, Bandersnatch, BLS)
- `database` - In-memory database abstractions
- `fuzz-proto` - Fuzzing protocol codec and types
- `pvm` - PVM interface, host calls, and Ananas interpreter
- `state` - State management, merkleization, JSON serialization, and test vector types
- `transition` - State transition functions, Safrole, MMR, and shuffling
- `utils` - General utilities (numeric types, logging, collections, ordering, JSON parser)

## Examples

All examples below are extracted from actual test files in `examples/` directory, ensuring they compile and work correctly.

### Basic Import

<!-- example-code:basic-import -->
```typescript
import { Decoder } from "@typeberry/lib/codec";
import { InMemoryState } from "@typeberry/lib/state";
import { BytesBlob } from "@typeberry/lib/bytes";
import { Block, tryAsServiceId } from "@typeberry/lib/block";

// Import from @typeberry/lib using subpath imports
const config = await import("@typeberry/lib/config");

// create empty in-memory state representation
const state = InMemoryState.empty(config.tinyChainSpec);
assert.equal(state.entropy.length, 4);
assert.equal(state.getService(tryAsServiceId(0)), null);

// attempt to decode block from an empty blob
assert.throws(() => {
  Decoder.decodeObject(Block.Codec, BytesBlob.empty());
});
```
<!-- /example-code:basic-import -->

### Working with Numbers

<!-- example-code:numbers -->
```typescript
import { tryAsU32, tryAsU8 } from "@typeberry/lib/utils";

// Create typed numbers
const smallNumber = tryAsU8(42);
const largeNumber = tryAsU32(1000000);

assert.strictEqual(smallNumber, 42);
assert.strictEqual(largeNumber, 1000000);
```
<!-- /example-code:numbers -->

### Hashing with Blake2b

<!-- example-code:hash-blake2b -->
```typescript
import { Blake2b } from "@typeberry/lib/crypto";

// Create a Blake2b hasher
const hasher = await Blake2b.createHasher();

// Hash some data
const data = new Uint8Array([1, 2, 3, 4, 5]);
const hash = hasher.hashBytes(data);

// hash is a 32-byte Blake2b hash
assert.strictEqual(hash.length, 32);
```
<!-- /example-code:hash-blake2b -->

### Hashing a String

<!-- example-code:hash-string -->
```typescript
import { Blake2b } from "@typeberry/lib/crypto";

const hasher = await Blake2b.createHasher();

// Hash a string directly
const hash = hasher.hashString("Hello, world!");

// Returns a 32-byte hash
assert.strictEqual(hash.length, 32);
```
<!-- /example-code:hash-string -->

### Hashing Multiple Blobs

<!-- example-code:hash-multiple -->
```typescript
import { Blake2b } from "@typeberry/lib/crypto";

const hasher = await Blake2b.createHasher();

// Hash multiple byte arrays together
const data1 = new Uint8Array([1, 2, 3]);
const data2 = new Uint8Array([4, 5, 6]);
const hash = hasher.hashBlobs([data1, data2]);

// Returns a single hash of all inputs
assert.strictEqual(hash.length, 32);
```
<!-- /example-code:hash-multiple -->

### Bytes - Parsing Hex Strings

<!-- example-code:bytes-parsing -->
```typescript
import { BytesBlob } from "@typeberry/lib/bytes";

// Parse hex string with 0x prefix
const hexString = "0x48656c6c6f";
const bytes = BytesBlob.parseBlob(hexString);

// Convert to regular Uint8Array
const data = bytes.raw;

// Verify the data
const text = new TextDecoder().decode(data);
assert.strictEqual(text, "Hello");
```
<!-- /example-code:bytes-parsing -->

### Bytes - Creating Bytes

<!-- example-code:bytes-create -->
```typescript
import { Bytes } from "@typeberry/lib/bytes";

// Create fixed-size bytes
const data = Bytes.fill(32, 0x42);

assert.strictEqual(data.length, 32);
assert.strictEqual(data.raw[0], 0x42);
```
<!-- /example-code:bytes-create -->

### JAM/GP Codec - Basic Usage

<!-- example-code:codec-basic -->
```typescript
import { Decoder, Encoder, codec } from "@typeberry/lib/codec";
import { Bytes } from "@typeberry/lib/bytes";

// Define a schema for fixed-size bytes
const hashSchema = codec.bytes(32);

// Create test data

const testHash = Bytes.fill(32, 0x42);

// Encode data
const encoded = Encoder.encodeObject(hashSchema, testHash);

// Decode data
const decoded = Decoder.decodeObject(hashSchema, encoded);

assert.deepStrictEqual(decoded, testHash);
```
<!-- /example-code:codec-basic -->

### PVM (Ananas) - Basic Usage

<!-- example-code:pvm-basic -->
```typescript
import { AnanasInterpreter, Status, tryAsGas } from "@typeberry/lib/pvm";
import { BytesBlob } from "@typeberry/lib/bytes";

// Load a PVM program from hex
const programHex = "0x0000213308013309012803009577ff51070c648ac8980864a928f3648733083309013200499352d500";
const program = BytesBlob.parseBlob(programHex);

// Create Ananas interpreter and initialize with program
const pvm = await AnanasInterpreter.new();
pvm.resetGeneric(program.raw, 0, tryAsGas(1000));

// Run the program
pvm.runProgram();

// Program executed until out of gas
assert.equal(pvm.getStatus(), Status.OOG);
assert.equal(pvm.getPC(), 12);
```
<!-- /example-code:pvm-basic -->

### PVM (Ananas) - Accessing Registers

<!-- example-code:pvm-registers -->
```typescript
import { AnanasInterpreter, HostCallRegisters, tryAsGas } from "@typeberry/lib/pvm";
import { BytesBlob } from "@typeberry/lib/bytes";

const programHex = "0x0000210408010409010503000277ff07070c528a08980852a905f3528704080409111300499352d500";
const program = BytesBlob.parseBlob(programHex);

const pvm = await AnanasInterpreter.new();
pvm.resetGeneric(program.raw, 0, tryAsGas(1000));
pvm.runProgram();

// Access register values after execution
const registers = HostCallRegisters.fromRaw(pvm.registers.getAllEncoded());
const reg0 = registers.get(0);

// Registers contain BigInt values
assert.strictEqual(typeof reg0, "bigint");
```
<!-- /example-code:pvm-registers -->
