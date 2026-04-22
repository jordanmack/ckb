/**
 * Lite RPC method tests.
 *
 * Verify get_cells_lite, get_transactions_lite, and get_cells_capacity_lite
 * return correct results for addresses of various sizes, including high-cell-count
 * miner addresses that timeout with the original methods.
 *
 * These endpoints are PostgreSQL only and always use exact script matching.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl, type SearchKeyLite } from '../rpc-client.js';

// SECP256K1 lock script code hash.
const SECP256K1_CODE_HASH = '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8';

// Miner address with ~8.4M cells — times out with original get_cells/get_transactions.
const MINER_ARGS = '0xfed559f2f93e5e7958d8a62b0b148cb18bc484bf';

// Address with ~1.8M total cells, ~182K live cells.
const HIGH_ACTIVITY_ARGS = '0x8805eaf629140c223ece7e2ad8e2a01acb8695f9';

// Small test address.
const SMALL_ADDR_ARGS = '0x97f382c15c5885b040c5f7f48a7affc66c6b9fac';

function lockSearchKey(args: string): SearchKeyLite {
	return {
		script: {
			code_hash: SECP256K1_CODE_HASH,
			hash_type: 'type',
			args,
		},
		script_type: 'lock',
	};
}

describe('Lite RPC methods', () => {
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
			if (!indexerSynced) {
				console.log(
					`Indexer not synced (${indexerTipNum} vs ${chainTipNum}), lite tests will skip`
				);
			}
		} catch {
			console.log('Failed to get indexer tip, lite tests will skip');
			indexerSynced = false;
		}
	});

	// =========================================================================
	// get_cells_lite
	// =========================================================================

	describe('get_cells_lite', () => {
		it('should return live cells for miner address', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x64');

			expect(result.objects).toBeDefined();
			expect(Array.isArray(result.objects)).toBe(true);
			// Miner has ~28 live cells.
			expect(result.objects.length).toBeGreaterThan(0);
			expect(result.objects.length).toBeLessThanOrEqual(100);
		});

		it('should return valid cell structure', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x1');

			if (result.objects.length === 0) return;
			const cell = result.objects[0];

			expect(cell.out_point).toBeDefined();
			expect(cell.out_point.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(cell.out_point.index).toMatch(/^0x/);
			expect(cell.capacity).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(BigInt(cell.capacity)).toBeGreaterThan(0n);
		});

		it('should support pagination', async () => {
			if (!indexerSynced) return;
			// First page.
			const page1 = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0xa');

			if (page1.objects.length < 10) return; // Not enough for pagination test.

			// Second page using cursor.
			const page2 = await rpc.getCellsLite(
				lockSearchKey(MINER_ARGS),
				'0xa',
				page1.last_cursor
			);

			// Pages should not overlap.
			const page1OutPoints = new Set(
				page1.objects.map((c) => c.out_point.tx_hash + c.out_point.index)
			);
			for (const cell of page2.objects) {
				expect(page1OutPoints.has(cell.out_point.tx_hash + cell.out_point.index)).toBe(false);
			}
		});

		it('should return empty for non-existent script', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsLite({
				script: {
					code_hash: '0x' + '00'.repeat(32),
					hash_type: 'type',
					args: '0xdeadbeef',
				},
				script_type: 'lock',
			});

			expect(result.objects).toEqual([]);
		});

		it('should reject limit=0', async () => {
			if (!indexerSynced) return;
			await expect(
				rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x0')
			).rejects.toThrow();
		});

		it('should return empty page after exhausting all cells', async () => {
			if (!indexerSynced) return;
			// Miner has ~28 live cells. Fetch all in one page.
			const allCells = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x64');
			expect(allCells.objects.length).toBeGreaterThan(0);

			// Next page with cursor from last result should be empty.
			const nextPage = await rpc.getCellsLite(
				lockSearchKey(MINER_ARGS),
				'0x64',
				allCells.last_cursor
			);
			// May return more cells if new blocks arrived, but for stable addresses
			// this should be empty or very few.
			// The key assertion: no overlap with previous page.
			const prevOutPoints = new Set(
				allCells.objects.map((c) => c.out_point.tx_hash + c.out_point.index)
			);
			for (const cell of nextPage.objects) {
				expect(prevOutPoints.has(cell.out_point.tx_hash + cell.out_point.index)).toBe(false);
			}
		});

		it('should work with limit=1 (single result pages)', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x1');

			expect(result.objects.length).toBeLessThanOrEqual(1);
			if (result.objects.length === 1) {
				// Cursor should be 8 bytes LE = 16 hex chars + 0x prefix.
				expect(result.last_cursor).toMatch(/^0x[0-9a-fA-F]{16}$/);
			}
		});

		it('should work with type script_type', async () => {
			if (!indexerSynced) return;
			// DAO type script — a well-known type script on mainnet.
			const daoTypeHash = '0x82d76d1b75fe2fd9a27dfbaa65a039221a380d76c926f378d3f81cf3e7e13f2e';
			const result = await rpc.getCellsLite(
				{
					script: {
						code_hash: daoTypeHash,
						hash_type: 'type',
						args: '0x',
					},
					script_type: 'type',
				},
				'0xa'
			);

			expect(result.objects).toBeDefined();
			expect(Array.isArray(result.objects)).toBe(true);
			// DAO cells exist on mainnet.
			for (const cell of result.objects) {
				expect(cell.out_point.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
				expect(BigInt(cell.capacity)).toBeGreaterThan(0n);
			}
		});

		it('should not return duplicate out_points in a single page', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x64');

			const outPoints = result.objects.map(
				(c) => c.out_point.tx_hash + c.out_point.index
			);
			expect(outPoints.length).toBe(new Set(outPoints).size);
		});

		it('full pagination walk should cover all cells', async () => {
			if (!indexerSynced) return;
			const capacity = await rpc.getCellsCapacityLite(lockSearchKey(MINER_ARGS));
			const expectedCount = parseInt(capacity.cells_count, 16);

			// Walk all pages with small page size.
			const allOutPoints = new Set<string>();
			let cursor: string | null = null;
			let pages = 0;
			while (pages < 20) {
				const page = await rpc.getCellsLite(
					lockSearchKey(MINER_ARGS),
					'0xa',
					cursor
				);
				for (const cell of page.objects) {
					const key = cell.out_point.tx_hash + cell.out_point.index;
					expect(allOutPoints.has(key)).toBe(false);
					allOutPoints.add(key);
				}
				if (page.objects.length === 0) break;
				cursor = page.last_cursor;
				pages++;
			}

			expect(allOutPoints.size).toBe(expectedCount);
		});

		it('should error on invalid cursor (wrong byte length)', async () => {
			if (!indexerSynced) return;
			await expect(
				rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0xa', '0xdead')
			).rejects.toThrow();
		});
	});

	// =========================================================================
	// get_transactions_lite
	// =========================================================================

	describe('get_transactions_lite', () => {
		it('should return transactions for miner address (ASC)', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0x64');

			expect(result.objects).toBeDefined();
			expect(result.objects.length).toBeGreaterThan(0);
		});

		it('should return valid transaction structure', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0x1');

			if (result.objects.length === 0) return;
			const tx = result.objects[0];

			expect(tx.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(tx.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
		});

		it('should support DESC ordering', async () => {
			if (!indexerSynced) return;
			const asc = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0xa');
			const desc = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'desc', '0xa');

			expect(asc.objects.length).toBeGreaterThan(0);
			expect(desc.objects.length).toBeGreaterThan(0);

			// ASC first block should be earlier than DESC first block.
			const ascFirstBlock = parseInt(asc.objects[0].block_number, 16);
			const descFirstBlock = parseInt(desc.objects[0].block_number, 16);
			expect(ascFirstBlock).toBeLessThan(descFirstBlock);
		});

		it('should support pagination (ASC)', async () => {
			if (!indexerSynced) return;
			const page1 = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0x14');

			if (page1.objects.length < 5) return;

			const page2 = await rpc.getTransactionsLite(
				lockSearchKey(MINER_ARGS),
				'asc',
				'0x14',
				page1.last_cursor
			);

			expect(page2.objects.length).toBeGreaterThan(0);

			// Page 2 should start after page 1.
			const page1LastBlock = parseInt(page1.objects[page1.objects.length - 1].block_number, 16);
			const page2FirstBlock = parseInt(page2.objects[0].block_number, 16);
			expect(page2FirstBlock).toBeGreaterThanOrEqual(page1LastBlock);

			// No tx_hash overlap.
			const page1Hashes = new Set(page1.objects.map((t) => t.tx_hash));
			for (const tx of page2.objects) {
				expect(page1Hashes.has(tx.tx_hash)).toBe(false);
			}
		});

		it('should return empty for non-existent script', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getTransactionsLite({
				script: {
					code_hash: '0x' + '00'.repeat(32),
					hash_type: 'type',
					args: '0xdeadbeef',
				},
				script_type: 'lock',
			});

			expect(result.objects).toEqual([]);
		});

		it('should reject limit=0', async () => {
			if (!indexerSynced) return;
			await expect(
				rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0x0')
			).rejects.toThrow();
		});

		it('should support pagination (DESC)', async () => {
			if (!indexerSynced) return;
			const page1 = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'desc', '0x14');

			if (page1.objects.length < 5) return;

			const page2 = await rpc.getTransactionsLite(
				lockSearchKey(MINER_ARGS),
				'desc',
				'0x14',
				page1.last_cursor
			);

			expect(page2.objects.length).toBeGreaterThan(0);

			// No tx_hash overlap between pages.
			const page1Hashes = new Set(page1.objects.map((t) => t.tx_hash));
			for (const tx of page2.objects) {
				expect(page1Hashes.has(tx.tx_hash)).toBe(false);
			}
		});

		it('should not return duplicate tx_hashes in a single page', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0x64');

			const hashes = result.objects.map((t) => t.tx_hash);
			const uniqueHashes = new Set(hashes);
			expect(hashes.length).toBe(uniqueHashes.size);
		});

		it('should return valid cursor format', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0x1');

			if (result.objects.length > 0) {
				// Cursor is i64 LE bytes = 8 bytes = 16 hex chars.
				expect(result.last_cursor).toMatch(/^0x[0-9a-fA-F]{16}$/);
			}
		});

		it('should work with type script_type', async () => {
			if (!indexerSynced) return;
			const daoTypeHash = '0x82d76d1b75fe2fd9a27dfbaa65a039221a380d76c926f378d3f81cf3e7e13f2e';
			const result = await rpc.getTransactionsLite(
				{
					script: {
						code_hash: daoTypeHash,
						hash_type: 'type',
						args: '0x',
					},
					script_type: 'type',
				},
				'asc',
				'0xa'
			);

			expect(result.objects).toBeDefined();
			expect(result.objects.length).toBeGreaterThan(0);
			for (const tx of result.objects) {
				expect(tx.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			}
		});

		it('should work with limit=1', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0x1');

			expect(result.objects.length).toBeLessThanOrEqual(1);
			if (result.objects.length === 1) {
				expect(result.last_cursor).toMatch(/^0x[0-9a-fA-F]{16}$/);
			}
		});

		it('should error on invalid cursor', async () => {
			if (!indexerSynced) return;
			await expect(
				rpc.getTransactionsLite(lockSearchKey(MINER_ARGS), 'asc', '0xa', '0xdead')
			).rejects.toThrow();
		});
	});

	// =========================================================================
	// get_cells_capacity_lite
	// =========================================================================

	describe('get_cells_capacity_lite', () => {
		it('should return capacity for miner address', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsCapacityLite(lockSearchKey(MINER_ARGS));

			expect(result.capacity).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.cells_count).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(result.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(result.block_number).toMatch(/^0x[0-9a-fA-F]+$/);

			// Miner has ~28 live cells.
			const cellsCount = parseInt(result.cells_count, 16);
			expect(cellsCount).toBeGreaterThan(0);
		});

		it('should return zero for non-existent script', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsCapacityLite({
				script: {
					code_hash: '0x' + '00'.repeat(32),
					hash_type: 'type',
					args: '0xdeadbeef',
				},
				script_type: 'lock',
			});

			expect(result.capacity).toBe('0x0');
			expect(result.cells_count).toBe('0x0');
			// Should still have valid tip block info.
			expect(result.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(result.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
		});

		it('should return high cell count for active address', async () => {
			if (!indexerSynced) return;
			const result = await rpc.getCellsCapacityLite(lockSearchKey(HIGH_ACTIVITY_ARGS));

			const cellsCount = parseInt(result.cells_count, 16);
			// This address has ~182K live cells.
			expect(cellsCount).toBeGreaterThan(1000);
			expect(BigInt(result.capacity)).toBeGreaterThan(0n);
		});

		it('tip block should be close to indexer tip', async () => {
			if (!indexerSynced) return;
			const capacity = await rpc.getCellsCapacityLite(lockSearchKey(MINER_ARGS));
			const indexerTip = await rpc.getIndexerTip();

			// Block numbers should be close (within a few blocks due to concurrent queries).
			const capBlockNum = parseInt(capacity.block_number, 16);
			const tipBlockNum = parseInt(indexerTip.block_number, 16);
			expect(Math.abs(capBlockNum - tipBlockNum)).toBeLessThan(10);
		});
	});

	// =========================================================================
	// Cross-validation between lite endpoints
	// =========================================================================

	describe('cross-validation', () => {
		it('get_cells_lite count should match get_cells_capacity_lite cells_count (miner)', async () => {
			if (!indexerSynced) return;
			// Get all live cells (miner has ~28).
			const cells = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x64');
			const capacity = await rpc.getCellsCapacityLite(lockSearchKey(MINER_ARGS));

			const cellsCount = parseInt(capacity.cells_count, 16);
			expect(cells.objects.length).toBe(cellsCount);
		});

		it('sum of cell capacities should match total capacity (miner)', async () => {
			if (!indexerSynced) return;
			const cells = await rpc.getCellsLite(lockSearchKey(MINER_ARGS), '0x64');
			const capacity = await rpc.getCellsCapacityLite(lockSearchKey(MINER_ARGS));

			const sumFromCells = cells.objects.reduce(
				(sum, c) => sum + BigInt(c.capacity),
				0n
			);
			const totalCapacity = BigInt(capacity.capacity);

			expect(sumFromCells).toBe(totalCapacity);
		});

		it('get_transactions_lite should include cell creation txs (small addr)', async () => {
			if (!indexerSynced) return;
			const cells = await rpc.getCellsLite(lockSearchKey(SMALL_ADDR_ARGS), '0x14');
			const txs = await rpc.getTransactionsLite(lockSearchKey(SMALL_ADDR_ARGS), 'asc', '0x64');

			if (cells.objects.length === 0) return;

			// Every cell's creation tx should appear in the transaction list.
			const txHashes = new Set(txs.objects.map((t) => t.tx_hash));
			for (const cell of cells.objects) {
				expect(txHashes.has(cell.out_point.tx_hash)).toBe(true);
			}
		});
	});
});
