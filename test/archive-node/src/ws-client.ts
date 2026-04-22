/**
 * WebSocket client for testing Bug #8 - set_block_height rejection on WebSocket.
 */

import WebSocket from 'ws';

export interface WsRpcResponse {
  jsonrpc: string;
  id: number;
  result?: unknown;
  error?: {
    code: number;
    message: string;
  };
}

/**
 * WebSocket RPC client for CKB.
 */
export class WsClient {
  private ws: WebSocket | null = null;
  private responseHandlers: Map<number, (response: WsRpcResponse) => void> = new Map();
  private idCounter = 0;

  constructor(private url: string = 'ws://127.0.0.1:28114') {}

  /**
   * Connect to the WebSocket server.
   */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);

      this.ws.on('open', () => {
        resolve();
      });

      this.ws.on('error', (err) => {
        reject(err);
      });

      this.ws.on('message', (data: WebSocket.Data) => {
        try {
          const response: WsRpcResponse = JSON.parse(data.toString());
          const handler = this.responseHandlers.get(response.id);
          if (handler) {
            handler(response);
            this.responseHandlers.delete(response.id);
          }
        } catch {
          // Ignore parse errors for non-JSON messages.
        }
      });
    });
  }

  /**
   * Close the WebSocket connection.
   */
  close(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  /**
   * Send an RPC call and wait for response.
   */
  async call(method: string, params: unknown[] = []): Promise<WsRpcResponse> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error('WebSocket not connected');
    }

    const id = ++this.idCounter;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.responseHandlers.delete(id);
        reject(new Error('WebSocket call timeout'));
      }, 10000);

      this.responseHandlers.set(id, (response) => {
        clearTimeout(timeout);
        resolve(response);
      });

      this.ws!.send(JSON.stringify({ id, jsonrpc: '2.0', method, params }));
    });
  }

  /**
   * Test set_block_height via WebSocket - should return error.
   */
  async testSetBlockHeight(height: string): Promise<WsRpcResponse> {
    return this.call('set_block_height', [height]);
  }

  /**
   * Test ping via WebSocket - should succeed.
   */
  async ping(): Promise<WsRpcResponse> {
    return this.call('ping', []);
  }

  /**
   * Check if connected.
   */
  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }
}

/**
 * Helper to test WebSocket connection and set_block_height rejection.
 */
export async function testWebSocketSetBlockHeight(
  wsUrl: string,
  height: string
): Promise<{ connected: boolean; response: WsRpcResponse | null; error: string | null }> {
  const client = new WsClient(wsUrl);

  try {
    await client.connect();
    const response = await client.testSetBlockHeight(height);
    client.close();
    return { connected: true, response, error: null };
  } catch (err) {
    client.close();
    return { connected: false, response: null, error: String(err) };
  }
}
