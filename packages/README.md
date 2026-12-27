# Packages Directory

This directory contains the modular packages that make up the Typeberry project.

## Directory Structure

### `core/`

Fundamental packages providing low-level, browser-safe primitives:

- **bytes** - Byte and bit-vector utilities
- **codec** - JAM/GP encoding/decoding and message framing
- **collections** - Fixed-size arrays, sorted arrays/sets, and hash dictionaries/sets
- **crypto** - Cryptographic primitives (Blake2b, Keccak, Ed25519, Bandersnatch, BLS, trie, binary merkleization)
- **utils** - General utilities (numeric types, comparator, logging, JSON parser, listener)

### `jam/`

JAM (Join-Accumulate Machine) specific packages:

- **block** - JAM block definitions, constants, and JSON serialization (`json/`)
- **config** - JAM chain spec types and Node config loader/schemas (`node/`)
- **database** - Database abstractions (in-memory + optional Fjall backend under `fjall/`)
- **fuzz-proto** - Fuzzing protocol codec and IPC server (`ipc-server.ts`)
- **in-core** - In-core execution utilities (refine phase)
- **jamnp-s** - JAM network protocol implementation (`net/`, `tickets/`)
- **networking-offline** - Browser-safe callback-based offline JAM networking controller
- **node** - In-process JAM node, importer, authorship, and ticket generation
- **pvm** - PVM interface, host calls, and Ananas interpreter
- **rpc** - JAM JSON-RPC server, schemas, subscriptions, and handlers
- **state** - JAM state management, merkleization (`merkleization/`), JSON serialization (`json/`), and test vectors (`vectors/`)
- **transition** - State transition logic, Safrole (`safrole/`), MMR (`mmr/`), and shuffling (`shuffling/`)

## Adding New Packages

1. **Choose the right directory**: Place it in `packages/core/` or `packages/jam/` based on its purpose.
2. **Follow naming conventions**: Use kebab-case for directory names.
3. **Include package.json**: Each package should have its own `package.json` with proper metadata.
4. **Use `@typeberry` scope**: Package names use the `@typeberry/` scope and `"*"` version for local dependencies.
