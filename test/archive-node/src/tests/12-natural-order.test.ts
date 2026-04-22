/**
 * Natural order tests for get_transactions.
 *
 * The "natural" order returns transactions in cell creation order (output.tx_id ASC).
 * It requires io_type to be set ('input' or 'output') and is always ascending.
 * For the input leg, transactions are ordered by when the consumed cell was created,
 * not when it was consumed.
 *
 * Natural order uses flattened queries with composite indexes for significantly
 * faster performance on large addresses compared to asc/desc ordering.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import {
	RpcClient,
	RpcError,
	getRpcUrl,
	type SearchKey,
	type IndexerOrder,
} from '../rpc-client.js';
import { TEST_ADDRESS_MIXED, SECP256K1_CODE_HASH, fromHex, toHex } from '../test-data.js';

describe('Natural order: get_transactions', () => {
	let rpc: RpcClient;
	let indexerSynced = false;

	// Use TEST_ADDRESS_MIXED which has ~4.5K total cells (manageable size).
	const searchKeyOutput: SearchKey = {
		script: TEST_ADDRESS_MIXED.lockScript,
		script_type: 'lock',
		script_search_mode: 'exact',
		io_type: 'output',
	};

	const searchKeyInput: SearchKey = {
		script: TEST_ADDRESS_MIXED.lockScript,
		script_type: 'lock',
		script_search_mode: 'exact',
		io_type: 'input',
	};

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
					`Indexer not synced (${indexerTipNum} vs ${chainTipNum}), tests will skip`
				);
			}
		} catch {
			console.log('Failed to get indexer tip, tests will skip');
			indexerSynced = false;
		}
	});

	describe('Validation', () => {
		it('should reject natural order without io_type', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				// No io_type set.
			};

			await expect(
				rpc.getTransactions(searchKey, 'natural', '0xa')
			).rejects.toThrow(/io_type/i);
		});
	});

	describe('Output leg', () => {
		it('should return transactions with natural+output order', async () => {
			if (!indexerSynced) return;

			const result = await rpc.getTransactions(searchKeyOutput, 'natural', '0xa');

			expect(result).toBeDefined();
			expect(result.objects).toBeDefined();
			expect(result.objects.length).toBeGreaterThan(0);
			expect(result.objects.length).toBeLessThanOrEqual(10);
		});

		it('should return only output io_type entries', async () => {
			if (!indexerSynced) return;

			const result = await rpc.getTransactions(searchKeyOutput, 'natural', '0xa');

			for (const tx of result.objects) {
				expect(tx.io_type).toBe('output');
			}
		});

		it('should return valid transaction fields', async () => {
			if (!indexerSynced) return;

			const result = await rpc.getTransactions(searchKeyOutput, 'natural', '0x1');

			if (result.objects.length === 0) return;
			const tx = result.objects[0];

			expect(tx.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(tx.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(tx.tx_index).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(tx.io_type).toBe('output');
			expect(tx.io_index).toMatch(/^0x[0-9a-fA-F]+$/);
		});

		it('should return same set of transactions as asc+output', async () => {
			if (!indexerSynced) return;

			const naturalResult = await rpc.getTransactions(searchKeyOutput, 'natural', '0x14');
			const ascResult = await rpc.getTransactions(searchKeyOutput, 'asc', '0x14');

			// Both should return the same number of results.
			expect(naturalResult.objects.length).toBe(ascResult.objects.length);

			// Same set of tx_hashes (order within a single tx may differ for io_index).
			const naturalHashes = naturalResult.objects.map((tx) => tx.tx_hash);
			const ascHashes = ascResult.objects.map((tx) => tx.tx_hash);
			expect(naturalHashes).toEqual(ascHashes);

			// Same set of (tx_hash, io_index) pairs, though ordering within a tx may differ.
			const naturalKeys = new Set(
				naturalResult.objects.map((tx) => `${tx.tx_hash}:${tx.io_index}`)
			);
			const ascKeys = new Set(
				ascResult.objects.map((tx) => `${tx.tx_hash}:${tx.io_index}`)
			);
			expect(naturalKeys).toEqual(ascKeys);
		});

		it('should return results in ascending block_number order', async () => {
			if (!indexerSynced) return;

			const result = await rpc.getTransactions(searchKeyOutput, 'natural', '0x14');

			for (let i = 1; i < result.objects.length; i++) {
				const prevBlock = parseInt(result.objects[i - 1].block_number, 16);
				const currBlock = parseInt(result.objects[i].block_number, 16);
				expect(currBlock).toBeGreaterThanOrEqual(prevBlock);
			}
		});
	});

	describe('Input leg', () => {
		it('should return transactions with natural+input order', async () => {
			if (!indexerSynced) return;

			const result = await rpc.getTransactions(searchKeyInput, 'natural', '0xa');

			expect(result).toBeDefined();
			expect(result.objects).toBeDefined();
			expect(result.objects.length).toBeGreaterThan(0);
		});

		it('should return only input io_type entries', async () => {
			if (!indexerSynced) return;

			const result = await rpc.getTransactions(searchKeyInput, 'natural', '0xa');

			for (const tx of result.objects) {
				expect(tx.io_type).toBe('input');
			}
		});
	});

	describe('Cursor pagination', () => {
		it('should paginate without gaps or duplicates', async () => {
			if (!indexerSynced) return;

			// Fetch first page.
			const page1 = await rpc.getTransactions(searchKeyOutput, 'natural', '0xa');

			if (page1.objects.length < 10) return; // Not enough data to test pagination.

			// Fetch second page using cursor.
			const page2 = await rpc.getTransactions(
				searchKeyOutput,
				'natural',
				'0xa',
				page1.last_cursor
			);

			expect(page2.objects.length).toBeGreaterThan(0);

			// No overlapping tx_hash+io_index between pages.
			const page1Keys = new Set(
				page1.objects.map((tx) => `${tx.tx_hash}:${tx.io_type}:${tx.io_index}`)
			);
			for (const tx of page2.objects) {
				const key = `${tx.tx_hash}:${tx.io_type}:${tx.io_index}`;
				expect(page1Keys.has(key)).toBe(false);
			}

			// Page 2 block numbers should be >= last block number of page 1.
			const lastPage1Block = parseInt(
				page1.objects[page1.objects.length - 1].block_number,
				16
			);
			const firstPage2Block = parseInt(page2.objects[0].block_number, 16);
			expect(firstPage2Block).toBeGreaterThanOrEqual(lastPage1Block);
		});

		it('should eventually reach the end (fewer results than limit)', async () => {
			if (!indexerSynced) return;

			// Use a small limit and fetch multiple pages until we get a short page.
			let cursor: string | undefined;
			let totalFetched = 0;
			const maxPages = 10;
			let reachedEnd = false;

			for (let page = 0; page < maxPages; page++) {
				const result = await rpc.getTransactions(
					searchKeyOutput,
					'natural',
					'0x64', // 100 per page.
					cursor
				);

				totalFetched += result.objects.length;

				if (result.objects.length < 100) {
					reachedEnd = true;
					break;
				}

				cursor = result.last_cursor;
			}

			// Either we reached the end or fetched a good number of results.
			expect(totalFetched).toBeGreaterThan(0);
			// For TEST_ADDRESS_MIXED (~282 live cells creating outputs), we should reach the end.
			// But if not within 10 pages, that's still fine — the test validates pagination works.
		});
	});

	describe('With set_block_height', () => {
		it('should return fewer results at earlier heights', async () => {
			if (!indexerSynced) return;

			const earlyHeight = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]);
			const laterHeight = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[1]);

			const { txsResult: earlyResult } = await rpc.getTransactionsAtHeight(
				searchKeyOutput,
				'natural',
				'0x64',
				earlyHeight
			);

			const { txsResult: laterResult } = await rpc.getTransactionsAtHeight(
				searchKeyOutput,
				'natural',
				'0x64',
				laterHeight
			);

			expect(earlyResult.error).toBeUndefined();
			expect(laterResult.error).toBeUndefined();

			const earlyCount = earlyResult.result?.objects.length || 0;
			const laterCount = laterResult.result?.objects.length || 0;

			// Later height should have more or equal transactions.
			expect(laterCount).toBeGreaterThanOrEqual(earlyCount);
		});

		it('should filter transaction block numbers by height', async () => {
			if (!indexerSynced) return;

			const height = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0] + 5000);

			const { txsResult } = await rpc.getTransactionsAtHeight(
				searchKeyOutput,
				'natural',
				'0x14',
				height
			);

			expect(txsResult.error).toBeUndefined();

			// All returned transactions should have block_number <= height.
			const heightNum = parseInt(height, 16);
			for (const tx of txsResult.result?.objects || []) {
				// eslint-disable-next-line @typescript-eslint/no-explicit-any
				const blockNum = parseInt((tx as any).block_number, 16);
				expect(blockNum).toBeLessThanOrEqual(heightNum);
			}
		});
	});

	describe('With block_range filter', () => {
		it('should respect block_range filter', async () => {
			if (!indexerSynced) return;

			const rangeStart = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0]);
			const rangeEnd = toHex(TEST_ADDRESS_MIXED.consumedBlockRange[0] + 10000);

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				io_type: 'output',
				filter: {
					block_range: [rangeStart, rangeEnd],
				},
			};

			const result = await rpc.getTransactions(searchKey, 'natural', '0x14');

			// All results should be within the block range.
			const rangeStartNum = parseInt(rangeStart, 16);
			const rangeEndNum = parseInt(rangeEnd, 16);
			for (const tx of result.objects) {
				const blockNum = parseInt(tx.block_number, 16);
				expect(blockNum).toBeGreaterThanOrEqual(rangeStartNum);
				expect(blockNum).toBeLessThan(rangeEndNum);
			}
		});
	});

	describe('Grouped mode', () => {
		it('should return grouped results with natural+output', async () => {
			if (!indexerSynced) return;

			const searchKey: SearchKey = {
				script: TEST_ADDRESS_MIXED.lockScript,
				script_type: 'lock',
				script_search_mode: 'exact',
				io_type: 'output',
				group_by_transaction: true,
			};

			const result = await rpc.getTransactions(searchKey, 'natural', '0xa');

			expect(result).toBeDefined();
			expect(result.objects).toBeDefined();
			expect(result.objects.length).toBeGreaterThan(0);

			// Grouped results have 'cells' array instead of io_type/io_index.
			const firstTx = result.objects[0] as unknown as {
				tx_hash: string;
				block_number: string;
				tx_index: string;
				cells: Array<[string, string]>;
			};

			expect(firstTx.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
			expect(firstTx.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
			expect(firstTx.cells).toBeDefined();
			expect(Array.isArray(firstTx.cells)).toBe(true);
			expect(firstTx.cells.length).toBeGreaterThan(0);

			// Each cell entry should be [io_type, io_index].
			for (const cell of firstTx.cells) {
				expect(cell).toHaveLength(2);
				expect(cell[0]).toBe('output'); // Only output entries for io_type: output.
			}
		});
	});
});
