# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Important Rules

- **Never stop or start the archive node without explicit permission.** The user manages the node lifecycle. Assume it is running and inform the user if discovered otherwise.

## Project Overview

CKB (Common Knowledge Base) is a public permissionless layer-1 blockchain using Proof of Work and improved Nakamoto consensus. It's the layer 1 of Nervos Network, implementing a RISC-V based virtual machine (CKB-VM) for smart contracts and using the Cell Model for state representation.

## Build Commands

### Standard Development Build
```bash
cargo build --locked --bin ckb --release --features deadlock_detection,with_sentry
```

### Production Build
```bash
make prod
```
This builds with profile optimization (LTO enabled, single codegen unit) and features `with_sentry,with_dns_seeding`.

### Portable Production Build
```bash
make prod_portable
```

### Other Build Targets
- `make profiling` - Build for profiling without debug symbols.
- `make profiling-with-debug-symbols` - Build for profiling with debug symbols.
- `make trace-tokio` - Build with tokio unstable tracing enabled.

## Testing Commands

### Quick Tests (excludes ignored tests)
```bash
make quick-test
```
Runs `cargo nextest` with default ignore behavior plus doc tests.

### Full Test Suite (includes ignored tests)
```bash
make test
```

### Run Single Test
```bash
cargo nextest run --features deadlock_detection,with_sentry -p <package_name> <test_name>
```

### Integration Tests
```bash
make integration
```
Builds release binary and runs Python-based integration tests in `test/` directory. Requires `git submodule update --init`.

### Doc Tests
```bash
make doc-test
```

### CLI Tests
```bash
make cli-test
```
Runs bats-based command line interface tests.

## Code Quality

### Format Check
```bash
make fmt
```

### Linting
```bash
make clippy
```
Runs clippy with strict flags including `-D missing_docs`.

### Auto-fix Format and Clippy
```bash
make bless
```

### Security Audit
```bash
make security-audit
```

### Check Dependencies
```bash
make check-crates
make check-licenses
```

## Architecture

### Core Subsystems

**chain/** - ChainService handles block importing and verification coordination. Operates via ChainController which receives requests through channels. Manages orphan blocks and unverified block preloading.

**store/** - ChainStore trait provides the database abstraction layer. ChainDB wraps RocksDB with StoreSnapshot for read operations and StoreTransaction/StoreWriteBatch for writes. Uses StoreCache for performance.

**sync/** - Block synchronization protocol implementation. Handles initial block download, headers-first sync, and ongoing chain synchronization with peers.

**tx-pool/** - Transaction pool management. Validates and maintains pending transactions, handles transaction dependencies, and provides transaction selection for mining.

**verification/** - Split into two layers: base verification (stateless) and contextual verification (stateful). Includes Switch mechanism to toggle verification rules during development.

**network/** - P2P networking layer built on tentacle framework. Handles peer discovery, connection management, and protocol multiplexing.

**rpc/** - JSON-RPC API server. See `rpc/README.md` for detailed API documentation.

**script/** - CKB-VM integration layer for script execution. Handles both lock scripts and type scripts.

**miner/** - Block mining and template generation.

**shared/** - Shared state and consensus data structures used across subsystems.

**spec/** - Chain specification definitions for mainnet, testnet, and development chains.

### Key Utilities

**util/types/** - Core type definitions including BlockView, HeaderView, TransactionView using the Cell Model.

**util/gen-types/** - Generated code from Molecule schemas. Molecule is the serialization format for CKB primitives.

**util/app-config/** - Configuration file parsing and management.

**util/launcher/** - Application startup and subsystem initialization.

**db/** and **db-schema/** - RocksDB wrapper and schema definitions.

**freezer/** - Archival storage for old block data.

## Molecule Schema System

CKB uses Molecule for serialization. Schema files are in `util/gen-types/schemas/`:
- `blockchain.mol` - Core blockchain types.
- `extensions.mol` - Extended types.
- `protocols.mol` - Network protocol messages.

### Regenerate Molecule Code
```bash
make gen
```
Requires moleculec version 0.9.2. Check version: `moleculec --version`.

## Development Notes

### Commit Guidelines
Follow Conventional Commits format.

### Feature Flags
- `deadlock_detection` - Enable parking_lot deadlock detection.
- `with_sentry` - Enable Sentry error reporting.
- `with_dns_seeding` - Enable DNS-based peer discovery.
- `profiling` - Enable jemalloc profiling.
- `portable` - Build without CPU-specific optimizations.
- `march-native` - Build with native CPU optimizations.
- `tokio-trace` - Enable tokio console tracing (requires `--cfg tokio_unstable`).

### Default Features for Development
`CKB_FEATURES=deadlock_detection,with_sentry` for most development builds.

### Integration Test Binary
Integration tests use a separate binary `ckb-test` defined in `test/src/main.rs`. Run with:
```bash
cargo run --bin ckb-test -- --bin ../target/release/ckb <test_specs>
```

### Binary Location
Main binary: `target/release/ckb` or `target/debug/ckb`.

### Node Initialization
```bash
ckb init --chain mainnet  # or testnet, dev
```

### Channel-Based Architecture
Major subsystems communicate via `ckb-channel` (wrapper around crossbeam-channel) using Request/Response patterns. The chain service, sync service, and network service all use this model.

## Documentation Generation

### Generate RPC Docs
```bash
make gen-rpc-doc
```

### Generate Rust Docs
```bash
make doc
```

### Generate Hashes Reference
```bash
make gen-hashes
```

## Archive Node Feature

The archive node feature allows historical cell state queries at specific block heights.

### Key Files

- **Design Doc**: `ARCHIVE_NODE_DESIGN.md` - Complete design specification.
- **Implementation Status**: `ARCHIVE_NODE_IMPLEMENTATION_STATUS.md` - Progress tracking.
- **RPC Context**: `rpc/src/context.rs` - Task-local storage for query height.
- **Cell Lifecycle**: `store/src/cell.rs` - Lifecycle tracking in attach/detach.
- **Migration**: `util/migrate/src/archive_migration.rs` - Bidirectional migration.
- **Startup Validation**: `util/launcher/src/lib.rs` - Archive mode validation.
- **Schema**: `util/gen-types/schemas/extensions.mol` - CellLifecycle molecule type.

### Configuration

Enable archive mode in `ckb.toml`:
```toml
[store]
archive_enable = true
```

### RPC Usage

Use `set_block_height` in batch requests to query historical state:
```bash
curl -X POST http://127.0.0.1:8114 -H 'Content-Type: application/json' -d '[
  {"id":1,"jsonrpc":"2.0","method":"set_block_height","params":["0xa"]},
  {"id":2,"jsonrpc":"2.0","method":"get_live_cell","params":[{"tx_hash":"0x...","index":"0x0"},true]}
]'
```

### Migration Commands

```bash
# Migrate from pruning to archive mode.
ckb archive-migrate --to-archive

# Migrate from archive to pruning mode.
ckb archive-migrate --to-pruning

# Check migration status.
ckb archive-migrate --status

# Resume interrupted migration.
ckb archive-migrate --resume

# Abandon interrupted migration.
ckb archive-migrate --abandon
```

### Known Limitations

- Migration requires the node to be stopped (offline migration).
- **Regular indexer is NOT supported in archive mode.** Use Rich Indexer instead.
- Indexer databases are automatically deleted during migration and rebuilt on next startup.
- **SQLite locking issue:** Rich Indexer queries with broad search criteria (e.g., empty args with prefix search) can trigger SQLite database locking that blocks all indexer operations. Always use specific args values or exact search mode. If the indexer enters a locked retry loop, restart the node. **Recommendation:** Use PostgreSQL instead of SQLite to avoid locking issues and improve query performance.

### Query Guidelines

**Avoid these query patterns (will cause timeouts or locking):**
- **Empty args with prefix search:** Querying the default lock script (secp256k1) with empty args returns millions of cells. Always provide specific args values.
- **Miner addresses:** Miner addresses accumulate millions of cell outputs over time. Use regular user addresses for testing.
- **Unbounded consumed_block_range:** Queries like `[0, null]` scan the entire history. Use narrow block ranges when possible.

**For testing, use addresses with:**
- Fewer than 10,000 total cells (ideally 100-1,000).
- A mix of live and consumed cells.
- Activity across multiple blocks for lifecycle testing.

### Indexer Archive Mode

**Important: Archive mode requires Rich Indexer.** The regular indexer cannot be used because its dual-scan approach (live + consumed indexes) has broken pagination and ordering.

**Configuration for archive mode:**
```toml
[rpc]
modules = ["Net", "Pool", "Miner", "Chain", "Stats", "Subscription", "Experiment", "Debug", "IntegrationTest", "Alert", "RichIndexer"]

[store]
archive_enable = true
```

**Rich Indexer:**
- Already retains consumed cells with `is_spent = 1` flag.
- Query uses LEFT JOIN pattern for correct pagination with historical queries.
- Required SQL indexes: `idx_input_output_id`, `idx_input_consumed_tx_id`, `idx_output_table_lock_script_is_spent`, `idx_output_table_type_script_is_spent`.
- No additional storage required for archive mode.

**Key Files for Indexer Archive Mode:**
- `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells.rs` - SQL query modifications.
- `util/rich-indexer/src/service.rs` - Archive mode configuration.
- `rpc/src/service_builder.rs` - Passes archive_mode to indexer services and validates configuration.
- `store/src/store.rs` - `get_cell_lifecycle()` for consumed block lookup.
