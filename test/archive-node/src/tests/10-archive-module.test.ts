/**
 * Archive Module RPC tests.
 *
 * Tests for get_cell_lifecycle and get_cells_by_lifecycle methods.
 * These methods provide lifecycle-aware cell queries for archive nodes.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import {
	RpcClient,
	getRpcUrl,
	type LifecycleSearchKey,
	type CellWithLifecycle,
} from '../rpc-client.js';
import {
	TEST_CELL_RECENT,
	TEST_CELL_OLDER,
	TEST_CELL_MID,
	TEST_CELL_SYSTEM,
	TEST_CELL_DAO_LIVE,
	TEST_CELL_DAO_CONSUMED,
	TEST_CELL_ICKB_LIVE,
	TEST_CELL_ICKB_CONSUMED,
	TEST_ADDRESS_MIXED,
	NERVOS_DAO_TYPE_SCRIPT,
	ICKB_TYPE_SCRIPT,
	SECP256K1_CODE_HASH,
	toHex,
	fromHex,
	type TestCell,
	type TestCellWithType,
} from '../test-data.js';

describe('Archive Module: get_cell_lifecycle', () => {
	let rpc: RpcClient;

	beforeAll(() => {
		rpc = new RpcClient(getRpcUrl());
	});

	describe('Consumed cells', () => {
		it('should return lifecycle for recently consumed cell', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_RECENT.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.out_point.tx_hash).toBe(TEST_CELL_RECENT.outPoint.tx_hash);
			expect(result!.out_point.index).toBe(TEST_CELL_RECENT.outPoint.index);
			expect(result!.created_block_number).toBe(TEST_CELL_RECENT.createdAtBlock);
			expect(result!.consumed_block_number).toBe(TEST_CELL_RECENT.consumedAtBlock);
			expect(result!.output_data).toBeNull(); // with_data = false
		});

		it('should return lifecycle for older consumed cell', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_OLDER.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.created_block_number).toBe(TEST_CELL_OLDER.createdAtBlock);
			expect(result!.consumed_block_number).toBe(TEST_CELL_OLDER.consumedAtBlock);
		});

		it('should return lifecycle for mid-range consumed cell', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_MID.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.created_block_number).toBe(TEST_CELL_MID.createdAtBlock);
			expect(result!.consumed_block_number).toBe(TEST_CELL_MID.consumedAtBlock);
		});
	});

	describe('consumed_by_tx field', () => {
		it('should return consumed_by_tx for consumed cell', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_RECENT.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.consumed_block_number).not.toBeNull();
			expect(result!.consumed_by_tx).not.toBeNull();
			expect(result!.consumed_by_tx).toMatch(/^0x[0-9a-fA-F]{64}$/);
		});

		it('should return null consumed_by_tx for live cell', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_SYSTEM.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.consumed_block_number).toBeNull();
			expect(result!.consumed_by_tx).toBeNull();
		});

		it('should return consistent consumed_by_tx and consumed_block_number', async () => {
			// For consumed cells, both should be non-null.
			const consumed = await rpc.getCellLifecycle(TEST_CELL_DAO_CONSUMED.outPoint, false);
			expect(consumed).not.toBeNull();
			expect(consumed!.consumed_block_number).not.toBeNull();
			expect(consumed!.consumed_by_tx).not.toBeNull();

			// For live cells, both should be null.
			const live = await rpc.getCellLifecycle(TEST_CELL_DAO_LIVE.outPoint, false);
			expect(live).not.toBeNull();
			expect(live!.consumed_block_number).toBeNull();
			expect(live!.consumed_by_tx).toBeNull();
		});
	});

	describe('Live cells (never consumed)', () => {
		it('should return lifecycle for system cell with null consumed_block_number', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_SYSTEM.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.created_block_number).toBe(TEST_CELL_SYSTEM.createdAtBlock);
			expect(result!.consumed_block_number).toBeNull();
		});

		it('should return lifecycle for live NervosDAO cell', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_DAO_LIVE.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.created_block_number).toBe(TEST_CELL_DAO_LIVE.createdAtBlock);
			expect(result!.consumed_block_number).toBeNull();
			// Verify type script is present
			expect(result!.output.type).toBeDefined();
			expect(result!.output.type?.code_hash).toBe(NERVOS_DAO_TYPE_SCRIPT.code_hash);
		});

		it('should return lifecycle for live iCKB cell', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_ICKB_LIVE.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.created_block_number).toBe(TEST_CELL_ICKB_LIVE.createdAtBlock);
			expect(result!.consumed_block_number).toBeNull();
			// Verify type script is present
			expect(result!.output.type).toBeDefined();
			expect(result!.output.type?.code_hash).toBe(ICKB_TYPE_SCRIPT.code_hash);
		});
	});

	describe('with_data parameter', () => {
		it('should return output_data when with_data=true', async () => {
			// System cell has data (the secp256k1 code)
			const result = await rpc.getCellLifecycle(TEST_CELL_SYSTEM.outPoint, true);

			expect(result).not.toBeNull();
			expect(result!.output_data).not.toBeNull();
			expect(result!.output_data!.length).toBeGreaterThan(2); // More than just "0x"
		});

		it('should return null output_data when with_data=false', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_SYSTEM.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.output_data).toBeNull();
		});

		it('should return iCKB token amount data when with_data=true', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_ICKB_LIVE.outPoint, true);

			expect(result).not.toBeNull();
			expect(result!.output_data).not.toBeNull();
			// xUDT cells have 16-byte UInt128 amount as data
			// "0x" + 32 hex chars = 34 chars minimum
			expect(result!.output_data!.length).toBeGreaterThanOrEqual(34);
		});
	});

	describe('Output structure', () => {
		it('should return correct output fields', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_RECENT.outPoint, false);

			expect(result).not.toBeNull();
			// Verify output structure
			expect(result!.output.capacity).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result!.output.lock.code_hash).toBeDefined();
			expect(result!.output.lock.hash_type).toBeDefined();
			expect(result!.output.lock.args).toBeDefined();
		});

		it('should return type script for cells with type', async () => {
			const result = await rpc.getCellLifecycle(TEST_CELL_DAO_CONSUMED.outPoint, false);

			expect(result).not.toBeNull();
			expect(result!.output.type).not.toBeNull();
			expect(result!.output.type?.code_hash).toBe(NERVOS_DAO_TYPE_SCRIPT.code_hash);
			expect(result!.output.type?.hash_type).toBe(NERVOS_DAO_TYPE_SCRIPT.hash_type);
		});
	});

	describe('Error cases', () => {
		it('should return null for nonexistent cell', async () => {
			const result = await rpc.getCellLifecycle(
				{
					tx_hash: '0x' + '0'.repeat(64),
					index: '0x0',
				},
				false
			);

			expect(result).toBeNull();
		});

		it('should return null for nonexistent output index', async () => {
			const result = await rpc.getCellLifecycle(
				{
					tx_hash: TEST_CELL_RECENT.outPoint.tx_hash,
					index: '0xffff', // Very high index that doesn't exist
				},
				false
			);

			expect(result).toBeNull();
		});
	});
});

describe('Archive Module: get_cells_by_lifecycle', () => {
	let rpc: RpcClient;

	beforeAll(() => {
		rpc = new RpcClient(getRpcUrl());
	});

	describe('Basic lock script search', () => {
		it('should find cells by lock script', async () => {
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			expect(result).toBeDefined();
			expect(result.objects).toBeDefined();
			expect(Array.isArray(result.objects)).toBe(true);
			expect(result.objects.length).toBeGreaterThan(0);
			expect(result.objects.length).toBeLessThanOrEqual(10);

			// Verify all returned cells have the correct lock script
			for (const cell of result.objects) {
				expect(cell.output.lock.code_hash).toBe(TEST_ADDRESS_MIXED.lockScript.code_hash);
				expect(cell.output.lock.args).toBe(TEST_ADDRESS_MIXED.lockScript.args);
			}
		});

		it('should return lifecycle info for each cell', async () => {
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x5');

			expect(result.objects.length).toBeGreaterThan(0);

			for (const cell of result.objects) {
				expect(cell.created_block_number).toMatch(/^0x[0-9a-fA-F]+$/);
				// consumed_block_number can be null (live) or hex string (consumed)
				if (cell.consumed_block_number !== null) {
					expect(cell.consumed_block_number).toMatch(/^0x[0-9a-fA-F]+$/);
				}
			}
		});
	});

	describe('Type script search', () => {
		it('should find NervosDAO cells by type script', async () => {
			const searchKey: LifecycleSearchKey = {
				script: NERVOS_DAO_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			expect(result.objects.length).toBeGreaterThan(0);

			// Verify all returned cells have NervosDAO type script
			for (const cell of result.objects) {
				expect(cell.output.type).not.toBeNull();
				expect(cell.output.type?.code_hash).toBe(NERVOS_DAO_TYPE_SCRIPT.code_hash);
			}
		});

		it('should find iCKB cells by type script (xUDT with data1)', async () => {
			const searchKey: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			expect(result.objects.length).toBeGreaterThan(0);

			// Verify all returned cells have iCKB type script
			for (const cell of result.objects) {
				expect(cell.output.type).not.toBeNull();
				expect(cell.output.type?.code_hash).toBe(ICKB_TYPE_SCRIPT.code_hash);
				expect(cell.output.type?.hash_type).toBe('data1');
			}
		});
	});

	describe('consumed_block_range: [] (live cells only)', () => {
		it('should return only live cells when consumed_block_range is empty array', async () => {
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [],
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x14'); // 20 cells

			expect(result.objects.length).toBeGreaterThan(0);

			// All cells should be live (never consumed)
			for (const cell of result.objects) {
				expect(cell.consumed_block_number).toBeNull();
			}
		});
	});

	describe('consumed_block_range: [A, B] (consumed in range)', () => {
		it('should return only cells consumed in specified range', async () => {
			// Use a range that includes TEST_ADDRESS_MIXED consumed cells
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

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x14');

			expect(result.objects.length).toBeGreaterThan(0);

			// All cells should be consumed within the range
			for (const cell of result.objects) {
				expect(cell.consumed_block_number).not.toBeNull();
				const consumedAt = fromHex(cell.consumed_block_number!);
				expect(consumedAt).toBeGreaterThanOrEqual(fromHex(rangeStart));
				expect(consumedAt).toBeLessThan(fromHex(rangeEnd));
			}
		});
	});

	describe('consumed_block_range: [A, null] (consumed >= A)', () => {
		it('should return cells consumed at or after specified block', async () => {
			const threshold = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]);

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [threshold, null],
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x14');

			expect(result.objects.length).toBeGreaterThan(0);

			// All cells should be consumed at >= threshold
			for (const cell of result.objects) {
				expect(cell.consumed_block_number).not.toBeNull();
				const consumedAt = fromHex(cell.consumed_block_number!);
				expect(consumedAt).toBeGreaterThanOrEqual(fromHex(threshold));
			}
		});
	});

	describe('consumed_block_range: [null, B] (consumed < B)', () => {
		it('should return cells consumed before specified block', async () => {
			// Use TEST_ADDRESS_MIXED which has consumed cells in range 13,371,612 - 18,156,269.
			// Set threshold to early in the range so we find cells consumed before it.
			const threshold = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0] + 5000);

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [null, threshold],
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x14');

			// Should find consumed cells before threshold.
			expect(result.objects.length).toBeGreaterThan(0);

			// All cells should be consumed before threshold.
			for (const cell of result.objects) {
				expect(cell.consumed_block_number).not.toBeNull();
				const consumedAt = fromHex(cell.consumed_block_number!);
				expect(consumedAt).toBeLessThan(fromHex(threshold));
			}
		});
	});

	describe('consumed_block_range: [A] (consumed >= A OR live)', () => {
		it('should return cells matching the filter (consumed >= A OR live)', async () => {
			// Set threshold near the end of the consumed range so we filter out most consumed cells.
			// This makes it more likely to see live cells in the results.
			const threshold = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[1] - 100000);

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [threshold],
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x64'); // 100 cells

			expect(result.objects.length).toBeGreaterThan(0);

			// Verify the filter semantics: all returned cells should be either:
			// - live (consumed_block_number === null), OR
			// - consumed at >= threshold
			for (const cell of result.objects) {
				if (cell.consumed_block_number !== null) {
					const consumedAt = fromHex(cell.consumed_block_number);
					expect(consumedAt).toBeGreaterThanOrEqual(fromHex(threshold));
				}
				// else: live cell - allowed by the filter
			}
		});

		it('should include live cells in results', async () => {
			// Use empty array format [] to get only live cells, verifying we have live cells.
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					consumed_block_range: [],
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			// Should have live cells.
			expect(result.objects.length).toBeGreaterThan(0);
			for (const cell of result.objects) {
				expect(cell.consumed_block_number).toBeNull();
			}
		});
	});

	describe('Secondary script filter', () => {
		it('should filter by type script when searching by lock', async () => {
			// Search by NervosDAO type script with secondary lock filter.
			// SAFE: Primary search is on NervosDAO type script (small result set),
			// then we filter by SECP256K1 lock. This is NOT a dangerous pattern
			// because we're not doing a primary SECP256K1 prefix search.
			const searchKey: LifecycleSearchKey = {
				script: NERVOS_DAO_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					// Secondary filter: match any SECP256K1 lock script.
					// Safe because it only filters the NervosDAO cells, not all cells.
					script: {
						code_hash: SECP256K1_CODE_HASH,
						hash_type: 'type',
						args: '0x',
					},
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			expect(result.objects.length).toBeGreaterThan(0);

			// All cells should have NervosDAO type script.
			for (const cell of result.objects) {
				expect(cell.output.type).not.toBeNull();
				expect(cell.output.type?.code_hash).toBe(NERVOS_DAO_TYPE_SCRIPT.code_hash);
			}

			// All cells should have SECP256K1 lock script.
			for (const cell of result.objects) {
				expect(cell.output.lock.code_hash).toBe(SECP256K1_CODE_HASH);
			}
		});
	});

	describe('created_block_range filter', () => {
		it('should filter by created block range', async () => {
			const rangeStart = '0x0';
			const rangeEnd = '0x1000'; // First 4096 blocks

			const searchKey: LifecycleSearchKey = {
				script: NERVOS_DAO_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					created_block_range: [rangeStart, rangeEnd],
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			// All returned cells should be created within range
			for (const cell of result.objects) {
				const createdAt = fromHex(cell.created_block_number);
				expect(createdAt).toBeGreaterThanOrEqual(0);
				expect(createdAt).toBeLessThan(0x1000);
			}
		});
	});

	describe('output_capacity_range filter', () => {
		it('should filter by capacity range', async () => {
			// Filter for cells with capacity >= 100 CKB and < 1000 CKB
			const minCapacity = toHex(100_00000000); // 100 CKB in shannons
			const maxCapacity = toHex(1000_00000000); // 1000 CKB in shannons

			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				filter: {
					output_capacity_range: [minCapacity, maxCapacity],
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			// All returned cells should have capacity within range
			for (const cell of result.objects) {
				const capacity = BigInt(cell.output.capacity);
				expect(capacity).toBeGreaterThanOrEqual(BigInt(minCapacity));
				expect(capacity).toBeLessThan(BigInt(maxCapacity));
			}
		});
	});

	describe('with_data parameter', () => {
		it('should include output_data when with_data=true', async () => {
			const searchKey: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				with_data: true,
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x5');

			expect(result.objects.length).toBeGreaterThan(0);

			// iCKB cells should have data (UInt128 amount)
			for (const cell of result.objects) {
				expect(cell.output_data).not.toBeNull();
				expect(cell.output_data!.length).toBeGreaterThan(2);
			}
		});

		it('should return null output_data when with_data=false', async () => {
			const searchKey: LifecycleSearchKey = {
				script: ICKB_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				with_data: false,
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x5');

			expect(result.objects.length).toBeGreaterThan(0);

			for (const cell of result.objects) {
				expect(cell.output_data).toBeNull();
			}
		});
	});

	describe('Pagination', () => {
		it('should support pagination with cursor', async () => {
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			// Get first page
			const page1 = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x5');
			expect(page1.objects.length).toBe(5);
			expect(page1.last_cursor).toBeDefined();
			expect(page1.last_cursor.length).toBeGreaterThan(2);

			// Get second page using cursor
			const page2 = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x5', page1.last_cursor);
			expect(page2.objects.length).toBe(5);

			// Pages should not overlap
			const page1Ids = new Set(
				page1.objects.map((c) => c.out_point.tx_hash + c.out_point.index)
			);
			for (const cell of page2.objects) {
				const id = cell.out_point.tx_hash + cell.out_point.index;
				expect(page1Ids.has(id)).toBe(false);
			}
		});

		it('should respect limit parameter', async () => {
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result3 = await rpc.getCellsByLifecycle(searchKey, 'asc', '0x3');
			expect(result3.objects.length).toBeLessThanOrEqual(3);

			const result10 = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');
			expect(result10.objects.length).toBeLessThanOrEqual(10);
		});
	});

	describe('Ordering', () => {
		it('should order by created_block_number ascending', async () => {
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			expect(result.objects.length).toBeGreaterThan(1);

			for (let i = 1; i < result.objects.length; i++) {
				const prev = fromHex(result.objects[i - 1].created_block_number);
				const curr = fromHex(result.objects[i].created_block_number);
				expect(curr).toBeGreaterThanOrEqual(prev);
			}
		});

		it('should order by created_block_number descending', async () => {
			const searchKey: LifecycleSearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'desc', '0xa');

			expect(result.objects.length).toBeGreaterThan(1);

			for (let i = 1; i < result.objects.length; i++) {
				const prev = fromHex(result.objects[i - 1].created_block_number);
				const curr = fromHex(result.objects[i].created_block_number);
				expect(curr).toBeLessThanOrEqual(prev);
			}
		});
	});

	describe('Edge cases', () => {
		it('should return empty result for nonexistent script', async () => {
			const searchKey: LifecycleSearchKey = {
				script: {
					code_hash: '0x' + '0'.repeat(64),
					hash_type: 'data',
					args: '0x' + 'ff'.repeat(32),
				},
				script_type: 'lock',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			expect(result.objects).toEqual([]);
			expect(result.last_cursor).toBeDefined();
		});

		it('should handle empty args with exact search mode', async () => {
			// NervosDAO type script has empty args
			const searchKey: LifecycleSearchKey = {
				script: NERVOS_DAO_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			expect(result.objects.length).toBeGreaterThan(0);
		});
	});

	describe('Combined filters', () => {
		it('should combine consumed_block_range with created_block_range', async () => {
			const searchKey: LifecycleSearchKey = {
				script: NERVOS_DAO_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					created_block_range: ['0x0', '0x10000'],
					consumed_block_range: [], // Live only
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			for (const cell of result.objects) {
				// Should be live
				expect(cell.consumed_block_number).toBeNull();
				// Should be created in range
				const createdAt = fromHex(cell.created_block_number);
				expect(createdAt).toBeLessThan(0x10000);
			}
		});

		it('should combine secondary script with consumed_block_range', async () => {
			// Search by NervosDAO type script, filter by SECP256K1 lock and live only.
			// SAFE: Same pattern as above - primary search on NervosDAO (small set),
			// secondary filter on SECP256K1 lock.
			const searchKey: LifecycleSearchKey = {
				script: NERVOS_DAO_TYPE_SCRIPT,
				script_type: 'type',
				script_search_mode: 'exact',
				filter: {
					script: {
						code_hash: SECP256K1_CODE_HASH,
						hash_type: 'type',
						args: '0x',
					},
					consumed_block_range: [], // Live only
				},
			};

			const result = await rpc.getCellsByLifecycle(searchKey, 'asc', '0xa');

			for (const cell of result.objects) {
				// Should be live.
				expect(cell.consumed_block_number).toBeNull();
				// Should have NervosDAO type script.
				expect(cell.output.type?.code_hash).toBe(NERVOS_DAO_TYPE_SCRIPT.code_hash);
				// Should have SECP256K1 lock script.
				expect(cell.output.lock.code_hash).toBe(SECP256K1_CODE_HASH);
			}
		});
	});
});
