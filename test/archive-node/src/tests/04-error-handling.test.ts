/**
 * Error Handling tests.
 *
 * Verify proper error responses for invalid set_block_height usage.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl } from '../rpc-client.js';

describe('Error Handling', () => {
  let rpc: RpcClient;
  let currentTip: string;

  beforeAll(async () => {
    rpc = new RpcClient(getRpcUrl());
    currentTip = await rpc.getTipBlockNumber();
  });

  describe('set_block_height as standalone call (not in batch)', () => {
    it('should return error when called as standalone request', async () => {
      const result = await rpc.testSetBlockHeightStandalone('0x100');

      expect(result.error).toBeDefined();
      expect(result.error?.code).toBe(-32602); // InvalidParams
      // Error message should mention batch request requirement.
      expect(result.error?.message).toMatch(/batch request/i);
    });
  });

  describe('set_block_height not at position 0', () => {
    it('should return error when not first in batch', async () => {
      const response = await rpc.testSetBlockHeightNotFirst('0x100');

      // The batch returns a single error object (not an array) when validation fails.
      // Check if we got an error response (either single error or array with error).
      const hasError = Array.isArray(response)
        ? response.some((r) => r.error !== undefined)
        : response.error !== undefined;
      expect(hasError).toBe(true);

      // Extract error message.
      const errorMessage = Array.isArray(response)
        ? response.find((r) => r.error)?.error?.message
        : (response as { error?: { message?: string } }).error?.message;
      expect(errorMessage).toMatch(/position 0|first/i);
    });
  });

  describe('Multiple set_block_height calls', () => {
    it('should return error when multiple set_block_height in batch', async () => {
      const response = await rpc.testSetBlockHeightMultiple('0x100', '0x200');

      // The batch returns a single error object when validation fails.
      const hasError = Array.isArray(response)
        ? response.some((r) => r.error !== undefined)
        : response.error !== undefined;
      expect(hasError).toBe(true);

      // Extract error message.
      const errorMessage = Array.isArray(response)
        ? response.find((r) => r.error)?.error?.message
        : (response as { error?: { message?: string } }).error?.message;
      expect(errorMessage).toMatch(/once|multiple|position 0|first/i);
    });
  });

  describe('Block height exceeds tip', () => {
    it('should return error when height exceeds current tip', async () => {
      // Calculate a height way beyond current tip.
      const futureTip = parseInt(currentTip, 16) + 1000000;
      const futureHeight = '0x' + futureTip.toString(16);

      const response = await rpc.batchCall([
        { method: 'set_block_height', params: [futureHeight] },
        { method: 'ping', params: [] },
      ]);

      // Should fail because height exceeds tip.
      const hasError = Array.isArray(response)
        ? response.some((r) => r.error !== undefined)
        : (response as { error?: unknown }).error !== undefined;
      expect(hasError).toBe(true);

      // Extract error message.
      const errorMessage = Array.isArray(response)
        ? response.find((r) => r.error)?.error?.message
        : (response as { error?: { message?: string } }).error?.message;
      expect(errorMessage).toMatch(/exceed|tip|height/i);
    });
  });

  describe('Invalid height format', () => {
    it('should return error for non-hex height', async () => {
      const response = await rpc.batchCall([
        { method: 'set_block_height', params: ['not-a-hex'] },
        { method: 'ping', params: [] },
      ]);

      const hasError = Array.isArray(response)
        ? response.some((r) => r.error !== undefined)
        : (response as { error?: unknown }).error !== undefined;
      expect(hasError).toBe(true);
    });

    it('should return error for missing params', async () => {
      const response = await rpc.batchCall([
        { method: 'set_block_height', params: [] },
        { method: 'ping', params: [] },
      ]);

      const hasError = Array.isArray(response)
        ? response.some((r) => r.error !== undefined)
        : (response as { error?: unknown }).error !== undefined;
      expect(hasError).toBe(true);
    });
  });

  describe('Valid height at edge cases', () => {
    it('should accept height 0 (genesis)', async () => {
      const results = await rpc.batchCall([
        { method: 'set_block_height', params: ['0x0'] },
        { method: 'ping', params: [] },
      ]);

      // set_block_height should succeed.
      expect(results[0].result).toBe(true);
      // ping should also succeed.
      expect(results[1].result).toBe('pong');
    });

    it('should accept current tip height', async () => {
      const results = await rpc.batchCall([
        { method: 'set_block_height', params: [currentTip] },
        { method: 'ping', params: [] },
      ]);

      expect(results[0].result).toBe(true);
      expect(results[1].result).toBe('pong');
    });
  });

  describe('Method compatibility whitelist', () => {
    it('should allow utility methods (ping)', async () => {
      const results = await rpc.batchCall([
        { method: 'set_block_height', params: ['0x100'] },
        { method: 'ping', params: [] },
        { method: 'ping', params: [] },
      ]);

      expect(results).toHaveLength(3);
      expect(results[0].result).toBe(true);
      expect(results[1].result).toBe('pong');
      expect(results[2].result).toBe('pong');
    });

    it('should allow all compatible methods together', async () => {
      const results = await rpc.batchCall([
        { method: 'set_block_height', params: ['0x100'] },
        { method: 'get_block_by_number', params: ['0x0'] },
        { method: 'get_live_cell', params: [{ tx_hash: '0x' + '0'.repeat(64), index: '0x0' }, false] },
        { method: 'ping', params: [] },
      ]);

      expect(results).toHaveLength(4);
      expect(results[0].result).toBe(true);
      // Results 1-3 may vary but none should have whitelist validation errors.
      for (let i = 1; i < results.length; i++) {
        if (results[i].error?.message) {
          expect(results[i].error?.message).not.toContain('cannot be used with set_block_height');
          expect(results[i].error?.message).not.toContain('not yet compatible');
        }
      }
    });
  });

  describe('Deferred methods rejection', () => {
    const DEFERRED_METHODS = [
      { method: 'get_header', params: ['0x' + '0'.repeat(64)] },
      { method: 'get_header_by_number', params: ['0x100'] },
      { method: 'get_block_hash', params: ['0x100'] },
      { method: 'get_epoch_by_number', params: ['0x0'] },
      { method: 'get_block_economic_state', params: ['0x' + '0'.repeat(64)] },
      { method: 'get_block_filter', params: ['0x' + '0'.repeat(64)] },
      { method: 'get_block_median_time', params: ['0x' + '0'.repeat(64)] },
      { method: 'get_transaction_proof', params: [['0x' + '0'.repeat(64)], '0x' + '0'.repeat(64)] },
      { method: 'get_transaction_and_witness_proof', params: [['0x' + '0'.repeat(64)], '0x' + '0'.repeat(64)] },
      { method: 'calculate_dao_maximum_withdraw', params: [{ tx_hash: '0x' + '0'.repeat(64), index: '0x0' }, '0x' + '0'.repeat(64)] },
    ];

    it.each(DEFERRED_METHODS)(
      'should reject deferred method: $method',
      async ({ method, params }) => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method, params },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('not yet compatible');
        expect(response.error?.message).toContain(method);
        // Should list compatible methods.
        expect(response.error?.message).toContain('get_live_cell');
      }
    );
  });

  describe('Incompatible methods rejection', () => {
    describe('Write operations', () => {
      it('should reject send_transaction', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'send_transaction', params: [{}] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('send_transaction');
      });

      it('should reject submit_block', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'submit_block', params: ['0x', '0x'] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('submit_block');
      });
    });

    describe('Current-state queries', () => {
      it('should reject get_tip_block_number', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'get_tip_block_number', params: [] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('get_tip_block_number');
      });

      it('should reject get_tip_header', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'get_tip_header', params: [] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('get_tip_header');
      });

      it('should reject get_blockchain_info', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'get_blockchain_info', params: [] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('get_blockchain_info');
      });

      it('should reject get_indexer_tip', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'get_indexer_tip', params: [] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('get_indexer_tip');
      });
    });

    describe('Node management', () => {
      it('should reject get_peers', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'get_peers', params: [] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('get_peers');
      });

      it('should reject local_node_info', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'local_node_info', params: [] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('local_node_info');
      });
    });

    describe('Pool operations', () => {
      it('should reject tx_pool_info', async () => {
        const response = await rpc.rawBatchCall([
          { method: 'set_block_height', params: ['0x100'] },
          { method: 'tx_pool_info', params: [] },
        ]);

        expect(response.error).toBeDefined();
        expect(response.error?.message).toContain('cannot be used with set_block_height');
        expect(response.error?.message).toContain('tx_pool_info');
      });
    });
  });
});
