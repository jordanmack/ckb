# Archive Node Implementation Files

Files modified or created for the archive node feature, sorted by lines changed (descending).

| Done | Lines | File | Changes |
|:----:|------:|-------|----------|
| [ ] | 1291 | `test/archive-node/src/tests/11-count-methods.test.ts` | +1291 -0 |
| [ ] | 888 | `util/migrate/src/archive_migration.rs` | +888 -0 |
| [ ] | 753 | `test/archive-node/src/tests/10-archive-module.test.ts` | +753 -0 |
| [ ] | 515 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/count_transactions_by_lifecycle.rs` | +515 -0 |
| [ ] | 468 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells_by_lifecycle.rs` | +468 -0 |
| [ ] | 396 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/count_cells_by_lifecycle.rs` | +396 -0 |
| [ ] | 365 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_transactions_count.rs` | +365 -0 |
| [ ] | 275 | `rpc/src/height_aware.rs` | +275 -0 |
| [ ] | 256 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells_count.rs` | +256 -0 |
| [ ] | 244 | `rpc/src/server.rs` | +229 -15 |
| [ ] | 188 | `rpc/src/module/archive.rs` | +188 -0 |
| [ ] | 186 | `util/jsonrpc-types/src/archive.rs` | +186 -0 |
| [ ] | 180 | `util/gen-types/src/generated/extensions.rs` | +180 -0 |
| [ ] | 178 | `store/src/cell.rs` | +114 -64 |
| [ ] | 171 | `ckb-bin/src/subcommand/archive_migrate.rs` | +171 -0 |
| [ ] | 140 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cell_lifecycle.rs` | +140 -0 |
| [ ] | 130 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells_capacity.rs` | +97 -33 |
| [ ] | 128 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_cells.rs` | +107 -21 |
| [ ] | 114 | `store/src/transaction.rs` | +110 -4 |
| [ ] | 109 | `rpc/src/module/chain.rs` | +109 -0 |
| [ ] | 101 | `util/indexer/src/indexer.rs` | +56 -45 |
| [ ] | 94 | `util/gen-types/src/extension/cell_lifecycle.rs` | +94 -0 |
| [ ] | 84 | `store/src/store.rs` | +80 -4 |
| [ ] | 74 | `ckb-bin/src/cli.rs` | +73 -1 |
| [ ] | 73 | `util/launcher/src/lib.rs` | +72 -1 |
| [ ] | 72 | `rpc/src/context.rs` | +72 -0 |
| [x] | 65 | `rpc/README.md` | +65 -0 |
| [ ] | 47 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/get_transactions.rs` | +46 -1 |
| [ ] | 36 | `store/src/db.rs` | +35 -1 |
| [x] | 35 | `ckb-bin/src/setup.rs` | +32 -3 |
| [ ] | 35 | `rpc/src/module/indexer.rs` | +33 -2 |
| [x] | 25 | `util/app-config/src/args.rs` | +25 -0 |
| [ ] | 13 | `rpc/src/module/rich_indexer.rs` | +10 -3 |
| [ ] | 12 | `db/src/db.rs` | +10 -2 |
| [ ] | 11 | `util/snapshot/src/lib.rs` | +11 -0 |
| [ ] | 10 | `util/jsonrpc-types/src/indexer.rs` | +5 -5 |
| [ ] | 9 | `util/app-config/src/legacy/store.rs` | +9 -0 |
| [x] | 9 | `db-schema/src/lib.rs` | +8 -1 |
| [ ] | 8 | `util/rich-indexer/src/service.rs` | +6 -2 |
| [ ] | 7 | `util/gen-types/schemas/extensions.mol` | +7 -0 |
| [ ] | 5 | `util/indexer/src/service.rs` | +3 -2 |
| [ ] | 5 | `rpc/src/service_builder.rs` | +4 -1 |
| [ ] | 4 | `util/app-config/src/lib.rs` | +2 -2 |
| [ ] | 4 | `util/app-config/src/configs/store.rs` | +3 -1 |
| [ ] | 4 | `resource/ckb.toml` | +4 -0 |
| [ ] | 3 | `util/gen-types/src/prelude.rs` | +3 -0 |
| [ ] | 3 | `util/gen-types/src/extension/mod.rs` | +3 -0 |
| [ ] | 3 | `ckb-bin/src/lib.rs` | +2 -1 |
| [ ] | 2 | `util/rich-indexer/src/indexer/mod.rs` | +1 -1 |
| [ ] | 2 | `util/rich-indexer/src/indexer_handle/mod.rs` | +1 -1 |
| [ ] | 2 | `util/rich-indexer/src/indexer_handle/async_indexer_handle/mod.rs` | +1 -1 |
| [ ] | 2 | `rpc/src/tests/setup.rs` | +1 -1 |
| [ ] | 2 | `rpc/src/lib.rs` | +2 -0 |
| [ ] | 2 | `ckb-bin/src/subcommand/mod.rs` | +2 -0 |
| [ ] | 7 | `util/rich-indexer/resources/migrations/20260105_drop_old_script_indexes.sql` | +7 -0 |
| [ ] | 1 | `util/rich-indexer/resources/create_sqlite_index.sql` | +1 -0 |
| [ ] | 1 | `util/rich-indexer/resources/create_postgres_index.sql` | +1 -0 |
| [ ] | 1 | `util/migrate/src/lib.rs` | +1 -0 |
| [ ] | 1 | `util/migrate/Cargo.toml` | +1 -0 |
| [ ] | 1 | `Cargo.lock` | +1 -0 |

**Total: 60 files, ~7,300 lines of implementation code**
