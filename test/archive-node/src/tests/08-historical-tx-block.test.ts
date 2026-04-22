/**
 * Historical transaction and block query tests.
 *
 * Verify get_transaction and get_block work correctly with set_block_height.
 * These are height-aware methods per the design doc.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl } from '../rpc-client.js';
import { TEST_CELL_SYSTEM, TEST_CELL_RECENT, toHex, fromHex } from '../test-data.js';

describe('Historical Transaction Queries', () => {
  let rpc: RpcClient;
  let currentTip: string;

  beforeAll(async () => {
    rpc = new RpcClient(getRpcUrl());
    currentTip = await rpc.getTipBlockNumber();
  });

  describe('get_transaction with set_block_height', () => {
    it('should find genesis transaction at any height', async () => {
      // Genesis transaction is in block 0, should be found at any height.
      const txHash = TEST_CELL_SYSTEM.outPoint.tx_hash;

      // Query at block 1.
      const { txResult: atBlock1 } = await rpc.getTransactionAtHeight(txHash, '0x1');
      expect(atBlock1.error).toBeUndefined();
      expect(atBlock1.result).toBeDefined();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((atBlock1.result as any)?.transaction).toBeDefined();

      // Query at block 1,000,000.
      const { txResult: atBlock1M } = await rpc.getTransactionAtHeight(txHash, '0xF4240');
      expect(atBlock1M.error).toBeUndefined();
      expect(atBlock1M.result).toBeDefined();

      // Query at current tip.
      const { txResult: atTip } = await rpc.getTransactionAtHeight(txHash, currentTip);
      expect(atTip.error).toBeUndefined();
      expect(atTip.result).toBeDefined();
    });

    it('should find transaction at inclusion block', async () => {
      // TEST_CELL_RECENT was created at block 18013850.
      const txHash = TEST_CELL_RECENT.outPoint.tx_hash;
      const inclusionBlock = TEST_CELL_RECENT.createdAtBlock;

      const { setBlockHeightResult, txResult } = await rpc.getTransactionAtHeight(
        txHash,
        inclusionBlock
      );

      expect(setBlockHeightResult.result).toBe(true);
      expect(txResult.error).toBeUndefined();
      expect(txResult.result).toBeDefined();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((txResult.result as any)?.transaction).toBeDefined();
    });

    it('should find transaction after inclusion block', async () => {
      // Transaction persists after inclusion (unlike cells which can be consumed).
      const txHash = TEST_CELL_RECENT.outPoint.tx_hash;
      const afterInclusion = toHex(fromHex(TEST_CELL_RECENT.createdAtBlock) + 100);

      const { txResult } = await rpc.getTransactionAtHeight(txHash, afterInclusion);

      expect(txResult.error).toBeUndefined();
      expect(txResult.result).toBeDefined();
    });

    it('should not find transaction before inclusion block', async () => {
      // Transaction should not exist before it was included.
      const txHash = TEST_CELL_RECENT.outPoint.tx_hash;
      const beforeInclusion = toHex(fromHex(TEST_CELL_RECENT.createdAtBlock) - 1);

      const { txResult } = await rpc.getTransactionAtHeight(txHash, beforeInclusion);

      // Transaction not yet included - should return null or status unknown.
      // CKB may return null or an object with null transaction.
      if (txResult.result === null) {
        expect(txResult.result).toBeNull();
      } else {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const result = txResult.result as any;
        // Transaction should not be found.
        expect(result?.transaction).toBeNull();
      }
    });

    it('should handle non-existent transaction', async () => {
      const fakeTxHash = '0x' + '1'.repeat(64);

      const { txResult } = await rpc.getTransactionAtHeight(fakeTxHash, '0x1000');

      // Non-existent transaction should return null.
      if (txResult.result !== null) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        expect((txResult.result as any)?.transaction).toBeNull();
      }
    });
  });
});

describe('Historical Block Queries', () => {
  let rpc: RpcClient;
  let currentTip: string;

  beforeAll(async () => {
    rpc = new RpcClient(getRpcUrl());
    currentTip = await rpc.getTipBlockNumber();
  });

  describe('get_block_by_number with set_block_height', () => {
    it('should find genesis block at any query height', async () => {
      // Genesis block (0) should always be accessible.
      const { blockResult: atBlock1 } = await rpc.getBlockAtHeight('0x0', '0x1');
      expect(atBlock1.error).toBeUndefined();
      expect(atBlock1.result).toBeDefined();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((atBlock1.result as any)?.header).toBeDefined();

      const { blockResult: atBlock1M } = await rpc.getBlockAtHeight('0x0', '0xF4240');
      expect(atBlock1M.error).toBeUndefined();
      expect(atBlock1M.result).toBeDefined();
    });

    it('should find block at its own height', async () => {
      // Query for block 1000 when at height 1000.
      const { setBlockHeightResult, blockResult } = await rpc.getBlockAtHeight('0x3E8', '0x3E8');

      expect(setBlockHeightResult.result).toBe(true);
      expect(blockResult.error).toBeUndefined();
      expect(blockResult.result).toBeDefined();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((blockResult.result as any)?.header?.number).toBe('0x3e8');
    });

    it('should find block after its creation', async () => {
      // Query for block 1000 when at height 2000.
      const { blockResult } = await rpc.getBlockAtHeight('0x3E8', '0x7D0');

      expect(blockResult.error).toBeUndefined();
      expect(blockResult.result).toBeDefined();
    });

    it('should not find block before its creation (height-aware query)', async () => {
      // get_block_by_number is height-aware: it returns null/undefined for blocks
      // that don't exist at the query height.
      const { blockResult } = await rpc.getBlockAtHeight('0x3E8', '0x3E7');

      // Block 1000 doesn't exist at height 999 - should be null or undefined.
      expect(blockResult.result == null).toBe(true);
    });

    it('should not find future block at current tip', async () => {
      // Query for a block beyond current tip.
      const futureBlock = toHex(fromHex(currentTip) + 1000);

      const { blockResult } = await rpc.getBlockAtHeight(futureBlock, currentTip);

      expect(blockResult.result).toBeNull();
    });
  });

  describe('get_block (by hash) with set_block_height', () => {
    it('should find block by hash at or after its height', async () => {
      // Get block 1000's hash.
      const block = await rpc.getBlockByNumber('0x3E8');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const blockHash = (block as any).header.hash;

      // Query at height 1000 - should find it.
      const results = await rpc.batchCall([
        { method: 'set_block_height', params: ['0x3E8'] },
        { method: 'get_block', params: [blockHash] },
      ]);

      expect(results[0].result).toBe(true);
      expect(results[1].result).toBeDefined();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((results[1].result as any)?.header?.number).toBe('0x3e8');
    });

    it('should not find block by hash before its height', async () => {
      // Get block 1000's hash.
      const block = await rpc.getBlockByNumber('0x3E8');
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const blockHash = (block as any).header.hash;

      // Query at height 999 - block doesn't exist yet.
      const results = await rpc.batchCall([
        { method: 'set_block_height', params: ['0x3E7'] },
        { method: 'get_block', params: [blockHash] },
      ]);

      expect(results[0].result).toBe(true);
      expect(results[1].result).toBeNull();
    });
  });
});

describe('Batch with Multiple Height-Aware Calls', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(getRpcUrl());
  });

  it('should apply height context to all calls in batch', async () => {
    // Query multiple methods in same batch with set_block_height.
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0x3E8'] }, // Block 1000
      { method: 'get_block_by_number', params: ['0x3E8'] }, // Block 1000 at height 1000
      { method: 'get_block_by_number', params: ['0x3E9'] }, // Block 1001 at height 1000 (future)
      { method: 'get_live_cell', params: [TEST_CELL_SYSTEM.outPoint, false] },
      { method: 'get_transaction', params: [TEST_CELL_SYSTEM.outPoint.tx_hash] },
    ]);

    expect(results).toHaveLength(5);

    // set_block_height should succeed.
    expect(results[0].result).toBe(true);

    // Block 1000 should exist at height 1000.
    expect(results[1].result).toBeDefined();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((results[1].result as any)?.header).toBeDefined();

    // Block 1001 should NOT exist at height 1000 (height-aware query).
    expect(results[2].result == null).toBe(true);

    // System cell should be live at height 1000.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((results[3].result as any)?.status).toBe('live');

    // Genesis transaction should be found at height 1000.
    expect(results[4].result).toBeDefined();
  });

  it('should handle batch with only set_block_height', async () => {
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0x1000'] },
    ]);

    expect(results).toHaveLength(1);
    expect(results[0].result).toBe(true);
  });

  it('should handle large batch with compatible methods only', async () => {
    // Only compatible methods can be used with set_block_height.
    // Incompatible methods (get_tip_block_number, get_blockchain_info, get_tip_header)
    // will cause the entire batch to fail.
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0xF4240'] }, // Block 1,000,000
      { method: 'ping', params: [] },
      { method: 'get_block_by_number', params: ['0x0'] },
      { method: 'get_block_by_number', params: ['0x3E8'] }, // Block 1000
      { method: 'get_block_by_number', params: ['0xF4240'] }, // Block 1M
      { method: 'get_live_cell', params: [TEST_CELL_SYSTEM.outPoint, false] },
      { method: 'get_transaction', params: [TEST_CELL_SYSTEM.outPoint.tx_hash] },
      { method: 'ping', params: [] },
    ]);

    expect(results).toHaveLength(8);

    // All calls should succeed (no errors).
    for (let i = 0; i < results.length; i++) {
      expect(results[i].error).toBeUndefined();
    }

    // Verify specific results.
    expect(results[0].result).toBe(true); // set_block_height
    expect(results[1].result).toBe('pong'); // ping
    expect(results[2].result).toBeDefined(); // genesis block
    expect(results[4].result).toBeDefined(); // block 1M
  });
});
