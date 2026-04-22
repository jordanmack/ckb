/**
 * Bug #8: WebSocket tests.
 *
 * Verify that set_block_height returns an appropriate error when called
 * via WebSocket connection (not HTTP).
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { WsClient } from '../ws-client.js';
import { getWsUrl } from '../rpc-client.js';

describe('Bug #8: WebSocket set_block_height Error', () => {
  let wsClient: WsClient;

  beforeAll(async () => {
    wsClient = new WsClient(getWsUrl());
    await wsClient.connect();
  });

  afterAll(() => {
    wsClient.close();
  });

  describe('Normal RPC via WebSocket', () => {
    it('should handle ping correctly', async () => {
      const result = await wsClient.ping();

      expect(result.error).toBeUndefined();
      expect(result.result).toBe('pong');
    });

    it('should handle get_tip_block_number correctly', async () => {
      const result = await wsClient.call('get_tip_block_number');

      expect(result.error).toBeUndefined();
      expect(result.result).toMatch(/^0x[0-9a-fA-F]+$/);
    });
  });

  describe('set_block_height rejection', () => {
    it('should return error for set_block_height via WebSocket', async () => {
      const result = await wsClient.testSetBlockHeight('0x100');

      expect(result.error).toBeDefined();
      expect(result.error?.code).toBe(-32602); // InvalidParams
      // Error message should mention batch request requirement.
      expect(result.error?.message).toMatch(/batch request/i);
    });

    it('should include helpful error message', async () => {
      const result = await wsClient.testSetBlockHeight('0x100');

      // Error message should explain that it only works in batch requests.
      expect(result.error?.message).toMatch(/batch/i);
    });

    it('should reject set_block_height regardless of height value', async () => {
      // Test with different heights - all should fail on WebSocket.
      const heights = ['0x0', '0x100', '0xF4240', '0x989680'];

      for (const height of heights) {
        const result = await wsClient.testSetBlockHeight(height);
        expect(result.error).toBeDefined();
        expect(result.error?.code).toBe(-32602);
      }
    });
  });

  describe('Other RPC methods still work', () => {
    it('should handle get_blockchain_info correctly', async () => {
      const result = await wsClient.call('get_blockchain_info');

      expect(result.error).toBeUndefined();
      expect(result.result).toBeDefined();
    });

    it('should handle get_tip_header correctly', async () => {
      const result = await wsClient.call('get_tip_header');

      expect(result.error).toBeUndefined();
      expect(result.result).toBeDefined();
    });
  });
});

describe('WebSocket Connection Handling', () => {
  it('should connect and disconnect cleanly', async () => {
    const client = new WsClient(getWsUrl());

    await client.connect();
    expect(client.isConnected()).toBe(true);

    // Make a call to verify connection works.
    const result = await client.ping();
    expect(result.result).toBe('pong');

    client.close();
    expect(client.isConnected()).toBe(false);
  });

  it('should handle multiple sequential connections', async () => {
    for (let i = 0; i < 3; i++) {
      const client = new WsClient(getWsUrl());
      await client.connect();

      const result = await client.ping();
      expect(result.result).toBe('pong');

      client.close();
    }
  });
});
