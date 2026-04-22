/**
 * Bug #1: Lifecycle Check tests.
 *
 * Verify that consumed cells correctly show as "unknown" without set_block_height.
 * This is the critical bug fix - CellProvider/CellChecker must check lifecycle data.
 *
 * NOTE: Per the v0.36.0 deprecation of "dead" status, consumed cells return "unknown"
 * (not "dead"). The RPC layer never returns "dead" - it only differentiates between
 * "live" (cell exists and unspent) and "unknown" (cell doesn't exist, not yet created,
 * or already consumed).
 *
 * See: ARCHIVE_NODE_DESIGN.md "CellStatus Dead Deprecation Compliance" section.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl } from '../rpc-client.js';
import { CONSUMED_TEST_CELLS, TEST_CELL_RECENT, TEST_CELL_SYSTEM } from '../test-data.js';

describe('Bug #1: Lifecycle Check', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(getRpcUrl());
  });

  describe('Consumed cells should show as unknown', () => {
    it('recently consumed cell should show as unknown', async () => {
      const result = await rpc.getLiveCell(TEST_CELL_RECENT.outPoint, false);

      expect(result.status).toBe('unknown');
      // Cell data should be null for consumed cells.
      expect(result.cell).toBeNull();
    });

    it.each(CONSUMED_TEST_CELLS)(
      '$description should show as unknown',
      async (testCell) => {
        const result = await rpc.getLiveCell(testCell.outPoint, false);
        expect(result.status).toBe('unknown');
      }
    );
  });

  describe('Always-live cells should show as live', () => {
    it('system cell (SECP256K1) should show as live', async () => {
      const result = await rpc.getLiveCell(TEST_CELL_SYSTEM.outPoint, false);

      expect(result.status).toBe('live');
      expect(result.cell).not.toBeNull();
      expect(result.cell?.output).toBeDefined();
    });
  });

  describe('Cell data retrieval', () => {
    it('should return cell data when withData=true for live cells', async () => {
      const result = await rpc.getLiveCell(TEST_CELL_SYSTEM.outPoint, true);

      expect(result.status).toBe('live');
      expect(result.cell).not.toBeNull();
      // System cells have data (code).
      expect(result.cell?.data).toBeDefined();
    });

    it('should not return cell data for consumed cells', async () => {
      const result = await rpc.getLiveCell(TEST_CELL_RECENT.outPoint, true);

      expect(result.status).toBe('unknown');
      expect(result.cell).toBeNull();
    });
  });
});
