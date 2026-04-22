/**
 * Mainnet test data for archive node testing.
 *
 * These cells have been verified on mainnet and can be used to test
 * historical cell state queries.
 *
 * @see TEST_DATA.md for additional test addresses and performance benchmarks.
 */

import type { OutPoint, Script } from './rpc-client.js';

// =============================================================================
// Well-Known Script Code Hashes (Mainnet)
// Source: @ckb-lumos/config-manager and CKB Explorer
// =============================================================================

/** SECP256K1_BLAKE160 lock script - the default/fallback lock. */
export const SECP256K1_CODE_HASH =
	'0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8';

/** SECP256K1_BLAKE160_MULTISIG lock script. */
export const SECP256K1_MULTISIG_CODE_HASH =
	'0x5c5069eb0857efc65e1bca0c07df34c31663b3622fd3876c876320fc9634e2a8';

/** Omnilock V2 - universal lock supporting multiple auth methods. */
export const OMNILOCK_V2_CODE_HASH =
	'0x9b819793a64463aed77c615d6cb226eea5487ccfc0783043a587254cda2b6f26';

/** Omnilock V1 - earlier version of Omnilock. */
export const OMNILOCK_V1_CODE_HASH =
	'0xa4398768d87bd17aea1361edc3accd6a0117774dc4ebc813bfa173e8ac0d086d';

/** AnyoneCanPay (ACP) lock script. */
export const ANYONE_CAN_PAY_CODE_HASH =
	'0xd369597ff47f29fbc0d47d2e3775370d1250b85140c670e4718af712983a2354';

/** NervosDAO type script. */
export const NERVOS_DAO_CODE_HASH =
	'0x82d76d1b75fe2fd9a27dfbaa65a039221a380d76c926f378d3f81cf3e7e13f2e';

/** xUDT type script (hash_type: data1). */
export const XUDT_CODE_HASH =
	'0x50bd8d6680b8b9cf98b73f3c08faf8b2a21914311954118ad6609be6e78a1b95';

/** SUDT type script. */
export const SUDT_CODE_HASH =
	'0x5e7a36a77e68eecc013dfa2fe6a23f3b6c344b04005808694ae6dd45eea4cfd5';

// =============================================================================
// ⚠️ DANGEROUS QUERY PATTERNS - AVOID THESE
// =============================================================================
//
// These patterns will cause timeouts, SQLite locks, or return millions of cells:
//
// 1. SECP256K1 with empty args + prefix search:
//    { code_hash: SECP256K1_CODE_HASH, args: '0x', script_search_mode: 'prefix' }
//    → Returns ALL secp256k1 cells (millions).
//
// 2. Miner addresses (e.g., args: '0xdde7801c073dfb3464c7b1f05b806bb2bbb84e99'):
//    → Some addresses have 4.7M+ cells accumulated over time.
//
// 3. Unbounded consumed_block_range like [0, null]:
//    → Scans entire blockchain history.
//
// Always use specific args values or exact search mode for SECP256K1 queries.
// @see TEST_DATA.md for safe query patterns and performance benchmarks.
// =============================================================================

export interface TestCell {
  /** Human-readable description. */
  description: string;
  /** The cell's out_point. */
  outPoint: OutPoint;
  /** Block number where the cell was created (hex). */
  createdAtBlock: string;
  /** Block number where the cell was created (decimal). */
  createdAtBlockDecimal: number;
  /** Block number where the cell was consumed (hex), or null if never consumed. */
  consumedAtBlock: string | null;
  /** Block number where the cell was consumed (decimal), or null if never consumed. */
  consumedAtBlockDecimal: number | null;
  /** Number of blocks the cell was live. */
  lifespan: number | null;
  /** The cell's lock script (if known). */
  lockScript?: Script;
  /** Capacity in CKB (if known). */
  capacityCkb?: number;
}

/**
 * Test Cell #1: Recent short-lived cell.
 * Created at block 18,013,850, consumed at block 18,013,852.
 * Lifespan: 2 blocks.
 * Lock: Omnilock V1.
 */
export const TEST_CELL_RECENT: TestCell = {
  description: 'Recent short-lived cell (2 block lifespan)',
  outPoint: {
    tx_hash: '0x82f18d6dd30acd5aaf74737852cb020a38beaa481d21013344f597a2f5c4e7d9',
    index: '0x0',
  },
  createdAtBlock: '0x112de9a',
  createdAtBlockDecimal: 18013850,
  consumedAtBlock: '0x112de9c',
  consumedAtBlockDecimal: 18013852,
  lifespan: 2,
  // Omnilock V1
  lockScript: {
    code_hash: OMNILOCK_V1_CODE_HASH,
    hash_type: 'type',
    args: '0x0075c62406c6b180d8ffe96400d7f08e6e89d186dc00',
  },
  capacityCkb: 318,
};

/**
 * Test Cell #2: Older cell from block 10,000,000 era.
 * Created at block 9,999,990, consumed at block 10,000,000.
 * Lifespan: 10 blocks.
 * Lock: Non-standard/unknown (not a well-known script).
 */
export const TEST_CELL_OLDER: TestCell = {
  description: 'Older cell from block 10M era (10 block lifespan)',
  outPoint: {
    tx_hash: '0x61f7c56c7d84384e5ed31af1bc2aff16c678e1582dffa2246839d9b98ea8f53c',
    index: '0x1',
  },
  createdAtBlock: '0x989676',
  createdAtBlockDecimal: 9999990,
  consumedAtBlock: '0x989680',
  consumedAtBlockDecimal: 10000000,
  lifespan: 10,
  // Non-standard lock (not a well-known script)
  lockScript: {
    code_hash: '0x9376c3b5811942960a846691e16e477cf43d7c7fa654067c9948dfcd09a32137',
    hash_type: 'type',
    args: '0x05191cc2e9464ae17fb529aa4c6e81dc3f57bd90cb05191cc2e9464ae17fb529aa4c6e81dc3f57bd90cb',
  },
};

/**
 * Test Cell #3: Mid-range cell from block 5,000,000 era.
 * Created at block 4,999,996, consumed at block 5,000,000.
 * Lifespan: 4 blocks.
 * Lock: SECP256K1_BLAKE160 (default lock).
 */
export const TEST_CELL_MID: TestCell = {
  description: 'Mid-range cell from block 5M era (4 block lifespan)',
  outPoint: {
    tx_hash: '0x588ff6a4d67160b5bad0453e8a405d830f7d90832a840bef79ef3795b3802f98',
    index: '0x2',
  },
  createdAtBlock: '0x4c4b3c',
  createdAtBlockDecimal: 4999996,
  consumedAtBlock: '0x4c4b40',
  consumedAtBlockDecimal: 5000000,
  lifespan: 4,
  // SECP256K1_BLAKE160 (default lock)
  lockScript: {
    code_hash: SECP256K1_CODE_HASH,
    hash_type: 'type',
    args: '0xc45a83ea851eae30307ff47918ca3d2dabca7e52',
  },
};

/**
 * System Cell: SECP256K1 code cell from genesis.
 * This cell should always be live (never consumed).
 */
export const TEST_CELL_SYSTEM: TestCell = {
  description: 'SECP256K1 code cell from genesis (always live)',
  outPoint: {
    tx_hash: '0x71a7ba8fc96349fea0ed3a5c47992e3b4084b031a42264a018e0072e8172e46c',
    index: '0x0',
  },
  createdAtBlock: '0x0',
  createdAtBlockDecimal: 0,
  consumedAtBlock: null,
  consumedAtBlockDecimal: null,
  lifespan: null, // Still live
};

// =============================================================================
// Type Script Test Data (NervosDAO cells)
// =============================================================================

/** NervosDAO type script - used for DAO deposit/withdraw cells. */
export const NERVOS_DAO_TYPE_SCRIPT: Script = {
  code_hash: NERVOS_DAO_CODE_HASH,
  hash_type: 'type',
  args: '0x',
};

/**
 * Extended test cell interface including type script.
 */
export interface TestCellWithType extends TestCell {
  /** The cell's type script (if present). */
  typeScript?: Script;
}

/**
 * NervosDAO cell - Live (never consumed).
 * Created at block 64 (0x40), still live.
 * Lock: SECP256K1_BLAKE160.
 * Type: NervosDAO.
 */
export const TEST_CELL_DAO_LIVE: TestCellWithType = {
  description: 'NervosDAO deposit cell (live)',
  outPoint: {
    tx_hash: '0x1fdfec93d515009759b6c0a029775143bdeaa9b9883216fc82589cc53e17c195',
    index: '0x0',
  },
  createdAtBlock: '0x40',
  createdAtBlockDecimal: 64,
  consumedAtBlock: null,
  consumedAtBlockDecimal: null,
  lifespan: null,
  // SECP256K1_BLAKE160 (default lock)
  lockScript: {
    code_hash: SECP256K1_CODE_HASH,
    hash_type: 'type',
    args: '0xb5a27e6b01d309135b06089ce192a267ceada8ea',
  },
  typeScript: NERVOS_DAO_TYPE_SCRIPT,
};

/**
 * NervosDAO cell - Consumed.
 * Created at block 558 (0x22e), consumed at block 11174 (0x2ba6).
 * Lock: SECP256K1_BLAKE160.
 * Type: NervosDAO.
 */
export const TEST_CELL_DAO_CONSUMED: TestCellWithType = {
  description: 'NervosDAO deposit cell (consumed)',
  outPoint: {
    tx_hash: '0xd2933b105369bf30d040d5b4b9f47da7b9a4e5c654737adfbb282b6464533a0b',
    index: '0x0',
  },
  createdAtBlock: '0x22e',
  createdAtBlockDecimal: 558,
  consumedAtBlock: '0x2ba6',
  consumedAtBlockDecimal: 11174,
  lifespan: 10616,
  // SECP256K1_BLAKE160 (default lock)
  lockScript: {
    code_hash: SECP256K1_CODE_HASH,
    hash_type: 'type',
    args: '0xfbd7228b1a4863c3a1ee01313a088d41c51d0f49',
  },
  typeScript: NERVOS_DAO_TYPE_SCRIPT,
};

// =============================================================================
// xUDT Type Script Test Data (iCKB token cells)
// =============================================================================

/**
 * iCKB token type script - xUDT token wrapping NervosDAO deposits.
 * IMPORTANT: xUDT uses hash_type "data1", not "type".
 */
export const ICKB_TYPE_SCRIPT: Script = {
  code_hash: XUDT_CODE_HASH,
  hash_type: 'data1',
  args: '0xb73b6ab39d79390c6de90a09c96b290c331baf1798ed6f97aed02590929734e800000080',
};

/**
 * iCKB token cell - Live (never consumed).
 * Created at block 14,740,003 (0xe0ee23), still live.
 * Lock: Omnilock V2.
 * Type: xUDT (iCKB token).
 */
export const TEST_CELL_ICKB_LIVE: TestCellWithType = {
  description: 'iCKB token cell (live)',
  outPoint: {
    tx_hash: '0x7822556daf897a1815a9e593be3ccb6472e967f11bf296904204ef94c3439415',
    index: '0x0',
  },
  createdAtBlock: '0xe0ee23',
  createdAtBlockDecimal: 14740003,
  consumedAtBlock: null,
  consumedAtBlockDecimal: null,
  lifespan: null,
  // Omnilock V2
  lockScript: {
    code_hash: OMNILOCK_V2_CODE_HASH,
    hash_type: 'type',
    args: '0x019a1b251b0e67369788735265d27bf6fdfe58378400',
  },
  typeScript: ICKB_TYPE_SCRIPT,
};

/**
 * iCKB token cell - Consumed.
 * Created at block 14,639,282 (0xdf60b2), consumed at block 14,688,536 (0xe02118).
 * Lock: SECP256K1_BLAKE160.
 * Type: xUDT (iCKB token).
 */
export const TEST_CELL_ICKB_CONSUMED: TestCellWithType = {
  description: 'iCKB token cell (consumed)',
  outPoint: {
    tx_hash: '0x505e1df19d9aee46fa3be949004e86f06decd6cc93a54c57c6eb0c5bcb394e70',
    index: '0x1',
  },
  createdAtBlock: '0xdf60b2',
  createdAtBlockDecimal: 14639282,
  consumedAtBlock: '0xe02118',
  consumedAtBlockDecimal: 14688536,
  lifespan: 49254,
  // SECP256K1_BLAKE160 (default lock)
  lockScript: {
    code_hash: SECP256K1_CODE_HASH,
    hash_type: 'type',
    args: '0xd096cb29e2f68a85a46bd6bf6cbee6327959ba64',
  },
  typeScript: ICKB_TYPE_SCRIPT,
};

// =============================================================================
// Test Address Data (for get_cells_by_lifecycle testing)
// =============================================================================

/**
 * Test address configuration for script-based queries.
 */
export interface TestAddress {
  /** Human-readable description. */
  description: string;
  /** The lock script for this address. */
  lockScript: Script;
  /** Approximate number of live cells. */
  liveCellsApprox: number;
  /** Approximate number of consumed cells. */
  consumedCellsApprox: number;
  /** Block range where consumed cells exist [start, end]. */
  consumedBlockRange: [number, number];
}

/**
 * Test address with both live and consumed cells.
 * Good for testing [A] format (consumed >= A OR live) and mixed queries.
 * Total ~4,581 cells: ~282 live, ~4,299 consumed.
 * Lock: SECP256K1_BLAKE160.
 */
export const TEST_ADDRESS_MIXED: TestAddress = {
  description: 'Address with both live and consumed cells (~4.5K total)',
  // SECP256K1_BLAKE160 (default lock)
  lockScript: {
    code_hash: SECP256K1_CODE_HASH,
    hash_type: 'type',
    args: '0x3f2a10480bc2ad93987f1a84d2f25b6aad9a5e48',
  },
  liveCellsApprox: 282,
  consumedCellsApprox: 4299,
  consumedBlockRange: [13371612, 18156269],
};

/**
 * Specific consumed cell from TEST_ADDRESS_MIXED for lifecycle verification.
 */
export const TEST_CELL_ADDRESS_CONSUMED: TestCell = {
  description: 'Consumed cell from mixed address',
  outPoint: {
    tx_hash: '0xfeb283fab796fc8a3cef6f95cd4d22794fb28524e74baad8532d2d5759338860',
    index: '0x0',
  },
  createdAtBlock: '0xcc010c',
  createdAtBlockDecimal: 13369612,
  consumedAtBlock: '0xcc08dc',
  consumedAtBlockDecimal: 13371612,
  lifespan: 2000,
  lockScript: TEST_ADDRESS_MIXED.lockScript,
};

/**
 * All test cells for iteration.
 */
export const ALL_TEST_CELLS: TestCell[] = [
  TEST_CELL_RECENT,
  TEST_CELL_OLDER,
  TEST_CELL_MID,
  TEST_CELL_SYSTEM,
];

/**
 * Only consumed test cells (for lifecycle tests).
 */
export const CONSUMED_TEST_CELLS: TestCell[] = [
  TEST_CELL_RECENT,
  TEST_CELL_OLDER,
  TEST_CELL_MID,
];

/**
 * Test cells with type scripts.
 */
export const TYPE_SCRIPT_TEST_CELLS: TestCellWithType[] = [
  TEST_CELL_DAO_LIVE,
  TEST_CELL_DAO_CONSUMED,
  TEST_CELL_ICKB_LIVE,
  TEST_CELL_ICKB_CONSUMED,
];

/**
 * Consumed cells with type scripts.
 */
export const CONSUMED_TYPE_SCRIPT_CELLS: TestCellWithType[] = [
  TEST_CELL_DAO_CONSUMED,
  TEST_CELL_ICKB_CONSUMED,
];

/**
 * Live cells with type scripts.
 */
export const LIVE_TYPE_SCRIPT_CELLS: TestCellWithType[] = [
  TEST_CELL_DAO_LIVE,
  TEST_CELL_ICKB_LIVE,
];

/**
 * Helper to convert decimal block number to hex string.
 */
export function toHex(num: number): string {
  return '0x' + num.toString(16);
}

/**
 * Helper to convert hex string to decimal.
 */
export function fromHex(hex: string): number {
  return parseInt(hex, 16);
}

/**
 * Get a height one block before the given height.
 */
export function heightBefore(hex: string): string {
  return toHex(fromHex(hex) - 1);
}

/**
 * Get a height one block after the given height.
 */
export function heightAfter(hex: string): string {
  return toHex(fromHex(hex) + 1);
}
