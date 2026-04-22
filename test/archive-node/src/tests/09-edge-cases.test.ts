/**
 * Edge case and isolation tests.
 *
 * Verify concurrent batch isolation and various edge cases for set_block_height.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl } from '../rpc-client.js';
import { TEST_CELL_SYSTEM } from '../test-data.js';

describe('Concurrent Batch Isolation', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(getRpcUrl());
  });

  it('should isolate height context between concurrent batches', async () => {
    // Send two batch requests concurrently with different heights.
    // They should not interfere with each other.
    // NOTE: Blocks are not height-filtered (they exist permanently), so we test with get_live_cell.
    const [results1, results2] = await Promise.all([
      rpc.batchCall([
        { method: 'set_block_height', params: ['0x3E8'] }, // Height 1000
        { method: 'get_live_cell', params: [TEST_CELL_SYSTEM.outPoint, false] },
        { method: 'ping', params: [] },
      ]),
      rpc.batchCall([
        { method: 'set_block_height', params: ['0x7D0'] }, // Height 2000
        { method: 'get_live_cell', params: [TEST_CELL_SYSTEM.outPoint, false] },
        { method: 'ping', params: [] },
      ]),
    ]);

    // First batch: height 1000.
    expect(results1[0].result).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((results1[1].result as any)?.status).toBe('live');
    expect(results1[2].result).toBe('pong');

    // Second batch: height 2000.
    expect(results2[0].result).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((results2[1].result as any)?.status).toBe('live');
    expect(results2[2].result).toBe('pong');
  });

  it('should handle many concurrent batches', async () => {
    // Send 5 concurrent batches with different heights.
    const heights = ['0x100', '0x200', '0x300', '0x400', '0x500'];

    const promises = heights.map((height) =>
      rpc.batchCall([
        { method: 'set_block_height', params: [height] },
        { method: 'get_block_by_number', params: [height] },
        { method: 'get_live_cell', params: [TEST_CELL_SYSTEM.outPoint, false] },
      ])
    );

    const allResults = await Promise.all(promises);

    // Each batch should return correct results for its height.
    for (let i = 0; i < heights.length; i++) {
      const results = allResults[i];
      expect(results[0].result).toBe(true); // set_block_height succeeded.
      expect(results[1].result).toBeDefined(); // Block exists.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((results[1].result as any)?.header?.number).toBe(heights[i].toLowerCase());
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      expect((results[2].result as any)?.status).toBe('live'); // System cell always live.
    }
  });
});

describe('Height Format Edge Cases', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(getRpcUrl());
  });

  it('should accept height with leading zeros', async () => {
    // Leading zeros should be acceptable (0x0000100 == 0x100).
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0x0000100'] },
      { method: 'ping', params: [] },
    ]);

    expect(results[0].result).toBe(true);
    expect(results[1].result).toBe('pong');
  });

  it('should accept lowercase hex', async () => {
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0xabcdef'] },
      { method: 'ping', params: [] },
    ]);

    expect(results[0].result).toBe(true);
  });

  it('should accept uppercase hex', async () => {
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0xABCDEF'] },
      { method: 'ping', params: [] },
    ]);

    expect(results[0].result).toBe(true);
  });

  it('should accept mixed case hex', async () => {
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0xAbCdEf'] },
      { method: 'ping', params: [] },
    ]);

    expect(results[0].result).toBe(true);
  });

  it('should reject empty string', async () => {
    const response = await rpc.batchCall([
      { method: 'set_block_height', params: [''] },
      { method: 'ping', params: [] },
    ]);

    // Server may return single error object or array with error.
    const hasError = Array.isArray(response)
      ? response.some((r) => r.error !== undefined)
      : (response as { error?: unknown }).error !== undefined;
    expect(hasError).toBe(true);
  });

  it('should reject null parameter', async () => {
    const response = await rpc.batchCall([
      { method: 'set_block_height', params: [null] },
      { method: 'ping', params: [] },
    ]);

    const hasError = Array.isArray(response)
      ? response.some((r) => r.error !== undefined)
      : (response as { error?: unknown }).error !== undefined;
    expect(hasError).toBe(true);
  });

  it('should reject negative-looking hex', async () => {
    const response = await rpc.batchCall([
      { method: 'set_block_height', params: ['-0x100'] },
      { method: 'ping', params: [] },
    ]);

    const hasError = Array.isArray(response)
      ? response.some((r) => r.error !== undefined)
      : (response as { error?: unknown }).error !== undefined;
    expect(hasError).toBe(true);
  });
});

describe('Rich Indexer Order and Limit Edge Cases', () => {
  let rpc: RpcClient;
  let indexerSynced = false;

  const SECP256K1_CODE_HASH = '0x9bd7e06f3ecf4be0f2fcd2188b23f1b9fcc88e5d4b65a8637b17723bbda3cce8';
  const TEST_LOCK_ARGS = '0x97f382c15c5885b040c5f7f48a7affc66c6b9fac';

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

  it('should support desc order', async () => {
    if (!indexerSynced) return;
    const searchKey = {
      script: {
        code_hash: SECP256K1_CODE_HASH,
        hash_type: 'type',
        args: TEST_LOCK_ARGS,
      },
      script_type: 'lock' as const,
      script_search_mode: 'exact' as const,
    };

    const result = await rpc.getCells(searchKey, 'desc', '0xa');

    expect(result).toBeDefined();
    expect(result.objects).toBeDefined();
  });

  it('should handle limit of 1', async () => {
    if (!indexerSynced) return;
    const searchKey = {
      script: {
        code_hash: SECP256K1_CODE_HASH,
        hash_type: 'type',
        args: TEST_LOCK_ARGS,
      },
      script_type: 'lock' as const,
      script_search_mode: 'exact' as const,
    };

    const result = await rpc.getCells(searchKey, 'asc', '0x1');

    expect(result).toBeDefined();
    expect(result.objects.length).toBeLessThanOrEqual(1);
  });

  it('should handle very large limit gracefully', async () => {
    if (!indexerSynced) return;
    const searchKey = {
      script: {
        code_hash: SECP256K1_CODE_HASH,
        hash_type: 'type',
        args: TEST_LOCK_ARGS,
      },
      script_type: 'lock' as const,
      script_search_mode: 'exact' as const,
    };

    // Large limit - server may cap it.
    const result = await rpc.getCells(searchKey, 'asc', '0xFFFF');

    expect(result).toBeDefined();
    expect(result.objects).toBeDefined();
  });

  it('should return consistent results with desc vs asc', async () => {
    if (!indexerSynced) return;
    const searchKey = {
      script: {
        code_hash: SECP256K1_CODE_HASH,
        hash_type: 'type',
        args: TEST_LOCK_ARGS,
      },
      script_type: 'lock' as const,
      script_search_mode: 'exact' as const,
    };

    const ascResult = await rpc.getCells(searchKey, 'asc', '0xa');
    const descResult = await rpc.getCells(searchKey, 'desc', '0xa');

    // Both should return results (may be different order but same cells if <=10 total).
    expect(ascResult.objects.length).toBe(descResult.objects.length);
  });
});

describe('Batch Request Edge Cases', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(getRpcUrl());
  });

  it('should handle empty batch after set_block_height', async () => {
    // Just set_block_height with no following calls.
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0x100'] },
    ]);

    expect(results).toHaveLength(1);
    expect(results[0].result).toBe(true);
  });

  it('should handle set_block_height at exact tip', async () => {
    const tip = await rpc.getTipBlockNumber();

    const results = await rpc.batchCall([
      { method: 'set_block_height', params: [tip] },
      { method: 'get_live_cell', params: [TEST_CELL_SYSTEM.outPoint, false] },
    ]);

    expect(results[0].result).toBe(true);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((results[1].result as any)?.status).toBe('live');
  });

  it('should handle set_block_height at tip + 1 (just beyond)', async () => {
    const tip = await rpc.getTipBlockNumber();
    const beyondTip = '0x' + (parseInt(tip, 16) + 1).toString(16);

    const response = await rpc.batchCall([
      { method: 'set_block_height', params: [beyondTip] },
      { method: 'ping', params: [] },
    ]);

    // Should error because height exceeds tip.
    // Server may return single error object or array with error.
    const hasError = Array.isArray(response)
      ? response.some((r) => r.error !== undefined)
      : (response as { error?: unknown }).error !== undefined;
    expect(hasError).toBe(true);
  });

  it('should reject batch when incompatible method is present', async () => {
    // With the whitelist, incompatible methods cause the entire batch to fail.
    // The invalid_method_xyz is incompatible, so the batch fails before execution.
    const response = await rpc.rawBatchCall([
      { method: 'set_block_height', params: ['0x100'] },
      { method: 'ping', params: [] },
      { method: 'invalid_method_xyz', params: [] }, // Incompatible: causes batch to fail.
      { method: 'ping', params: [] },
    ]);

    // Expect a single error response (not an array of results).
    expect(response.error).toBeDefined();
    expect(response.error.message).toContain('cannot be used with set_block_height');
  });

  it('should process all compatible calls successfully', async () => {
    // Batch with only compatible methods should all succeed.
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0x100'] },
      { method: 'ping', params: [] },
      { method: 'get_block_by_number', params: ['0x0'] },
      { method: 'ping', params: [] },
    ]);

    expect(results).toHaveLength(4);
    expect(results[0].result).toBe(true);
    expect(results[1].result).toBe('pong');
    expect(results[2].result).toBeDefined(); // Genesis block.
    expect(results[3].result).toBe('pong');
  });

  it('should return null (not error) for get_block_by_number with future block number', async () => {
    // Regression test: When querying get_block_by_number for a block that exists in the chain
    // but is after the set_block_height, it should return null, NOT ChainIndexIsInconsistent error.
    //
    // Bug scenario: set_block_height(10), get_block_by_number(100) where block 100 exists.
    // Before fix: Returned error -201 "Chain Index says block #100 is ..., but that block is not in the database"
    // After fix: Returns null (block not visible at that height).
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0xa'] }, // Height 10
      { method: 'get_block_by_number', params: ['0x64'] }, // Block 100 (future)
    ]);

    expect(results).toHaveLength(2);
    expect(results[0].result).toBe(true); // set_block_height succeeded.

    // Block 100 should return null, NOT an error.
    expect(results[1].error).toBeUndefined();
    expect(results[1].result).toBeNull();
  });

  it('should return null for all block numbers beyond query height', async () => {
    // Verify multiple future blocks all return null without errors.
    const results = await rpc.batchCall([
      { method: 'set_block_height', params: ['0x100'] }, // Height 256
      { method: 'get_block_by_number', params: ['0x100'] }, // Exactly at height (should succeed).
      { method: 'get_block_by_number', params: ['0x101'] }, // One beyond (should be null).
      { method: 'get_block_by_number', params: ['0x200'] }, // Further beyond (should be null).
      { method: 'get_block_by_number', params: ['0x1000'] }, // Much further (should be null).
    ]);

    expect(results).toHaveLength(5);
    expect(results[0].result).toBe(true);

    // Block at exactly the query height should be found.
    expect(results[1].error).toBeUndefined();
    expect(results[1].result).toBeDefined();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expect((results[1].result as any)?.header).toBeDefined();

    // All blocks beyond query height should return null without errors.
    for (let i = 2; i < 5; i++) {
      expect(results[i].error).toBeUndefined();
      expect(results[i].result).toBeNull();
    }
  });
});
