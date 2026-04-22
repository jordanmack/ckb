/**
 * Smoke tests (Regression).
 *
 * Verify that existing functionality continues to work correctly
 * after archive mode changes.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl } from '../rpc-client.js';
import { TEST_CELL_SYSTEM } from '../test-data.js';

describe('Smoke Tests (Regression)', () => {
  let rpc: RpcClient;
  let currentTip: string;

  beforeAll(async () => {
    rpc = new RpcClient(getRpcUrl());
    currentTip = await rpc.getTipBlockNumber();
  });

  describe('Basic RPC Methods', () => {
    it('ping should return pong', async () => {
      const result = await rpc.ping();
      expect(result).toBe('pong');
    });

    it('get_tip_block_number should return valid hex', async () => {
      const tip = await rpc.getTipBlockNumber();
      expect(tip).toMatch(/^0x[0-9a-fA-F]+$/);
    });

    it('get_tip_header should return header object', async () => {
      const header = await rpc.getTipHeader();
      expect(header).toBeDefined();
      expect(header).toHaveProperty('hash');
      expect(header).toHaveProperty('number');
    });

    it('get_blockchain_info should return chain info', async () => {
      const info = await rpc.getBlockchainInfo();
      expect(info).toHaveProperty('chain');
      expect(info).toHaveProperty('epoch');
      expect(info.chain).toBe('ckb'); // Mainnet
    });
  });

  describe('Block Methods', () => {
    it('get_block_by_number should return genesis block', async () => {
      const block = await rpc.getBlockByNumber('0x0');
      expect(block).toBeDefined();
      expect(block).toHaveProperty('header');
      expect(block).toHaveProperty('transactions');
    });

    it('get_block_by_number should return recent block', async () => {
      const block = await rpc.getBlockByNumber(currentTip);
      expect(block).toBeDefined();
      expect(block).toHaveProperty('header');
    });

    it('get_block_by_number should return null for future block', async () => {
      const futureBlock = '0x' + (parseInt(currentTip, 16) + 1000000).toString(16);
      const block = await rpc.getBlockByNumber(futureBlock);
      expect(block).toBeNull();
    });
  });

  describe('Transaction Methods', () => {
    it('get_transaction should return transaction info', async () => {
      // Use the system cell transaction which always exists.
      const tx = await rpc.getTransaction(TEST_CELL_SYSTEM.outPoint.tx_hash);
      expect(tx).toBeDefined();
      expect(tx).toHaveProperty('transaction');
      expect(tx).toHaveProperty('tx_status');
    });

    it('get_transaction should return null or empty status for non-existent tx', async () => {
      const fakeTxHash = '0x' + '0'.repeat(64);
      const tx = await rpc.getTransaction(fakeTxHash);
      // CKB returns either null or an object with null fields for non-existent tx.
      if (tx === null) {
        expect(tx).toBeNull();
      } else {
        // If not null, it should have a status indicating it's not found.
        expect((tx as { tx_status?: { status?: string } }).tx_status?.status).not.toBe('committed');
      }
    });
  });

  describe('Cell Methods', () => {
    it('get_live_cell should return live status for system cell', async () => {
      const cell = await rpc.getLiveCell(TEST_CELL_SYSTEM.outPoint, false);
      expect(cell.status).toBe('live');
    });

    it('get_live_cell with data should return cell data', async () => {
      const cell = await rpc.getLiveCell(TEST_CELL_SYSTEM.outPoint, true);
      expect(cell.status).toBe('live');
      expect(cell.cell).not.toBeNull();
      expect(cell.cell?.data).toBeDefined();
    });

    it('get_live_cell should return unknown for non-existent cell', async () => {
      const fakeOutPoint = {
        tx_hash: '0x' + '0'.repeat(64),
        index: '0x0',
      };
      const cell = await rpc.getLiveCell(fakeOutPoint, false);
      expect(cell.status).toBe('unknown');
    });
  });

  describe('Batch Requests (without set_block_height)', () => {
    it('should handle batch requests correctly', async () => {
      const results = await rpc.batchCall([
        { method: 'ping', params: [] },
        { method: 'get_tip_block_number', params: [] },
        { method: 'get_blockchain_info', params: [] },
      ]);

      expect(results).toHaveLength(3);
      expect(results[0].result).toBe('pong');
      expect(results[1].result).toMatch(/^0x/);
      expect(results[2].result).toHaveProperty('chain');
    });

    it('should handle mixed success/error in batch', async () => {
      const results = await rpc.batchCall([
        { method: 'ping', params: [] },
        { method: 'invalid_method_that_does_not_exist', params: [] },
        { method: 'get_tip_block_number', params: [] },
      ]);

      expect(results).toHaveLength(3);
      expect(results[0].result).toBe('pong');
      expect(results[1].error).toBeDefined(); // Invalid method should error.
      expect(results[2].result).toMatch(/^0x/);
    });
  });

  describe('Performance sanity checks', () => {
    it('ping should respond within 1 second', async () => {
      const start = Date.now();
      await rpc.ping();
      const duration = Date.now() - start;
      expect(duration).toBeLessThan(1000);
    });

    it('get_live_cell should respond within 2 seconds', async () => {
      const start = Date.now();
      await rpc.getLiveCell(TEST_CELL_SYSTEM.outPoint, false);
      const duration = Date.now() - start;
      expect(duration).toBeLessThan(2000);
    });
  });
});
