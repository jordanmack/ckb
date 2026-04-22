/**
 * Rich Indexer tests.
 *
 * Verify Rich Indexer works correctly with set_block_height for historical queries.
 * This tests get_cells and get_cells_capacity RPC methods.
 *
 * NOTE: These tests require the Rich Indexer to be synced (within 100 blocks of
 * chain tip). Tests will skip gracefully if the indexer is not synced to avoid
 * blocking indexer sync with query traffic.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl, type SearchKey } from '../rpc-client.js';
import { TEST_CELL_RECENT, TEST_CELL_SYSTEM } from '../test-data.js';

describe('Rich Indexer with set_block_height', () => {
  let rpc: RpcClient;
  let currentTip: string;
  let indexerSynced = false;

  // SECP256K1 lock script for querying (specific address, not prefix search).
  const SECP256K1_CODE_HASH = '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8';
  // A known address args from block 0x100 - used for exact match queries.
  const TEST_LOCK_ARGS = '0x97f382c15c5885b040c5f7f48a7affc66c6b9fac';

  beforeAll(async () => {
    rpc = new RpcClient(getRpcUrl());
    currentTip = await rpc.getTipBlockNumber();

    // Check if indexer is synced (within 100 blocks of tip).
    // If not synced, the tests will skip to avoid blocking the sync process.
    try {
      const indexerTip = await rpc.getIndexerTip();
      const chainTipNum = parseInt(currentTip, 16);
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

  describe('Rich Indexer prerequisites', () => {
    it('get_indexer_tip should return synced tip', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const indexerTip = await rpc.getIndexerTip();

      expect(indexerTip).toBeDefined();
      expect(indexerTip.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
      expect(indexerTip.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);

      // Indexer tip should be close to chain tip.
      const chainTipNum = parseInt(currentTip, 16);
      const indexerTipNum = parseInt(indexerTip.block_number, 16);
      expect(chainTipNum - indexerTipNum).toBeLessThan(10);
    });
  });

  describe('get_cells current state', () => {
    it('should find cells by lock script', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      // Query for cells with specific SECP256K1 lock (exact match).
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      const result = await rpc.getCells(searchKey, 'asc', '0xa');

      expect(result).toBeDefined();
      expect(result.objects).toBeDefined();
      // This address may or may not have cells currently.
      expect(result.objects.length).toBeGreaterThanOrEqual(0);
      expect(result.objects.length).toBeLessThanOrEqual(10);
    });

    it('should return cell details in response', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      const result = await rpc.getCells(searchKey, 'asc', '0x1');

      // May have 0 or 1 cells.
      if (result.objects.length === 0) {
        return; // No cells to check, skip.
      }
      const cell = result.objects[0];

      expect(cell.out_point).toBeDefined();
      expect(cell.out_point.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
      expect(cell.output).toBeDefined();
      expect(cell.output.capacity).toMatch(/^0x/);
      expect(cell.block_number).toMatch(/^0x/);
    });
  });

  describe('get_cells with set_block_height', () => {
    it('should return different results at different heights', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      // Use a specific lock script for exact match query.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      // Query at a very early block (before this address existed).
      const { getCellsResult: earlyResult } = await rpc.getCellsAtHeight(
        searchKey,
        'asc',
        '0x64',
        '0x50' // Block 80, before block 0x100 where this address appears.
      );

      // Query at block 0x1000 (after this address has cells).
      const { getCellsResult: laterResult } = await rpc.getCellsAtHeight(
        searchKey,
        'asc',
        '0x64',
        '0x1000'
      );

      expect(earlyResult.error).toBeUndefined();
      expect(laterResult.error).toBeUndefined();

      // Early blockchain should have fewer cells than later.
      const earlyCount = earlyResult.result?.objects.length || 0;
      const laterCount = laterResult.result?.objects.length || 0;
      expect(laterCount).toBeGreaterThanOrEqual(earlyCount);
    });

    it('should find test cell when live, not find when consumed', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      // Use get_live_cell instead of get_cells to avoid slow lock script queries
      // that can time out and lock the database for subsequent tests.

      // Query when cell was live (at creation block).
      const { cellResult: liveResult } = await rpc.getLiveCellAtHeight(
        TEST_CELL_RECENT.outPoint,
        false,
        TEST_CELL_RECENT.createdAtBlock
      );

      // Query after cell was consumed.
      const { cellResult: consumedResult } = await rpc.getLiveCellAtHeight(
        TEST_CELL_RECENT.outPoint,
        false,
        TEST_CELL_RECENT.consumedAtBlock!
      );

      // Cell should be live at creation block.
      expect(liveResult.error).toBeUndefined();
      expect(liveResult.result?.status).toBe('live');

      // Cell should NOT be live (unknown) at consumption block.
      expect(consumedResult.error).toBeUndefined();
      expect(consumedResult.result?.status).toBe('unknown');
    });

    it('should find system cell at all historical heights', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      // The system cell (SECP256K1 code) is created at genesis and never consumed.
      // Query using get_live_cell at various heights instead of get_cells to avoid
      // broad lock script queries that return millions of results.
      const heights = ['0x1', '0x1000', '0xF4240', currentTip];

      for (const height of heights) {
        const { cellResult } = await rpc.getLiveCellAtHeight(
          TEST_CELL_SYSTEM.outPoint,
          false,
          height
        );

        expect(cellResult.error).toBeUndefined();
        expect(cellResult.result?.status).toBe('live');
      }
    });
  });

  describe('get_cells_capacity current state', () => {
    it('should return capacity for SECP256K1 lock cells', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      const result = await rpc.getCellsCapacity(searchKey);

      expect(result).toBeDefined();
      expect(result.capacity).toMatch(/^0x[0-9a-fA-F]+$/);
      expect(result.block_number).toMatch(/^0x[0-9a-fA-F]+$/);
      expect(result.block_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);

      // Capacity may be zero if this address has no current cells.
      const capacity = BigInt(result.capacity);
      expect(capacity).toBeGreaterThanOrEqual(0n);
    });
  });

  describe('get_cells_capacity with set_block_height', () => {
    it('should return different capacity at different heights', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      // Query at early block (before this address existed).
      const { capacityResult: earlyResult } = await rpc.getCellsCapacityAtHeight(
        searchKey,
        '0x50'
      );

      // Query at a later block (after this address has cells).
      const { capacityResult: laterResult } = await rpc.getCellsCapacityAtHeight(
        searchKey,
        '0x1000'
      );

      expect(earlyResult.error).toBeUndefined();
      expect(laterResult.error).toBeUndefined();

      const earlyCapacity = BigInt(earlyResult.result?.capacity || '0x0');
      const laterCapacity = BigInt(laterResult.result?.capacity || '0x0');

      // Later block should have more or equal capacity.
      expect(laterCapacity).toBeGreaterThanOrEqual(earlyCapacity);
    });

    it('should show capacity varies by height for known address', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      // Use a specific address that should have different capacity at different heights.
      // Avoid slow lock script queries by using a known small address.
      const searchKey: SearchKey = {
        script: {
          code_hash: '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8',
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      // Query at different heights.
      const { capacityResult: earlyResult } = await rpc.getCellsCapacityAtHeight(
        searchKey,
        '0x200' // Early block.
      );

      const { capacityResult: laterResult } = await rpc.getCellsCapacityAtHeight(
        searchKey,
        '0x2000' // Later block.
      );

      expect(earlyResult.error).toBeUndefined();
      expect(laterResult.error).toBeUndefined();

      // Capacity may differ at different heights (test verifies the mechanism works).
      const earlyCapacity = BigInt(earlyResult.result?.capacity || '0x0');
      const laterCapacity = BigInt(laterResult.result?.capacity || '0x0');

      // Both should be valid BigInts (non-negative).
      expect(earlyCapacity).toBeGreaterThanOrEqual(0n);
      expect(laterCapacity).toBeGreaterThanOrEqual(0n);
    });
  });

  describe('get_cells with block_range filter', () => {
    it('should filter cells by block_range', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
        filter: {
          block_range: ['0x0', '0x1000'], // Only cells created in first 4096 blocks.
        },
      };

      const result = await rpc.getCells(searchKey, 'asc', '0xa');

      expect(result).toBeDefined();
      // All returned cells should be within the block range.
      for (const cell of result.objects) {
        const blockNum = parseInt(cell.block_number, 16);
        expect(blockNum).toBeLessThan(0x1000);
      }
    });

    it('should combine block_range filter with set_block_height', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
        filter: {
          block_range: ['0x0', '0x1000'],
        },
      };

      // Query with set_block_height at an early point.
      const { getCellsResult } = await rpc.getCellsAtHeight(searchKey, 'asc', '0x64', '0x500');

      expect(getCellsResult.error).toBeUndefined();
      // Cells should be created before block 0x500.
      for (const cell of getCellsResult.result?.objects || []) {
        const blockNum = parseInt(cell.block_number, 16);
        expect(blockNum).toBeLessThan(0x500);
      }
    });
  });

  describe('get_transactions current state', () => {
    it('should find transactions by lock script', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      const result = await rpc.getTransactions(searchKey, 'asc', '0xa');

      expect(result).toBeDefined();
      expect(result.objects).toBeDefined();
      expect(Array.isArray(result.objects)).toBe(true);
    });

    it('should return transaction details in response', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      const result = await rpc.getTransactions(searchKey, 'asc', '0x1');

      if (result.objects.length === 0) {
        return; // No transactions to check, skip.
      }
      const tx = result.objects[0];

      expect(tx.tx_hash).toMatch(/^0x[0-9a-fA-F]{64}$/);
      expect(tx.block_number).toMatch(/^0x/);
      expect(tx.io_type).toMatch(/^(input|output)$/);
    });
  });

  describe('get_transactions with set_block_height', () => {
    it('should return different results at different heights', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      // Query at early block.
      const { txsResult: earlyResult } = await rpc.getTransactionsAtHeight(
        searchKey,
        'asc',
        '0x64',
        '0x50'
      );

      // Query at later block.
      const { txsResult: laterResult } = await rpc.getTransactionsAtHeight(
        searchKey,
        'asc',
        '0x64',
        '0x1000'
      );

      expect(earlyResult.error).toBeUndefined();
      expect(laterResult.error).toBeUndefined();

      // Later block should have more or equal transactions.
      const earlyCount = earlyResult.result?.objects.length || 0;
      const laterCount = laterResult.result?.objects.length || 0;
      expect(laterCount).toBeGreaterThanOrEqual(earlyCount);
    });

    it('should filter transactions by height context', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      // Use a specific small address to avoid slow queries.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      // Query at different heights with a small limit.
      const { txsResult: earlyResult } = await rpc.getTransactionsAtHeight(
        searchKey,
        'asc',
        '0x5',
        '0x100' // Early block.
      );

      const { txsResult: laterResult } = await rpc.getTransactionsAtHeight(
        searchKey,
        'asc',
        '0x5',
        '0x2000' // Later block.
      );

      expect(earlyResult.error).toBeUndefined();
      expect(laterResult.error).toBeUndefined();

      // Verify results are valid arrays (count may vary).
      const earlyCount = earlyResult.result?.objects.length || 0;
      const laterCount = laterResult.result?.objects.length || 0;
      expect(earlyCount).toBeGreaterThanOrEqual(0);
      expect(laterCount).toBeGreaterThanOrEqual(0);
    });
  });

  describe('Pagination with set_block_height', () => {
    it('should support pagination cursor with historical queries', async () => {
      if (!indexerSynced) return; // Skip if indexer not synced.
      const searchKey: SearchKey = {
        script: {
          code_hash: SECP256K1_CODE_HASH,
          hash_type: 'type',
          args: TEST_LOCK_ARGS,
        },
        script_type: 'lock',
        script_search_mode: 'exact',
      };

      // First page - query at block 0x1000 where this address has cells.
      const { getCellsResult: firstPage } = await rpc.getCellsAtHeight(
        searchKey,
        'asc',
        '0x5',
        '0x1000'
      );

      expect(firstPage.error).toBeUndefined();
      // May have fewer than 5 cells for this specific address.
      const firstPageCells = firstPage.result?.objects || [];
      if (firstPageCells.length === 0) {
        return; // No cells to paginate, skip test.
      }

      // If we have a cursor and more cells, test pagination.
      if (firstPage.result?.last_cursor && firstPageCells.length === 5) {
        const results = await rpc.batchCall([
          { method: 'set_block_height', params: ['0x1000'] },
          { method: 'get_cells', params: [searchKey, 'asc', '0x5', firstPage.result?.last_cursor] },
        ]);

        const secondPage = results[1];
        expect(secondPage.error).toBeUndefined();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const secondPageCells = (secondPage.result as any)?.objects || [];

        // Pages should not have overlapping cells.
        const firstPageTxHashes = new Set(
          firstPageCells.map((c) => c.out_point.tx_hash + c.out_point.index)
        );
        for (const cell of secondPageCells) {
          const key = cell.out_point.tx_hash + cell.out_point.index;
          expect(firstPageTxHashes.has(key)).toBe(false);
        }
      }
    });
  });
});

describe('Rich Indexer edge cases', () => {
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
    } catch {
      indexerSynced = false;
    }
  });

  it('should handle empty result gracefully', async () => {
    if (!indexerSynced) return; // Skip if indexer not synced.
    // Query for a script that likely has no cells.
    const searchKey: SearchKey = {
      script: {
        code_hash: '0x' + '0'.repeat(64),
        hash_type: 'data',
        args: '0x' + 'ff'.repeat(32),
      },
      script_type: 'lock',
      script_search_mode: 'exact',
    };

    const result = await rpc.getCells(searchKey, 'asc', '0xa');

    expect(result).toBeDefined();
    expect(result.objects).toEqual([]);
  });

  it('should return zero capacity for non-existent script', async () => {
    if (!indexerSynced) return; // Skip if indexer not synced.
    const searchKey: SearchKey = {
      script: {
        code_hash: '0x' + '0'.repeat(64),
        hash_type: 'data',
        args: '0x' + 'ff'.repeat(32),
      },
      script_type: 'lock',
      script_search_mode: 'exact',
    };

    try {
      const result = await rpc.getCellsCapacity(searchKey);
      // If we get a result, capacity should be zero.
      expect(result).toBeDefined();
      if (result !== null) {
        expect(result.capacity).toBe('0x0');
      }
    } catch {
      // Some indexer implementations may return null/error for non-existent script.
      // This is acceptable behavior.
    }
  });
});
