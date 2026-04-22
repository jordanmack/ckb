/**
 * Historical Query tests.
 *
 * Verify set_block_height returns correct historical state for cells
 * at various block heights.
 *
 * NOTE: Per the v0.36.0 deprecation of "dead" status, consumed cells return
 * "unknown" (not "dead"). This is intentional - the RPC layer only differentiates
 * between "live" (cell exists and unspent) and "unknown" (cell doesn't exist,
 * not yet created, or already consumed).
 *
 * See: ARCHIVE_NODE_DESIGN.md "CellStatus Dead Deprecation Compliance" section.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl } from '../rpc-client.js';
import {
  TEST_CELL_RECENT,
  TEST_CELL_OLDER,
  TEST_CELL_MID,
  TEST_CELL_SYSTEM,
  heightBefore,
  heightAfter,
  toHex,
} from '../test-data.js';

describe('Historical Queries with set_block_height', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(getRpcUrl());
  });

  describe('Test Cell #1 (Recent)', () => {
    const cell = TEST_CELL_RECENT;

    it('should be unknown before creation', async () => {
      const height = heightBefore(cell.createdAtBlock);
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, height);

      expect(cellResult.error).toBeUndefined();
      expect(cellResult.result?.status).toBe('unknown');
    });

    it('should be live at creation block', async () => {
      const { setBlockHeightResult, cellResult } = await rpc.getLiveCellAtHeight(
        cell.outPoint,
        false,
        cell.createdAtBlock
      );

      expect(setBlockHeightResult.result).toBe(true);
      expect(cellResult.error).toBeUndefined();
      expect(cellResult.result?.status).toBe('live');
    });

    it('should be live one block before consumption', async () => {
      const height = heightBefore(cell.consumedAtBlock!);
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, height);

      expect(cellResult.error).toBeUndefined();
      expect(cellResult.result?.status).toBe('live');
    });

    it('should be unknown at consumption block', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(
        cell.outPoint,
        false,
        cell.consumedAtBlock!
      );

      expect(cellResult.error).toBeUndefined();
      expect(cellResult.result?.status).toBe('unknown');
    });

    it('should be unknown after consumption block', async () => {
      const height = heightAfter(cell.consumedAtBlock!);
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, height);

      expect(cellResult.error).toBeUndefined();
      expect(cellResult.result?.status).toBe('unknown');
    });

    it('should return cell output when live with withData=true', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(
        cell.outPoint,
        true,
        cell.createdAtBlock
      );

      expect(cellResult.result?.status).toBe('live');
      expect(cellResult.result?.cell).not.toBeNull();
      expect(cellResult.result?.cell?.output).toBeDefined();
      expect(cellResult.result?.cell?.output.capacity).toBeDefined();
    });
  });

  describe('Test Cell #2 (Older - block 10M era)', () => {
    const cell = TEST_CELL_OLDER;

    it('should be unknown before creation', async () => {
      const height = heightBefore(cell.createdAtBlock);
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, height);

      expect(cellResult.result?.status).toBe('unknown');
    });

    it('should be live at creation block', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(
        cell.outPoint,
        false,
        cell.createdAtBlock
      );

      expect(cellResult.result?.status).toBe('live');
    });

    it('should be live at midpoint of lifespan', async () => {
      // Midpoint between creation and consumption.
      const midpoint = toHex(cell.createdAtBlockDecimal + Math.floor(cell.lifespan! / 2));
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, midpoint);

      expect(cellResult.result?.status).toBe('live');
    });

    it('should be unknown at consumption block', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(
        cell.outPoint,
        false,
        cell.consumedAtBlock!
      );

      expect(cellResult.result?.status).toBe('unknown');
    });
  });

  describe('Test Cell #3 (Mid-range - block 5M era)', () => {
    const cell = TEST_CELL_MID;

    it('should be live during its lifespan', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(
        cell.outPoint,
        false,
        cell.createdAtBlock
      );

      expect(cellResult.result?.status).toBe('live');
    });

    it('should be unknown after consumption', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(
        cell.outPoint,
        false,
        cell.consumedAtBlock!
      );

      expect(cellResult.result?.status).toBe('unknown');
    });
  });

  describe('System Cell (Always Live)', () => {
    const cell = TEST_CELL_SYSTEM;

    it('should be live at early block height', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, '0x1000');

      expect(cellResult.result?.status).toBe('live');
    });

    it('should be live at block 1,000,000', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, '0xF4240');

      expect(cellResult.result?.status).toBe('live');
    });

    it('should be live at block 10,000,000', async () => {
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, '0x989680');

      expect(cellResult.result?.status).toBe('live');
    });

    it('should be live at recent block', async () => {
      const tip = await rpc.getTipBlockNumber();
      const { cellResult } = await rpc.getLiveCellAtHeight(cell.outPoint, false, tip);

      expect(cellResult.result?.status).toBe('live');
    });
  });

  describe('set_block_height batch response', () => {
    it('should return true for successful set_block_height', async () => {
      const { setBlockHeightResult } = await rpc.getLiveCellAtHeight(
        TEST_CELL_SYSTEM.outPoint,
        false,
        '0x1000'
      );

      expect(setBlockHeightResult.result).toBe(true);
      expect(setBlockHeightResult.error).toBeUndefined();
    });
  });
});
