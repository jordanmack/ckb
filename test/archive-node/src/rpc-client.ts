/**
 * CKB JSON-RPC client for archive node testing.
 */

export interface OutPoint {
  tx_hash: string;
  index: string;
}

export interface Script {
  code_hash: string;
  hash_type: string;
  args: string;
}

export interface SearchKey {
  script: Script;
  script_type: 'lock' | 'type';
  script_search_mode?: 'prefix' | 'exact';
  filter?: {
    script?: Script;
    script_len_range?: [string, string];
    output_data?: string;
    output_data_filter_mode?: 'prefix' | 'exact' | 'partial';
    output_data_len_range?: [string, string];
    output_capacity_range?: [string, string];
    block_range?: [string, string];
  };
  with_data?: boolean;
  /** bool, optional default is false, if true the returning objects will be grouped by tx hash */
  group_by_transaction?: boolean;
  /** enum, optional, filter transactions by cell type: 'input' | 'output' */
  io_type?: 'input' | 'output';
}

/** Order for indexer queries. */
export type IndexerOrder = 'asc' | 'desc' | 'natural';

export interface IndexerCell {
  block_number: string;
  out_point: OutPoint;
  output: CellOutput;
  output_data: string | null;
  tx_index: string;
}

export interface GetCellsResult {
  last_cursor: string;
  objects: IndexerCell[];
}

// =============================================================================
// Archive Module Types
// =============================================================================

/**
 * Cell with lifecycle information returned by get_cell_lifecycle.
 */
export interface CellWithLifecycle {
  out_point: OutPoint;
  output: CellOutput;
  output_data: string | null;
  created_block_number: string;
  consumed_block_number: string | null;
  consumed_by_tx: string | null;
}

/**
 * Consumed block range filter with extended semantics.
 *
 * | Value       | Meaning                                    |
 * |-------------|--------------------------------------------|
 * | null        | No filter. All cells regardless of status. |
 * | []          | Never consumed. Live cells only.           |
 * | [A, B]      | Consumed in [A, B). Only consumed cells.   |
 * | [A, null]   | Consumed at >= A. Only consumed cells.     |
 * | [null, B]   | Consumed at < B. Only consumed cells.      |
 * | [A]         | Consumed at >= A OR never consumed.        |
 */
export type ConsumedBlockRange =
  | []
  | [string]
  | [string, string]
  | [string, null]
  | [null, string];

/**
 * Filter for lifecycle-aware cell queries.
 */
export interface LifecycleFilter {
  /** Secondary script filter. */
  script?: Script;
  /** Filter by script length range [min, max). */
  script_len_range?: [string, string];
  /** Filter by output data prefix. */
  output_data?: string;
  /** Output data filter mode. */
  output_data_filter_mode?: 'prefix' | 'exact' | 'partial';
  /** Filter by output data length range [min, max). */
  output_data_len_range?: [string, string];
  /** Filter by output capacity range [min, max). */
  output_capacity_range?: [string, string];
  /** Filter by created block number range [min, max). */
  created_block_range?: [string, string];
  /** Filter by consumed block range. See ConsumedBlockRange for semantics. */
  consumed_block_range?: ConsumedBlockRange;
}

/**
 * Search key for lifecycle-aware cell queries.
 */
export interface LifecycleSearchKey {
  script: Script;
  script_type: 'lock' | 'type';
  script_search_mode?: 'prefix' | 'exact';
  filter?: LifecycleFilter;
  with_data?: boolean;
}

/**
 * Pagination result for lifecycle cell queries.
 */
export interface LifecyclePagination {
  objects: CellWithLifecycle[];
  last_cursor: string;
}

// =============================================================================
// Count Method Response Types
// =============================================================================

/**
 * Result for get_cells_count RPC method.
 */
export interface IndexerCellsCount {
  count: string;
  block_hash: string;
  block_number: string;
}

/**
 * Result for get_transactions_count RPC method.
 */
export interface IndexerTransactionsCount {
  count: string;
  block_hash: string;
  block_number: string;
}

/**
 * Result for count_cells_by_lifecycle RPC method.
 */
export interface CellLifecycleCount {
  live_count: string;
  consumed_count: string;
  total_created: string;
  capacity_live: string;
  capacity_consumed: string;
  block_hash: string;
  block_number: string;
}

/**
 * Result for count_transactions_by_lifecycle RPC method.
 */
export interface TransactionLifecycleCount {
  output_tx_count: string;
  input_tx_count: string;
  total_count: string;
  block_hash: string;
  block_number: string;
}

export interface CellsCapacity {
  capacity: string;
  block_hash: string;
  block_number: string;
}

// =============================================================================
// Lite Method Types
// =============================================================================

/**
 * Simplified search key for lite indexer methods.
 * Only supports exact script matching with no filters.
 */
export interface SearchKeyLite {
  script: Script;
  script_type: 'lock' | 'type';
}

/**
 * Simplified cell result from get_cells_lite.
 */
export interface IndexerCellLite {
  out_point: OutPoint;
  capacity: string;
}

/**
 * Simplified transaction result from get_transactions_lite.
 */
export interface IndexerTxLite {
  tx_hash: string;
  block_number: string;
}

/**
 * Simplified capacity result from get_cells_capacity_lite.
 */
export interface CellsCapacityLite {
  capacity: string;
  cells_count: string;
  block_hash: string;
  block_number: string;
}

export interface CellOutput {
  capacity: string;
  lock: Script;
  type?: Script | null;
}

export interface CellWithStatus {
  cell: {
    data: { content: string; hash: string } | null;
    output: CellOutput;
  } | null;
  status: 'live' | 'dead' | 'unknown';
}

export interface RpcError {
  code: number;
  message: string;
}

export interface RpcResponse<T> {
  jsonrpc: string;
  id: number;
  result?: T;
  error?: RpcError;
}

export class RpcClient {
  private idCounter = 0;

  constructor(private url: string = 'http://127.0.0.1:8114') {}

  /**
   * Make a single RPC call.
   */
  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const id = ++this.idCounter;
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, jsonrpc: '2.0', method, params }),
    });

    const json: RpcResponse<T> = await response.json();

    if (json.error) {
      throw new RpcError(json.error.code, json.error.message);
    }

    return json.result as T;
  }

  /**
   * Make a batch RPC call.
   */
  async batchCall(
    calls: Array<{ method: string; params: unknown[] }>
  ): Promise<RpcResponse<unknown>[]> {
    const batch = calls.map((c, i) => ({
      id: i + 1,
      jsonrpc: '2.0',
      method: c.method,
      params: c.params,
    }));

    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
    });

    return response.json();
  }

  /**
   * Make a batch RPC call and return raw response (may be array or single error).
   */
  async rawBatchCall(
    calls: Array<{ method: string; params: unknown[] }>
  ): Promise<RpcResponse<unknown>> {
    const batch = calls.map((c, i) => ({
      id: i + 1,
      jsonrpc: '2.0',
      method: c.method,
      params: c.params,
    }));

    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(batch),
    });

    return response.json();
  }

  /**
   * Get the current tip block number.
   */
  async getTipBlockNumber(): Promise<string> {
    return this.call<string>('get_tip_block_number');
  }

  /**
   * Get live cell status.
   */
  async getLiveCell(outPoint: OutPoint, withData: boolean): Promise<CellWithStatus> {
    return this.call<CellWithStatus>('get_live_cell', [outPoint, withData]);
  }

  /**
   * Get live cell at a specific block height using set_block_height in a batch.
   */
  async getLiveCellAtHeight(
    outPoint: OutPoint,
    withData: boolean,
    height: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; cellResult: RpcResponse<CellWithStatus> }> {
    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_live_cell', params: [outPoint, withData] },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      cellResult: results[1] as RpcResponse<CellWithStatus>,
    };
  }

  /**
   * Get blockchain info.
   */
  async getBlockchainInfo(): Promise<{
    chain: string;
    epoch: string;
    difficulty: string;
    is_initial_block_download: boolean;
  }> {
    return this.call('get_blockchain_info');
  }

  /**
   * Get tip header.
   */
  async getTipHeader(): Promise<unknown> {
    return this.call('get_tip_header');
  }

  /**
   * Get block by number.
   */
  async getBlockByNumber(blockNumber: string): Promise<unknown> {
    return this.call('get_block_by_number', [blockNumber]);
  }

  /**
   * Get transaction.
   */
  async getTransaction(txHash: string): Promise<unknown> {
    return this.call('get_transaction', [txHash]);
  }

  /**
   * Ping the node.
   */
  async ping(): Promise<string> {
    return this.call<string>('ping');
  }

  /**
   * Test set_block_height error cases.
   */
  async testSetBlockHeightStandalone(height: string): Promise<RpcResponse<boolean>> {
    const id = ++this.idCounter;
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, jsonrpc: '2.0', method: 'set_block_height', params: [height] }),
    });
    return response.json();
  }

  /**
   * Test set_block_height not at position 0.
   */
  async testSetBlockHeightNotFirst(height: string): Promise<RpcResponse<unknown>[]> {
    return this.batchCall([
      { method: 'ping', params: [] },
      { method: 'set_block_height', params: [height] },
    ]);
  }

  /**
   * Test multiple set_block_height calls.
   */
  async testSetBlockHeightMultiple(height1: string, height2: string): Promise<RpcResponse<unknown>[]> {
    return this.batchCall([
      { method: 'set_block_height', params: [height1] },
      { method: 'set_block_height', params: [height2] },
    ]);
  }

  /**
   * Get cells using Rich Indexer.
   */
  async getCells(
    searchKey: SearchKey,
    order: IndexerOrder = 'asc',
    limit: string = '0x64',
    afterCursor?: string
  ): Promise<GetCellsResult> {
    const params: unknown[] = [searchKey, order, limit];
    if (afterCursor) {
      params.push(afterCursor);
    }
    return this.call<GetCellsResult>('get_cells', params);
  }

  /**
   * Get cells at a specific block height using Rich Indexer.
   */
  async getCellsAtHeight(
    searchKey: SearchKey,
    order: IndexerOrder,
    limit: string,
    height: string,
    afterCursor?: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; getCellsResult: RpcResponse<GetCellsResult> }> {
    const getCellsParams: unknown[] = [searchKey, order, limit];
    if (afterCursor) {
      getCellsParams.push(afterCursor);
    }

    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_cells', params: getCellsParams },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      getCellsResult: results[1] as RpcResponse<GetCellsResult>,
    };
  }

  /**
   * Get cells capacity using Rich Indexer.
   */
  async getCellsCapacity(searchKey: SearchKey): Promise<CellsCapacity> {
    return this.call<CellsCapacity>('get_cells_capacity', [searchKey]);
  }

  /**
   * Get cells capacity at a specific block height using Rich Indexer.
   */
  async getCellsCapacityAtHeight(
    searchKey: SearchKey,
    height: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; capacityResult: RpcResponse<CellsCapacity> }> {
    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_cells_capacity', params: [searchKey] },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      capacityResult: results[1] as RpcResponse<CellsCapacity>,
    };
  }

  /**
   * Get indexer tip.
   */
  async getIndexerTip(): Promise<{ block_hash: string; block_number: string }> {
    return this.call('get_indexer_tip');
  }

  /**
   * Get transaction at a specific block height using set_block_height in a batch.
   */
  async getTransactionAtHeight(
    txHash: string,
    height: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; txResult: RpcResponse<unknown> }> {
    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_transaction', params: [txHash] },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      txResult: results[1] as RpcResponse<unknown>,
    };
  }

  /**
   * Get block at a specific height using set_block_height in a batch.
   */
  async getBlockAtHeight(
    blockNumber: string,
    queryHeight: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; blockResult: RpcResponse<unknown> }> {
    const results = await this.batchCall([
      { method: 'set_block_height', params: [queryHeight] },
      { method: 'get_block_by_number', params: [blockNumber] },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      blockResult: results[1] as RpcResponse<unknown>,
    };
  }

  /**
   * Get transactions using Rich Indexer.
   */
  async getTransactions(
    searchKey: SearchKey,
    order: IndexerOrder = 'asc',
    limit: string = '0x64',
    afterCursor?: string
  ): Promise<{ last_cursor: string; objects: Array<{ tx_hash: string; block_number: string; tx_index: string; io_type: string; io_index: string }> }> {
    const params: unknown[] = [searchKey, order, limit];
    if (afterCursor) {
      params.push(afterCursor);
    }
    return this.call('get_transactions', params);
  }

  /**
   * Get transactions at a specific block height using Rich Indexer.
   */
  async getTransactionsAtHeight(
    searchKey: SearchKey,
    order: IndexerOrder,
    limit: string,
    height: string,
    afterCursor?: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; txsResult: RpcResponse<{ last_cursor: string; objects: unknown[] }> }> {
    const params: unknown[] = [searchKey, order, limit];
    if (afterCursor) {
      params.push(afterCursor);
    }

    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_transactions', params },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      txsResult: results[1] as RpcResponse<{ last_cursor: string; objects: unknown[] }>,
    };
  }

  // ===========================================================================
  // Lite Methods (high-performance, PostgreSQL only)
  // ===========================================================================

  /**
   * Get live cells using simplified, high-performance query.
   * Always ascending order. Exact script match only.
   */
  async getCellsLite(
    searchKey: SearchKeyLite,
    limit: string = '0x64',
    afterCursor?: string | null
  ): Promise<{ last_cursor: string; objects: IndexerCellLite[] }> {
    return this.call('get_cells_lite', [searchKey, limit, afterCursor ?? null]);
  }

  /**
   * Get transactions using simplified, high-performance query.
   * Exact script match only. Supports ASC/DESC.
   */
  async getTransactionsLite(
    searchKey: SearchKeyLite,
    order: 'asc' | 'desc' = 'asc',
    limit: string = '0x64',
    afterCursor?: string | null
  ): Promise<{ last_cursor: string; objects: IndexerTxLite[] }> {
    return this.call('get_transactions_lite', [searchKey, order, limit, afterCursor ?? null]);
  }

  /**
   * Get cells capacity using simplified, high-performance query.
   * Exact script match only.
   */
  async getCellsCapacityLite(searchKey: SearchKeyLite): Promise<CellsCapacityLite> {
    return this.call<CellsCapacityLite>('get_cells_capacity_lite', [searchKey]);
  }

  // ===========================================================================
  // Archive Module Methods
  // ===========================================================================

  /**
   * Get lifecycle information for a specific cell.
   * Archive module RPC method.
   */
  async getCellLifecycle(
    outPoint: OutPoint,
    withData: boolean = false
  ): Promise<CellWithLifecycle | null> {
    return this.call<CellWithLifecycle | null>('get_cell_lifecycle', [outPoint, withData]);
  }

  /**
   * Get cells by lifecycle with filtering and pagination.
   * Archive module RPC method.
   */
  async getCellsByLifecycle(
    searchKey: LifecycleSearchKey,
    order: IndexerOrder = 'asc',
    limit: string = '0x64',
    afterCursor?: string
  ): Promise<LifecyclePagination> {
    const params: unknown[] = [searchKey, order, limit];
    if (afterCursor) {
      params.push(afterCursor);
    }
    return this.call<LifecyclePagination>('get_cells_by_lifecycle', params);
  }

  // ===========================================================================
  // Count Methods (Plan A: RichIndexer)
  // ===========================================================================

  /**
   * Get count of live cells matching the search key.
   * Rich Indexer RPC method.
   */
  async getCellsCount(searchKey: SearchKey): Promise<IndexerCellsCount> {
    return this.call<IndexerCellsCount>('get_cells_count', [searchKey]);
  }

  /**
   * Get count of live cells at a specific block height.
   * Rich Indexer RPC method using set_block_height in batch.
   */
  async getCellsCountAtHeight(
    searchKey: SearchKey,
    height: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; countResult: RpcResponse<IndexerCellsCount> }> {
    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_cells_count', params: [searchKey] },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      countResult: results[1] as RpcResponse<IndexerCellsCount>,
    };
  }

  /**
   * Get count of distinct transactions matching the search key.
   * Rich Indexer RPC method.
   */
  async getTransactionsCount(searchKey: SearchKey): Promise<IndexerTransactionsCount> {
    return this.call<IndexerTransactionsCount>('get_transactions_count', [searchKey]);
  }

  /**
   * Get count of distinct transactions at a specific block height.
   * Rich Indexer RPC method using set_block_height in batch.
   */
  async getTransactionsCountAtHeight(
    searchKey: SearchKey,
    height: string
  ): Promise<{ setBlockHeightResult: RpcResponse<boolean>; countResult: RpcResponse<IndexerTransactionsCount> }> {
    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_transactions_count', params: [searchKey] },
    ]);

    return {
      setBlockHeightResult: results[0] as RpcResponse<boolean>,
      countResult: results[1] as RpcResponse<IndexerTransactionsCount>,
    };
  }

  // ===========================================================================
  // Count Methods (Plan B: Archive Module)
  // ===========================================================================

  /**
   * Count cells by lifecycle state (live vs consumed) with capacity totals.
   * Archive module RPC method.
   */
  async countCellsByLifecycle(searchKey: LifecycleSearchKey): Promise<CellLifecycleCount> {
    return this.call<CellLifecycleCount>('count_cells_by_lifecycle', [searchKey]);
  }

  /**
   * Count transactions by their role (output vs input) for cells matching the query.
   * Archive module RPC method.
   */
  async countTransactionsByLifecycle(searchKey: LifecycleSearchKey): Promise<TransactionLifecycleCount> {
    return this.call<TransactionLifecycleCount>('count_transactions_by_lifecycle', [searchKey]);
  }
}

/**
 * Custom RPC error class.
 */
export class RpcError extends Error {
  constructor(
    public code: number,
    message: string
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

/**
 * Get the RPC URL from environment or use default.
 */
export function getRpcUrl(): string {
  return process.env.CKB_RPC_URL || 'http://127.0.0.1:8114';
}

/**
 * Get the WebSocket URL from environment or use default.
 */
export function getWsUrl(): string {
  return process.env.CKB_WS_URL || 'ws://127.0.0.1:28114';
}
