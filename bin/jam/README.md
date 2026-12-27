# @typeberry/jam

Command-line interface for running a Typeberry JAM node.

## Usage

```bash
jam [options]
jam [options] dev <dev-validator-index> [--fast-forward]
jam [options] import <bin-or-json-blocks>
jam [options] export <output-directory-or-file>
jam [options] fuzz-target [--init-genesis-from-ancestry] [socket-path=/tmp/jam_target.sock]
```

## Commands

### `jam` (default)

Run a JAM node in regular operation mode.

```bash
jam --name=my-node --config=default
```

### `jam dev <index>`

Run a JAM node in development mode as a validator. The `<index>` parameter determines the validator slot and automatically configures:

- Node name (e.g., `jam-1`, `jam-2`)
- Networking port (12346, 12347, etc.)
- Local bootnodes for a 5-validator dev network
- Block authoring capabilities

```bash
# Start first dev validator
jam dev 1

# Start second dev validator
jam dev 2
```

### `jam import <files...>`

Import blocks from one or more `.bin` or `.json` files into the node's database. The node will start, import the blocks, and then exit.

```bash
jam import blocks/block-1.bin blocks/block-2.bin
```

### `jam export <output>`

Export blocks from the node's database to the specified output directory or file.

```bash
jam export ./exported-blocks
```

### `jam fuzz-target [socket]`

Run the node as a fuzzing target, listening on the specified Unix socket path (defaults to `/tmp/jam_target.sock`).

```bash
jam fuzz-target /tmp/custom_socket.sock
```

## Options

### `--name`

Override the node name. This affects the networking key derivation and database location.

Default: `jam`

```bash
jam --name=alice
```

### `--config`

Configuration directives for the node. Can be specified multiple times and are evaluated left to right.

A configuration directive can be:

- A path to a config file
- An inline JSON object
- One of the predefined configs: `dev`, `default`

Default: `default`

**Examples:**

```bash
# Use dev configuration
jam --config=dev

# Merge JSON object onto dev config
jam --config=dev --config='{"chain_spec": {"bootnodes": []}}'

# Merge contents of JSON file onto dev config
jam --config=dev --config=override.json

# Use custom config file
jam --config=custom-config.json
```

### `--flavor`

Override chain spec flavor (`tiny` or `full`).

```bash
jam --flavor=full
```

### `--chain-spec`

Override the JIP-4 chain spec from a JSON file.

```bash
jam --config=dev --chain-spec=/path/to/chain-spec.json
```

### `--db-path` / `--in-memory`

Override the database base directory with `--db-path=<dir>`, or disable persistent storage with `--in-memory`.

```bash
jam --db-path=/tmp/jam-db
jam --in-memory
```

## Environment Variables

### `JAM_LOG`

Control logging output. Set to a comma-separated list of log filters.

```bash
JAM_LOG=trace jam dev 1
JAM_LOG=networking:debug,state:trace jam
```

### `JAM_FUZZ*` (Standard Target Packaging)

When `JAM_FUZZ` is set, the node starts in fuzz-target mode regardless of any
command-line arguments (passing CLI args alongside `JAM_FUZZ` is rejected).
This is the entrypoint expected by the
[JAM conformance fuzz target packaging](https://github.com/davxy/jam-conformance/tree/main/fuzz-proto#standard-target-packaging)
contract.

| Variable             | Required                  | Purpose                                                                                                                                                                                                                                                        |
| -------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `JAM_FUZZ`           | Yes (any non-empty value) | Activates fuzz mode.                                                                                                                                                                                                                                           |
| `JAM_FUZZ_SPEC`      | Yes                       | Chain spec: `tiny` or `full`.                                                                                                                                                                                                                                  |
| `JAM_FUZZ_SOCK_PATH` | Yes                       | Unix domain socket path the target listens on.                                                                                                                                                                                                                 |
| `JAM_FUZZ_DATA_PATH` | No                        | Database location. A real path runs the target against the hybrid backend (in-memory leaves plus an on-disk fjall value store, recommended for full-spec runs to bound memory). Unset, empty, or `undefined` keeps the fully in-memory database (the default). |
| `JAM_FUZZ_LOG_LEVEL` | No                        | Log verbosity: `error`, `warn`, `info`, `debug`, `trace`. Overrides `JAM_LOG` in fuzz mode.                                                                                                                                                                    |

The target stays up across multiple fuzzer sessions; on each `Initialize`
message it resets the state to the genesis sent by the fuzzer. By default the
state is held entirely in memory. If `JAM_FUZZ_DATA_PATH` points at a real
directory, the target uses a hybrid backend instead (wiped on every reset, so
each session starts clean); if that store cannot be opened it logs a warning and
falls back to in-memory. The hybrid backend keeps the trie-leaf sets in memory
(so it still prunes at finality depth 10_000 to bound memory, like the in-memory
backend) but persists the large values to an on-disk fjall store fronted by an
in-memory LRU cache. This keeps memory bounded while the large values live on
disk.

**Docker example:**

```bash
docker run --rm \
  -e JAM_FUZZ=1 \
  -e JAM_FUZZ_SPEC=tiny \
  -e JAM_FUZZ_SOCK_PATH=/tmp/jam.sock \
  -e JAM_FUZZ_DATA_PATH=/tmp/jam-data \
  -v /tmp:/tmp \
  typeberry:latest
```

## Development

The `dev` command is designed for local testing with multiple validators:

```bash
# Terminal 1
jam dev 1

# Terminal 2
jam dev 2

# Terminal 3
jam dev 3
```

Each validator automatically discovers the others via local bootnodes and begins block production.
