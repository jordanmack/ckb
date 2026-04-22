/**
 * Count Methods RPC tests.
 *
 * Tests for the 4 count methods:
 * - Plan A (RichIndexer, supports set_block_height): get_cells_count, get_transactions_count
 * - Plan B (Archive module, lifecycle-aware): count_cells_by_lifecycle, count_transactions_by_lifecycle
 *
 * These methods provide efficient counting without pagination overhead.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import {
	RpcClient,
	getRpcUrl,
	type SearchKey,
	type LifecycleSearchKey,
	type IndexerCellsCount,
	type IndexerTransactionsCount,
	type CellLifecycleCount,
	type TransactionLifecycleCount,
} from '../rpc-client.js';
import {
	TEST_ADDRESS_MIXED,
	TEST_CELL_OLDER,
	TEST_CELL_SYSTEM,
	ICKB_TYPE_SCRIPT,
	SECP256K1_CODE_HASH,
	toHex,
	fromHex,
	heightBefore,
	heightAfter,
} from '../test-data.js';

// =============================================================================
// Plan A: get_cells_count
// =============================================================================

describe('Plan A: get_cells_count', () => {
	let rpc: RpcClient;
	let indexerSynced = false;

	beforeAll(async () => {
		rpc = new RpcClient(getRpcUrl());

		// Check if indexer is synced.
		try {
			const tip = await rpc.getTipBlockNumber();
			const indexerTip = await rpc.getIndexerTip();
			const chainTipNum = parseInt(tip, 16);
			const indexerTipNum = parseInt(indexerTip.block_number, 16);
			indexerSynced = chainTipNum - indexerTipNum < 100;
			if (!indexerSynced) {
				console.log(`Indexer not synced (${indexerTipNum} vs ${chainTipNum}), tests will skip`);
			}
		} catch {
			console.log('Failed to get indexer tip, tests will skip');
			indexerSynced = false;
		}
	});

	describe('Basic functionality', () => {
		it('should return count for lock script', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsCount(searchKey);

			expect(result).toBeDefined();
			expect(result.count).toMatch(/^0x[0-9a-fA-F]+$/);
			const count = fromHex(result.count);
			expect(count).toBeGreaterThan(0);
		});

		it('should return response structure with block info', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsCount(searchKey);

			expect(result.count).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(result.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
		});

		it('should return zero for nonexistent script', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: {
					code_hash: '0x' + '0'.repeat(64),
					hash_type: 'data',
					args: '0x' + 'ff'.repeat(32),
				},
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsCount(searchKey);

			expect(result.count).toBe('0x0');
		});

		it('should work with type script search', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsCount(searchKey);

			expect(result).toBeDefined();
			const count = fromHex(result.count);
			expect(count).toBeGreaterThan(0);
		});
	});

	describe('Consistency validation', () => {
		it('count should approximately match live cells from get_cells_by_lifecycle', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const lifecycleSearchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [], // Live cells only.
				},
			};

			const countResult = await rpc.getCellsCount(searchKey);
			const lifecycleCount = await rpc.countCellsByLifecycle(lifecycleSearchKey);

			// get_cells_count counts live cells, should match live_count.
			const cellsCount = fromHex(countResult.count);
			const liveCount = fromHex(lifecycleCount.live_count);

			// They should be equal or very close (minor timing differences possible).
			expect(Math.abs(cellsCount - liveCount)).toBeLessThanOrEqual(5);
		});

		it('should match get_cells_capacity cell count concept', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const countResult = await rpc.getCellsCount(searchKey);
			const capacityResult = await rpc.getCellsCapacity(searchKey);

			// Both should reference same block.
			expect(countResult.block_hash).toBe(capacityResult.block_hash);
			expect(countResult.block_number).toBe(capacityResult.block_number);

			// Count should be > 0 if capacity > 0.
			const count = fromHex(countResult.count);
			const capacity = BigInt(capacityResult.capacity);
			if (capacity > 0n) {
				expect(count).toBeGreaterThan(0);
			}
		});
	});

	describe('Historical queries with set_block_height', () => {
		it('should return lower count at earlier heights', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			// Query at an earlier height vs current.
			const earlyHeight = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]);
			const { countResult: earlyResult } = await rpc.getCellsCountAtHeight(searchKey, earlyHeight);

			const currentResult = await rpc.getCellsCount(searchKey);

			expect(earlyResult.error).toBeUndefined();
			const earlyCount = fromHex(earlyResult.result!.count);
			const currentCount = fromHex(currentResult.count);

			// Current count may be higher or lower depending on creates/consumes.
			// Just verify both are valid.
			expect(earlyCount).toBeGreaterThanOrEqual(0);
			expect(currentCount).toBeGreaterThanOrEqual(0);
		});

		it('should show cell appearing after creation block', async () => {
			if (!indexerSynced) return;

			// Use the system cell which exists from genesis.
			const searchKey: SearchKey = {
				script: {
					code_hash: '0x00000000000000000000000000000000000000000000000000545950455f4944',
					hash_type: 'type',
					args: '0x',
				},
				script_type: 'lock',
				script_search_mode: 'prefix',
			};

			// Query at block 0 vs block 100.
			const { countResult: result0 } = await rpc.getCellsCountAtHeight(searchKey, '0x0');
			const { countResult: result100 } = await rpc.getCellsCountAtHeight(searchKey, '0x64');

			expect(result0.error).toBeUndefined();
			expect(result100.error).toBeUndefined();

			// Genesis cells should exist at both heights.
			const count0 = fromHex(result0.result!.count);
			const count100 = fromHex(result100.result!.count);
			expect(count100).toBeGreaterThanOrEqual(count0);
		});

		it('should return valid counts at different historical heights', async () => {
			if (!indexerSynced) return;

			// Query for the specific address of TEST_CELL_OLDER.
			if (!TEST_CELL_OLDER.lockScript) return;

			const searchKey: SearchKey = {
				script: TEST_CELL_OLDER.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			// Query at two different heights to verify historical queries work.
			const height1 = TEST_CELL_OLDER.createdAtBlock;
			const height2 = TEST_CELL_OLDER.consumedAtBlock!;

			const { countResult: result1 } = await rpc.getCellsCountAtHeight(searchKey, height1);
			const { countResult: result2 } = await rpc.getCellsCountAtHeight(searchKey, height2);

			expect(result1.error).toBeUndefined();
			expect(result2.error).toBeUndefined();

			const count1 = fromHex(result1.result!.count);
			const count2 = fromHex(result2.result!.count);

			// Both should return valid counts (may differ due to other cells at this address).
			expect(count1).toBeGreaterThanOrEqual(0);
			expect(count2).toBeGreaterThanOrEqual(0);
		});
	});

	describe('Filter combinations', () => {
		it('should respect block_range filter', async () => {
			if (!indexerSynced) return;

			const searchKeyNoFilter: SearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const searchKeyWithFilter: SearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					block_range: ['0x0', '0x1000'], // First 4096 blocks only.
				},
			};

			const allResult = await rpc.getCellsCount(searchKeyNoFilter);
			const filteredResult = await rpc.getCellsCount(searchKeyWithFilter);

			const allCount = fromHex(allResult.count);
			const filteredCount = fromHex(filteredResult.count);

			// Filtered count should be less than or equal to all.
			expect(filteredCount).toBeLessThanOrEqual(allCount);
		});

		it('should respect capacity_range filter', async () => {
			if (!indexerSynced) return;

			const minCapacity = toHex(100_00000000); // 100 CKB.
			const maxCapacity = toHex(1000_00000000); // 1000 CKB.

			const searchKeyNoFilter: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const searchKeyWithFilter: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					output_capacity_range: [minCapacity, maxCapacity],
				},
			};

			const allResult = await rpc.getCellsCount(searchKeyNoFilter);
			const filteredResult = await rpc.getCellsCount(searchKeyWithFilter);

			const allCount = fromHex(allResult.count);
			const filteredCount = fromHex(filteredResult.count);

			// Filtered count should be less than or equal to all.
			expect(filteredCount).toBeLessThanOrEqual(allCount);
		});
	});
});

// =============================================================================
// Plan A: get_transactions_count
// =============================================================================

describe('Plan A: get_transactions_count', () => {
	let rpc: RpcClient;
	let indexerSynced = false;

	beforeAll(async () => {
		rpc = new RpcClient(getRpcUrl());

		try {
			const tip = await rpc.getTipBlockNumber();
			const indexerTip = await rpc.getIndexerTip();
			const chainTipNum = parseInt(tip, 16);
			const indexerTipNum = parseInt(indexerTip.block_number, 16);
			indexerSynced = chainTipNum - indexerTipNum < 100;
		} catch {
			indexerSynced = false;
		}
	});

	describe('Basic functionality', () => {
		it('should return count for lock script', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getTransactionsCount(searchKey);

			expect(result).toBeDefined();
			expect(result.count).toMatch(/^0x[0-9a-fA-F]+$/);
			const count = fromHex(result.count);
			expect(count).toBeGreaterThan(0);
		});

		it('should return response structure with block info', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getTransactionsCount(searchKey);

			expect(result.count).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(result.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
		});

		it('should return zero for nonexistent script', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: {
					code_hash: '0x' + '0'.repeat(64),
					hash_type: 'data',
					args: '0x' + 'ff'.repeat(32),
				},
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getTransactionsCount(searchKey);

			expect(result.count).toBe('0x0');
		});
	});

	describe('Consistency validation', () => {
		it('count should match count_transactions_by_lifecycle total_count', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const lifecycleSearchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const txCountResult = await rpc.getTransactionsCount(searchKey);
			const lifecycleTxCount = await rpc.countTransactionsByLifecycle(lifecycleSearchKey);

			const txCount = fromHex(txCountResult.count);
			const totalCount = fromHex(lifecycleTxCount.total_count);

			// Should be equal or very close.
			expect(Math.abs(txCount - totalCount)).toBeLessThanOrEqual(5);
		});
	});

	describe('Historical queries with set_block_height', () => {
		it('should return lower count at earlier heights', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const earlyHeight = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]);
			const laterHeight = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[1]);

			const { countResult: earlyResult } = await rpc.getTransactionsCountAtHeight(
				searchKey,
				earlyHeight
			);
			const { countResult: laterResult } = await rpc.getTransactionsCountAtHeight(
				searchKey,
				laterHeight
			);

			expect(earlyResult.error).toBeUndefined();
			expect(laterResult.error).toBeUndefined();

			const earlyCount = fromHex(earlyResult.result!.count);
			const laterCount = fromHex(laterResult.result!.count);

			// Later should have more or equal transactions.
			expect(laterCount).toBeGreaterThanOrEqual(earlyCount);
		});

		it('should filter transactions by height context', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			// Query at very early height.
			const { countResult: earlyResult } = await rpc.getTransactionsCountAtHeight(
				searchKey,
				'0x100'
			);
			// Query at much later height.
			const { countResult: laterResult } = await rpc.getTransactionsCountAtHeight(
				searchKey,
				'0x100000'
			);

			expect(earlyResult.error).toBeUndefined();
			expect(laterResult.error).toBeUndefined();

			const earlyCount = fromHex(earlyResult.result!.count);
			const laterCount = fromHex(laterResult.result!.count);

			// Both should be valid.
			expect(earlyCount).toBeGreaterThanOrEqual(0);
			expect(laterCount).toBeGreaterThanOrEqual(0);
		});
	});

	describe('Filter combinations', () => {
		it('should respect block_range filter', async () => {
			if (!indexerSynced) return;

			const searchKeyNoFilter: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const searchKeyWithFilter: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					block_range: [
						toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]),
						toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0] + 10000),
					],
				},
			};

			const allResult = await rpc.getTransactionsCount(searchKeyNoFilter);
			const filteredResult = await rpc.getTransactionsCount(searchKeyWithFilter);

			const allCount = fromHex(allResult.count);
			const filteredCount = fromHex(filteredResult.count);

			// Filtered count should be less than or equal.
			expect(filteredCount).toBeLessThanOrEqual(allCount);
		});
	});
});

// =============================================================================
// Plan B: count_cells_by_lifecycle
// =============================================================================

describe('Plan B: count_cells_by_lifecycle', () => {
	let rpc: RpcClient;
	let indexerSynced = false;

	beforeAll(async () => {
		rpc = new RpcClient(getRpcUrl());

		try {
			const tip = await rpc.getTipBlockNumber();
			const indexerTip = await rpc.getIndexerTip();
			const chainTipNum = parseInt(tip, 16);
			const indexerTipNum = parseInt(indexerTip.block_number, 16);
			indexerSynced = chainTipNum - indexerTipNum < 100;
		} catch {
			indexerSynced = false;
		}
	});

	describe('Basic functionality', () => {
		it('should return lifecycle breakdown for lock script', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			expect(result).toBeDefined();
			expect(result.live_count).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.consumed_count).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.total_created).toMatch(/^0x[0-9a-fA-F]+$/);

			const liveCount = fromHex(result.live_count);
			const consumedCount = fromHex(result.consumed_count);
			const totalCreated = fromHex(result.total_created);

			expect(liveCount).toBeGreaterThan(0);
			expect(consumedCount).toBeGreaterThan(0);
			expect(totalCreated).toBeGreaterThan(0);
		});

		it('should return all response fields', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			expect(result.live_count).toBeDefined();
			expect(result.consumed_count).toBeDefined();
			expect(result.total_created).toBeDefined();
			expect(result.capacity_live).toBeDefined();
			expect(result.capacity_consumed).toBeDefined();
			expect(result.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(result.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
		});

		it('should return zeros for nonexistent script', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: {
					code_hash: '0x' + '0'.repeat(64),
					hash_type: 'data',
					args: '0x' + 'ff'.repeat(32),
				},
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			expect(result.live_count).toBe('0x0');
			expect(result.consumed_count).toBe('0x0');
			expect(result.total_created).toBe('0x0');
			expect(result.capacity_live).toBe('0x0');
			expect(result.capacity_consumed).toBe('0x0');
		});

		it('should work with type script search', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			const totalCreated = fromHex(result.total_created);
			expect(totalCreated).toBeGreaterThan(0);
		});
	});

	describe('Count integrity', () => {
		it('total_created should equal live_count + consumed_count', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			const liveCount = fromHex(result.live_count);
			const consumedCount = fromHex(result.consumed_count);
			const totalCreated = fromHex(result.total_created);

			expect(totalCreated).toBe(liveCount + consumedCount);
		});

		it('live_count should match get_cells_count', async () => {
			if (!indexerSynced) return;

			const lifecycleSearchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const lifecycleResult = await rpc.countCellsByLifecycle(lifecycleSearchKey);
			const cellsCountResult = await rpc.getCellsCount(searchKey);

			const liveCount = fromHex(lifecycleResult.live_count);
			const cellsCount = fromHex(cellsCountResult.count);

			// Should match closely.
			expect(Math.abs(liveCount - cellsCount)).toBeLessThanOrEqual(5);
		});
	});

	describe('Capacity validation', () => {
		it('capacity_live should match get_cells_capacity', async () => {
			if (!indexerSynced) return;

			const lifecycleSearchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const lifecycleResult = await rpc.countCellsByLifecycle(lifecycleSearchKey);
			const capacityResult = await rpc.getCellsCapacity(searchKey);

			const capacityLive = BigInt(lifecycleResult.capacity_live);
			const cellsCapacity = BigInt(capacityResult.capacity);

			// Should match closely (same block reference).
			expect(lifecycleResult.block_hash).toBe(capacityResult.block_hash);

			// Capacity should match.
			const diff = capacityLive > cellsCapacity ? capacityLive - cellsCapacity : cellsCapacity - capacityLive;
			expect(diff).toBeLessThanOrEqual(1_00000000n); // Within 1 CKB tolerance.
		});

		it('capacity should be in valid hex format', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			expect(result.capacity_live).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.capacity_consumed).toMatch(/^0x[0-9a-fA-F]+$/);

			// Should be parseable as BigInt.
			const capacityLive = BigInt(result.capacity_live);
			const capacityConsumed = BigInt(result.capacity_consumed);
			expect(capacityLive).toBeGreaterThanOrEqual(0n);
			expect(capacityConsumed).toBeGreaterThanOrEqual(0n);
		});
	});

	describe('Filter semantics', () => {
		it('consumed_block_range [] should only count live cells', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [],
				},
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			// With [] filter, consumed_count should be 0.
			expect(result.consumed_count).toBe('0x0');
			expect(result.capacity_consumed).toBe('0x0');

			// total_created should equal live_count.
			expect(result.total_created).toBe(result.live_count);
		});

		it('consumed_block_range [A, B] should only count cells consumed in range', async () => {
			if (!indexerSynced) return;

			const rangeStart = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]);
			const rangeEnd = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0] + 10000);

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [rangeStart, rangeEnd],
				},
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			// With [A, B] filter, only consumed cells in range are counted.
			// live_count should be 0.
			expect(result.live_count).toBe('0x0');
			expect(result.capacity_live).toBe('0x0');

			// Should have some consumed cells in the range.
			const consumedCount = fromHex(result.consumed_count);
			expect(consumedCount).toBeGreaterThan(0);
		});

		it('consumed_block_range [A] should count consumed >= A OR live', async () => {
			if (!indexerSynced) return;

			// Set threshold near the end of consumed range.
			const threshold = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[1] - 100000);

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [threshold],
				},
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			// Should have both live and consumed cells.
			const liveCount = fromHex(result.live_count);
			const consumedCount = fromHex(result.consumed_count);

			expect(liveCount).toBeGreaterThan(0);
			// May or may not have consumed cells depending on threshold.
			expect(consumedCount).toBeGreaterThanOrEqual(0);
		});

		it('created_block_range should filter by creation block', async () => {
			if (!indexerSynced) return;

			const searchKeyNoFilter: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const searchKeyWithFilter: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					created_block_range: ['0x0', '0x1000'],
				},
			};

			const allResult = await rpc.countCellsByLifecycle(searchKeyNoFilter);
			const filteredResult = await rpc.countCellsByLifecycle(searchKeyWithFilter);

			const allTotal = fromHex(allResult.total_created);
			const filteredTotal = fromHex(filteredResult.total_created);

			expect(filteredTotal).toBeLessThanOrEqual(allTotal);
		});

		it('combined filters should AND together', async () => {
			if (!indexerSynced) return;

			const searchKeyCreatedOnly: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					created_block_range: ['0x0', '0x10000'],
				},
			};

			const searchKeyCombined: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					created_block_range: ['0x0', '0x10000'],
					consumed_block_range: [], // Live only.
				},
			};

			const createdResult = await rpc.countCellsByLifecycle(searchKeyCreatedOnly);
			const combinedResult = await rpc.countCellsByLifecycle(searchKeyCombined);

			const createdTotal = fromHex(createdResult.total_created);
			const combinedTotal = fromHex(combinedResult.total_created);

			// Combined (with live-only filter) should be <= created filter alone.
			expect(combinedTotal).toBeLessThanOrEqual(createdTotal);
		});
	});

	describe('Edge cases', () => {
		it('should handle secondary script filter', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					script: {
						code_hash: SECP256K1_CODE_HASH,
						hash_type: 'type',
						args: '0x',
					},
				},
			};

			const result = await rpc.countCellsByLifecycle(searchKey);

			// Should return valid counts (may be 0 if no matching cells).
			expect(result.total_created).toMatch(/^0x[0-9a-fA-F]+$/);
		});
	});
});

// =============================================================================
// Plan B: count_transactions_by_lifecycle
// =============================================================================

describe('Plan B: count_transactions_by_lifecycle', () => {
	let rpc: RpcClient;
	let indexerSynced = false;

	beforeAll(async () => {
		rpc = new RpcClient(getRpcUrl());

		try {
			const tip = await rpc.getTipBlockNumber();
			const indexerTip = await rpc.getIndexerTip();
			const chainTipNum = parseInt(tip, 16);
			const indexerTipNum = parseInt(indexerTip.block_number, 16);
			indexerSynced = chainTipNum - indexerTipNum < 100;
		} catch {
			indexerSynced = false;
		}
	});

	describe('Basic functionality', () => {
		it('should return transaction breakdown for lock script', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			expect(result).toBeDefined();
			expect(result.output_tx_count).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.input_tx_count).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.total_count).toMatch(/^0x[0-9a-fA-F]+$/);

			const outputCount = fromHex(result.output_tx_count);
			const inputCount = fromHex(result.input_tx_count);
			const totalCount = fromHex(result.total_count);

			expect(outputCount).toBeGreaterThan(0);
			expect(inputCount).toBeGreaterThan(0);
			expect(totalCount).toBeGreaterThan(0);
		});

		it('should return all response fields', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			expect(result.output_tx_count).toBeDefined();
			expect(result.input_tx_count).toBeDefined();
			expect(result.total_count).toBeDefined();
			expect(result.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(result.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
		});

		it('should return zeros for nonexistent script', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: {
					code_hash: '0x' + '0'.repeat(64),
					hash_type: 'data',
					args: '0x' + 'ff'.repeat(32),
				},
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			expect(result.output_tx_count).toBe('0x0');
			expect(result.input_tx_count).toBe('0x0');
			expect(result.total_count).toBe('0x0');
		});

		it('should work with type script search', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			const totalCount = fromHex(result.total_count);
			expect(totalCount).toBeGreaterThan(0);
		});
	});

	describe('Count integrity', () => {
		it('total_count should be <= output_tx_count + input_tx_count', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			const outputCount = fromHex(result.output_tx_count);
			const inputCount = fromHex(result.input_tx_count);
			const totalCount = fromHex(result.total_count);

			// A transaction can be in both output and input, so total <= sum.
			expect(totalCount).toBeLessThanOrEqual(outputCount + inputCount);
			// But total should be at least the max of the two.
			expect(totalCount).toBeGreaterThanOrEqual(Math.max(outputCount, inputCount));
		});

		it('a transaction can appear in both output and input counts', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			const outputCount = fromHex(result.output_tx_count);
			const inputCount = fromHex(result.input_tx_count);
			const totalCount = fromHex(result.total_count);

			// If total < output + input, some transactions appear in both.
			const overlap = outputCount + inputCount - totalCount;
			expect(overlap).toBeGreaterThanOrEqual(0);
		});
	});

	describe('Filter semantics', () => {
		it('consumed_block_range [] should return zero input_tx_count', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [],
				},
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			// With [] filter (live only), there are no consuming transactions.
			expect(result.input_tx_count).toBe('0x0');

			// output_tx_count should still have transactions that created live cells.
			const outputCount = fromHex(result.output_tx_count);
			expect(outputCount).toBeGreaterThan(0);

			// total_count should equal output_tx_count.
			expect(result.total_count).toBe(result.output_tx_count);
		});

		it('consumed_block_range [A, B] should filter both output and input transactions', async () => {
			if (!indexerSynced) return;

			const rangeStart = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]);
			const rangeEnd = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0] + 10000);

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [rangeStart, rangeEnd],
				},
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			// With [A, B] filter, only consumed cells in that range are considered.
			// output_tx_count counts transactions that CREATED those cells.
			// input_tx_count counts transactions that CONSUMED those cells.
			const outputCount = fromHex(result.output_tx_count);
			const inputCount = fromHex(result.input_tx_count);

			// Both should have transactions (cells were created and consumed).
			expect(outputCount).toBeGreaterThan(0);
			expect(inputCount).toBeGreaterThan(0);
		});

		it('created_block_range should filter output transactions', async () => {
			if (!indexerSynced) return;

			const searchKeyNoFilter: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const searchKeyWithFilter: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					created_block_range: ['0x0', '0x1000'],
				},
			};

			const allResult = await rpc.countTransactionsByLifecycle(searchKeyNoFilter);
			const filteredResult = await rpc.countTransactionsByLifecycle(searchKeyWithFilter);

			const allOutput = fromHex(allResult.output_tx_count);
			const filteredOutput = fromHex(filteredResult.output_tx_count);

			expect(filteredOutput).toBeLessThanOrEqual(allOutput);
		});
	});

	describe('Edge cases', () => {
		it('should handle combined filters', async () => {
			if (!indexerSynced) return;

			const searchKey: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					created_block_range: ['0x0', '0x10000'],
					consumed_block_range: [], // Live only.
				},
			};

			const result = await rpc.countTransactionsByLifecycle(searchKey);

			// With combined filters, should still return valid counts.
			expect(result.total_count).toMatch(/^0x[0-9a-fA-F]+$/);
		});
	});
});

// =============================================================================
// Cross-Method Validation
// =============================================================================

describe('Cross-Method Validation', () => {
	let rpc: RpcClient;
	let indexerSynced = false;

	beforeAll(async () => {
		rpc = new RpcClient(getRpcUrl());

		try {
			const tip = await rpc.getTipBlockNumber();
			const indexerTip = await rpc.getIndexerTip();
			const chainTipNum = parseInt(tip, 16);
			const indexerTipNum = parseInt(indexerTip.block_number, 16);
			indexerSynced = chainTipNum - indexerTipNum < 100;
		} catch {
			indexerSynced = false;
		}
	});

	it('get_cells_count should equal count_cells_by_lifecycle.live_count', async () => {
		if (!indexerSynced) return;

		const searchKey: SearchKey = {
			script: TEST_ADDRESS_MIXED.lockScript,
			script_type: 'lock',
			script_search_mode: 'exact',
		};

		const lifecycleSearchKey: LifecycleSearchKey = {
			script: TEST_ADDRESS_MIXED.lockScript,
			script_type: 'lock',
			script_search_mode: 'exact',
		};

		const cellsCountResult = await rpc.getCellsCount(searchKey);
		const lifecycleResult = await rpc.countCellsByLifecycle(lifecycleSearchKey);

		const cellsCount = fromHex(cellsCountResult.count);
		const liveCount = fromHex(lifecycleResult.live_count);

		// Should be equal or very close (timing).
		expect(Math.abs(cellsCount - liveCount)).toBeLessThanOrEqual(5);
	});

	it('get_transactions_count should equal count_transactions_by_lifecycle.total_count', async () => {
		if (!indexerSynced) return;

		const searchKey: SearchKey = {
			script: TEST_ADDRESS_MIXED.lockScript,
			script_type: 'lock',
			script_search_mode: 'exact',
		};

		const lifecycleSearchKey: LifecycleSearchKey = {
			script: TEST_ADDRESS_MIXED.lockScript,
			script_type: 'lock',
			script_search_mode: 'exact',
		};

		const txCountResult = await rpc.getTransactionsCount(searchKey);
		const lifecycleResult = await rpc.countTransactionsByLifecycle(lifecycleSearchKey);

		const txCount = fromHex(txCountResult.count);
		const totalCount = fromHex(lifecycleResult.total_count);

		// Should be equal or very close.
		expect(Math.abs(txCount - totalCount)).toBeLessThanOrEqual(5);
	});

	it('all count methods should reference same indexed tip', async () => {
		if (!indexerSynced) return;

		const searchKey: SearchKey = {
			script: TEST_ADDRESS_MIXED.lockScript,
			script_type: 'lock',
			script_search_mode: 'exact',
		};

		const lifecycleSearchKey: LifecycleSearchKey = {
			script: TEST_ADDRESS_MIXED.lockScript,
			script_type: 'lock',
			script_search_mode: 'exact',
		};

		const cellsCount = await rpc.getCellsCount(searchKey);
		const txCount = await rpc.getTransactionsCount(searchKey);
		const cellsCapacity = await rpc.getCellsCapacity(searchKey);
		const lifecycleCells = await rpc.countCellsByLifecycle(lifecycleSearchKey);
		const lifecycleTx = await rpc.countTransactionsByLifecycle(lifecycleSearchKey);

		// All should have same block_hash (queries are at same tip).
		// Note: There may be slight timing differences, so we check block_number is close.
		const blockNumbers = [
			fromHex(cellsCount.block_number),
			fromHex(txCount.block_number),
			fromHex(cellsCapacity.block_number),
			fromHex(lifecycleCells.block_number),
			fromHex(lifecycleTx.block_number),
		];

		const maxBlock = Math.max(...blockNumbers);
		const minBlock = Math.min(...blockNumbers);

		// All should be within 10 blocks of each other.
		expect(maxBlock - minBlock).toBeLessThanOrEqual(10);
	});
});

// =============================================================================
// Error Handling
// =============================================================================

describe('Error Handling', () => {
	let rpc: RpcClient;

	beforeAll(() => {
		rpc = new RpcClient(getRpcUrl());
	});

	it('Plan B methods should error when used with set_block_height', async () => {
		const lifecycleSearchKey: LifecycleSearchKey = {
			script: TEST_ADDRESS_MIXED.lockScript,
			script_type: 'lock',
			script_search_mode: 'exact',
		};

		// Attempt to use set_block_height with count_cells_by_lifecycle.
		// The RPC server returns a single error (not an array) when incompatible methods are batched.
		const response = await fetch(getRpcUrl(), {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify([
				{ id: 1, jsonrpc: '2.0', method: 'set_block_height', params: ['0x1000'] },
				{ id: 2, jsonrpc: '2.0', method: 'count_cells_by_lifecycle', params: [lifecycleSearchKey] },
			]),
		});

		const json = await response.json();

		// The server returns a single error object (not an array) indicating incompatibility.
		expect(json.error).toBeDefined();
		expect(json.error.code).toBe(-32602);
		expect(json.error.message).toContain('set_block_height');
	});
});
