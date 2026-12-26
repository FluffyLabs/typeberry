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
import { Blake2b } from "@typeberry/hash";
import { Encoder } from "@typeberry/codec";
import { ed25519 } from "@typeberry/crypto";
```

Import directly from `@typeberry/lib` using subpath imports:

```typescript
// With @typeberry/lib - single package installation
import { Blake2b } from "@typeberry/lib/hash";
import { Encoder } from "@typeberry/lib/codec";
import { ed25519 } from "@typeberry/lib/crypto";

const blake2b = await Blake2b.createHasher();
const encoded = Encoder.encodeObject(schema, value);
const keypair = await ed25519.generateKeypair();
```

### Available Modules

The following modules are available as subpath imports (e.g., `@typeberry/lib/block`):

- `block` - Block structures and types
- `block-json` - JSON serialization for blocks
- `bytes` - Byte array utilities
- `codec` - JAM/GP codec implementation
- `collections` - Specialized data structures
- `config` - Configuration types
- `config-node` - Node configuration utilities
- `crypto` - Cryptographic primitives (Ed25519, Sr25519, BLS)
- `crypto-browser` - Browser-safe cryptographic sizes and opaque data types
- `database` - Database abstractions
- `erasure-coding` - Erasure coding implementation
- `fuzz-proto` - Fuzzing protocol support
- `hash` - Hashing functions (Blake2b, etc.)
- `importer` - Typeberry importer utilities
- `jam-host-calls` - JAM-specific host calls
- `json-parser` - JSON parsing utilities
- `logger` - Logging framework
- `mmr` - Merkle Mountain Range implementation
- `networking-offline` - Programmatically controlled offline JAM networking implementation
- `numbers` - Fixed-size numeric types
- `ordering` - Ordering and comparison utilities
- `pvm-host-calls` - PVM host call implementations
- `pvm-interface` - PVM interface and program utilities
- `pvm-interpreter` - PVM bytecode interpreter
- `shuffling` - Shuffling algorithms
- `state` - State management
- `state-json` - JSON serialization for state
- `state-merkleization` - State Merkleization
- `state-vectors` - State test vectors
- `transition` - State transition functions
- `trie` - Trie data structures
- `utils` - General utilities
- `workers-api` - Workers API utilities

### Browser-safe crypto metadata

Use `@typeberry/lib/crypto-browser` when browser code only needs encoded
cryptographic sizes or opaque key and signature types:

```typescript
import { ED25519_SIGNATURE_BYTES } from "@typeberry/lib/crypto-browser";
import type { Ed25519Signature } from "@typeberry/lib/crypto-browser";
```

This entry point does not load signing, verification, native bindings, or WASM
initialization. Use `@typeberry/lib/crypto` when those operations are required.

### Offline networking controller

The offline networking module is a browser-safe implementation of the standard
networking-worker protocol. A node host can wire its `network` endpoint to an
importer and best-header source, while callers control peer traffic through
`offline`:

<!-- example-code:networking-offline -->
```typescript
import { createAuthorshipNetworkingComms, startOfflineNetworkingWorker } from "@typeberry/lib/networking-offline";
import { Block, emptyBlock, reencodeAsView, tryAsEpoch } from "@typeberry/lib/block";
import { Bytes } from "@typeberry/lib/bytes";
import { tinyChainSpec } from "@typeberry/lib/config";
import { HASH_SIZE, WithHash } from "@typeberry/lib/hash";
import { DirectPort } from "@typeberry/lib/workers-api";

type BlockView = import("@typeberry/lib/block").BlockView;
type HeaderHash = import("@typeberry/lib/block").HeaderHash;

// Start without authorship (submitted tickets default to rejected with `false`).
const standalone = startOfflineNetworkingWorker();
const rejectedWithoutAuthorship = await standalone.offline.submitTickets(tryAsEpoch(0), []);
await standalone.finish();

// Or connect a custom authorship peer port using `createAuthorshipNetworkingComms`.
const [networkingPort, authorshipPort] = DirectPort.pair();
const worker = startOfflineNetworkingWorker(networkingPort);
const authorship = createAuthorshipNetworkingComms(authorshipPort);
authorship.setOnReceivedTickets(async () => true);

// Connect blocks received through offline networking to the importer.
const importedBlocks: BlockView[] = [];
worker.network.setOnBlocks(async (blocks) => {
  importedBlocks.push(...blocks);
});

const block = reencodeAsView(Block.Codec, emptyBlock(), tinyChainSpec);
await worker.offline.submitBlock(block);

// Outgoing online-network announcements are observable programmatically.
let announcedHeader: unknown = null;
worker.offline.announcedHeaders.once((header) => {
  announcedHeader = header;
});
const header = WithHash.new(Bytes.zero(HASH_SIZE).asOpaque<HeaderHash>(), block.header.view());
await worker.network.sendNewHeader(header);

const acceptedWithAuthorship = await worker.offline.submitTickets(tryAsEpoch(0), []);

await worker.finish();
authorship.destroy();
```
<!-- /example-code:networking-offline -->

`submitBlock` and `submitBlocks` resolve once the standard networking protocol
has delivered the blocks; importer acceptance remains intentionally separate.
`submitTickets` returns the connected authorship module's validation decision.
The announcement events expose headers and ticket messages that online
networking would distribute to peers. Calling `finish()` is idempotent, and
submission methods reject after shutdown.

The concrete `@typeberry/node` package deliberately does not compose this
controller yet. A future node integration should expose an RPC or equivalent
control surface so external callers can submit offline network traffic.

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
import { isU8, tryAsU32, tryAsU8 } from "@typeberry/lib/numbers";

// Create typed numbers
const smallNumber = tryAsU8(42);
const largeNumber = tryAsU32(1000000);

// Type checking
assert.ok(isU8(42));
assert.strictEqual(smallNumber, 42);
assert.strictEqual(largeNumber, 1000000);
```
<!-- /example-code:numbers -->

### Hashing with Blake2b

<!-- example-code:hash-blake2b -->
```typescript
import { Blake2b } from "@typeberry/lib/hash";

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
import { Blake2b } from "@typeberry/lib/hash";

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
import { Blake2b } from "@typeberry/lib/hash";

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

### PVM Interpreter - Basic Usage

<!-- example-code:pvm-basic -->
```typescript
import { Interpreter } from "@typeberry/lib/pvm-interpreter";
import { Status, tryAsGas } from "@typeberry/lib/pvm-interface";
import { BytesBlob } from "@typeberry/lib/bytes";

// Load a PVM program from hex
const programHex = "0x0000213308013309012803009577ff51070c648ac8980864a928f3648733083309013200499352d500";
const program = BytesBlob.parseBlob(programHex);

// Create interpreter and initialize with program
const pvm = Interpreter.new();
pvm.resetGeneric(program.raw, 0, tryAsGas(1000));

// dump the program data
console.table(pvm.dumpProgram());

// Run the program
pvm.runProgram();

// Program executed successfully
assert.equal(pvm.getStatus(), Status.OOG);
assert.equal(pvm.getPC(), 12);
```
<!-- /example-code:pvm-basic -->

### PVM Interpreter - Accessing Registers

<!-- example-code:pvm-registers -->
```typescript
import { Interpreter } from "@typeberry/lib/pvm-interpreter";
import { tryAsGas } from "@typeberry/lib/pvm-interface";
import { BytesBlob } from "@typeberry/lib/bytes";

const programHex = "0x0000210408010409010503000277ff07070c528a08980852a905f3528704080409111300499352d500";
const program = BytesBlob.parseBlob(programHex);

const pvm = Interpreter.new();
pvm.resetGeneric(program.raw, 0, tryAsGas(1000));
pvm.runProgram();

// Access register values after execution
const reg0 = pvm.registers.getU64(0);

// Registers contain BigInt values
assert.strictEqual(typeof reg0, "bigint");
```
<!-- /example-code:pvm-registers -->

### PVM Interpreter - Gas Tracking

<!-- example-code:pvm-gas -->
```typescript
import { Interpreter } from "@typeberry/lib/pvm-interpreter";
import { tryAsGas } from "@typeberry/lib/pvm-interface";
import { BytesBlob } from "@typeberry/lib/bytes";

const programHex = "0x0000210408010409010503000277ff07070c528a08980852a905f3528704080409111300499352d500";
const program = BytesBlob.parseBlob(programHex);

const initialGas = tryAsGas(1000);
const pvm = new Interpreter();
pvm.resetGeneric(program.raw, 0, initialGas);
pvm.runProgram();

// Check remaining gas after execution
const remainingGas = pvm.gas.get();

// Gas should have been consumed
assert.ok(remainingGas < initialGas);
```
<!-- /example-code:pvm-gas -->
