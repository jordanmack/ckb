/**
 * Prerequisites tests - verify the test environment is correctly configured.
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient, getRpcUrl, getWsUrl } from '../rpc-client.js';
import { WsClient } from '../ws-client.js';
import { TEST_CELL_RECENT } from '../test-data.js';

describe('Prerequisites', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(getRpcUrl());
  });

  it('node should respond to ping', async () => {
    const result = await rpc.ping();
    expect(result).toBe('pong');
  });

  it('should return valid tip block number', async () => {
    const tip = await rpc.getTipBlockNumber();
    expect(tip).toMatch(/^0x[0-9a-fA-F]+$/);

    // Tip should be reasonably high for mainnet
    const tipNum = parseInt(tip, 16);
    expect(tipNum).toBeGreaterThan(1000000);
  });

  it('should return blockchain info', async () => {
    const info = await rpc.getBlockchainInfo();
    expect(info).toHaveProperty('chain');
    expect(info).toHaveProperty('epoch');
    expect(info).toHaveProperty('difficulty');
  });

  it('should have archive mode enabled (consumed cell queryable at historical height)', async () => {
    // In archive mode, we can query a consumed cell with set_block_height
    // and get 'live' status at a height when it was live.
    // In pruning mode, this would return 'unknown' because cell data is deleted.
    const { cellResult } = await rpc.getLiveCellAtHeight(
      TEST_CELL_RECENT.outPoint,
      false,
      TEST_CELL_RECENT.createdAtBlock
    );

    expect(cellResult.error).toBeUndefined();
    expect(cellResult.result?.status).toBe('live');
    expect(cellResult.result?.cell).not.toBeNull();
  });

  describe('WebSocket', () => {
    it('should connect to WebSocket endpoint', async () => {
      const wsClient = new WsClient(getWsUrl());

      try {
        await wsClient.connect();
        expect(wsClient.isConnected()).toBe(true);

        // Verify RPC works over WebSocket
        const pingResult = await wsClient.ping();
        expect(pingResult.result).toBe('pong');
      } finally {
        wsClient.close();
      }
    });
  });
});
