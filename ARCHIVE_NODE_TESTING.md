# Archive Node Testing Plan

This document describes the comprehensive testing strategy for the CKB archive node feature, including test data, test cases, and recommended test frameworks.

## Table of Contents

1. [Overview](#overview)
2. [Test Framework Recommendation](#test-framework-recommendation)
3. [Mainnet Test Data](#mainnet-test-data)
4. [Test Categories](#test-categories)
5. [Mainnet Testing](#mainnet-testing)
6. [Devnet Testing](#devnet-testing)
7. [Test Implementation](#test-implementation)

---

## Overview

The archive node feature enables historical cell state queries at specific block heights using the `set_block_height` RPC method in HTTP batch requests. Testing must verify:

1. **Bug #1 Fix:** Consumed cells correctly show as "unknown" without `set_block_height` (per v0.36.0 deprecation of "dead" status).
2. **Historical Queries:** Cells show correct state at any past block height.
3. **Bug #5 Fix:** Rich Indexer historical queries ignore mempool state.
4. **Bug #8 Fix:** TCP/WebSocket connections return appropriate error for `set_block_height`.
5. **Regression:** Existing functionality continues to work correctly.

---

## Test Framework Recommendation

### Primary: TypeScript with Vitest

We recommend **TypeScript with Vitest** for archive node testing because:

| Advantage | Description |
|-----------|-------------|
| Modern async/await | Clean handling of RPC calls |
| Native JSON | No serialization boilerplate |
| WebSocket support | Easy Bug #8 testing via `ws` package |
| Fast execution | Vitest runs tests in parallel |
| Type safety | Catch errors at compile time |
| Great DX | Watch mode, inline snapshots, clear output |

### Alternative: Rust with tokio

The existing CKB integration tests use Rust. For devnet testing that requires node spawning, extending the existing Rust framework may be preferable.

### Setup

```bash
# Create test directory
mkdir -p test/archive-node
cd test/archive-node

# Initialize project
npm init -y
npm install -D typescript vitest @types/node
npm install ws @types/ws

# Create tsconfig.json
cat > tsconfig.json << 'EOF'
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Node",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "outDir": "dist"
  },
  "include": ["src/**/*"]
}
EOF
```

---

## Mainnet Test Data

The following cells have been verified on mainnet and can be used for testing historical queries.

### Test Cell #1: Recent Short-Lived Cell

| Field | Value |
|-------|-------|
| tx_hash | `0x82f18d6dd30acd5aaf74737852cb020a38beaa481d21013344f597a2f5c4e7d9` |
| index | `0x0` |
| Created at | Block 18,013,850 (`0x112de9a`) |
| Consumed at | Block 18,013,852 (`0x112de9c`) |
| Lifespan | 2 blocks |
| Capacity | 318 CKB |
| Lock code_hash | `0xa4398768d87bd17aea1361edc3accd6a0117774dc4ebc813bfa173e8ac0d086d` |
| Lock hash_type | `type` |
| Lock args | `0x0075c62406c6b180d8ffe96400d7f08e6e89d186dc00` |

**Test scenarios:**
- Query at height `0x112de99` (18,013,849): Cell should be **unknown** (not created yet).
- Query at height `0x112de9a` (18,013,850): Cell should be **live**.
- Query at height `0x112de9b` (18,013,851): Cell should be **live**.
- Query at height `0x112de9c` (18,013,852): Cell should be **unknown** (consumed in this block).
- Query without `set_block_height`: Cell should be **unknown** (current state).

### Test Cell #2: Older Cell

| Field | Value |
|-------|-------|
| tx_hash | `0x61f7c56c7d84384e5ed31af1bc2aff16c678e1582dffa2246839d9b98ea8f53c` |
| index | `0x1` |
| Created at | Block 9,999,990 (`0x989676`) |
| Consumed at | Block 10,000,000 (`0x989680`) |
| Lifespan | 10 blocks |

**Test scenarios:**
- Query at height `0x989675`: Cell should be **unknown**.
- Query at height `0x989676`: Cell should be **live**.
- Query at height `0x98967f`: Cell should be **live**.
- Query at height `0x989680`: Cell should be **unknown**.

### Test Cell #3: Mid-Range Cell

| Field | Value |
|-------|-------|
| tx_hash | `0x588ff6a4d67160b5bad0453e8a405d830f7d90832a840bef79ef3795b3802f98` |
| index | `0x2` |
| Created at | Block 4,999,996 (`0x4c4b3c`) |
| Consumed at | Block 5,000,000 (`0x4c4b40`) |
| Lifespan | 4 blocks |

### System Cell (Always Live)

| Field | Value |
|-------|-------|
| tx_hash | `0x71a7ba8fc96349fea0ed3a5c47992e3b4084b031a42264a018e0072e8172e46c` |
| index | `0x0` |
| Description | SECP256K1 code cell from genesis |
| Status | Always live (never consumed) |

**Test scenarios:**
- Query at any height after genesis: Cell should be **live**.
- Useful for verifying that always-live cells work correctly.

---

## Test Categories

### Category 1: Prerequisites

Verify the test environment is correctly configured.

| Test | Description | Expected |
|------|-------------|----------|
| Node responding | `ping` RPC returns "pong" | Pass |
| Archive mode enabled | Check store config | `archive_enable = true` |
| Tip height | `get_tip_block_number` | Returns valid hex |
| Rich Indexer enabled | Check RPC modules | RichIndexer in list |
| WebSocket enabled | Connect to WS port | Connection established |

### Category 2: Bug #1 - Lifecycle Check (CRITICAL)

Verify consumed cells show as "unknown" without `set_block_height` (per v0.36.0 deprecation of "dead" status).

| Test | Method | Input | Expected |
|------|--------|-------|----------|
| Consumed cell status | `get_live_cell` | Test Cell #1 | `status: "unknown"` |
| Consumed cell from history | `get_live_cell` | Test Cell #2 | `status: "unknown"` |

### Category 3: Historical Queries

Verify `set_block_height` returns correct historical state.

| Test | Height | Cell | Expected Status |
|------|--------|------|-----------------|
| Before creation | `0x112de99` | Cell #1 | `unknown` |
| At creation | `0x112de9a` | Cell #1 | `live` |
| While live | `0x112de9b` | Cell #1 | `live` |
| At consumption | `0x112de9c` | Cell #1 | `unknown` |
| System cell at height 1000 | `0x3e8` | System cell | `live` |

### Category 4: Rich Indexer

Verify Rich Indexer archive mode functionality.

| Test | Method | Description | Expected |
|------|--------|-------------|----------|
| get_cells historical | `get_cells` | Query with lock script at past height | Returns cells live at that height |
| get_cells_capacity historical | `get_cells_capacity` | Query capacity at past height | Returns correct capacity sum |
| get_transactions historical | `get_transactions` | Query transactions at past height | Returns relevant transactions |

### Category 5: Error Handling

Verify proper error responses for invalid usage.

| Test | Scenario | Expected Error |
|------|----------|----------------|
| Height exceeds tip | `set_block_height` with future block | "Block height X exceeds current tip Y" |
| Not first in batch | `set_block_height` at position 1 | "must be at position 0" |
| Multiple set_block_height | Two calls in batch | "can only appear once" |
| Standalone call | Single `set_block_height` (not batch) | "only supported...in an HTTP batch request" |
| Non-archive node | Call on pruning node | "Archive mode is not enabled" |

### Category 6: Bug #8 - TCP/WebSocket Error

Verify TCP/WebSocket connections reject `set_block_height`.

| Test | Transport | Expected |
|------|-----------|----------|
| WebSocket single call | WS | Error: "only supported...in an HTTP batch request" |
| WebSocket batch call | WS | Error: "only supported...in an HTTP batch request" |
| TCP single call | TCP | Error: "only supported...in an HTTP batch request" |

### Category 7: Smoke Tests (Regression)

Verify existing functionality still works.

| Test | Method | Expected |
|------|--------|----------|
| Get tip header | `get_tip_header` | Returns valid header |
| Get block by number | `get_block_by_number` | Returns block |
| Get blockchain info | `get_blockchain_info` | Returns chain info |
| Get transaction | `get_transaction` | Returns transaction |
| Submit transaction | `send_transaction` | Accepts valid tx |

---

## Mainnet Testing

### Prerequisites

1. Archive node running with mainnet data on `localhost:8114`.
2. WebSocket enabled on `localhost:28114`.
3. Archive mode enabled in `ckb.toml`:
   ```toml
   [store]
   archive_enable = true
   ```
4. Rich Indexer enabled:
   ```toml
   [rpc]
   modules = ["...", "RichIndexer"]
   ```

### Running Tests

```bash
cd test/archive-node
npm test
```

### Manual Verification

```bash
# Test Bug #1: Consumed cell should show as unknown (per v0.36.0 deprecation)
curl -X POST http://127.0.0.1:8114 -H 'Content-Type: application/json' -d '{
  "id": 1,
  "jsonrpc": "2.0",
  "method": "get_live_cell",
  "params": [
    {"tx_hash": "0x82f18d6dd30acd5aaf74737852cb020a38beaa481d21013344f597a2f5c4e7d9", "index": "0x0"},
    true
  ]
}'
# Expected: {"result":{"status":"unknown",...}

# Test historical query: Cell should be live at height 0x112de9b
curl -X POST http://127.0.0.1:8114 -H 'Content-Type: application/json' -d '[
  {"id": 1, "jsonrpc": "2.0", "method": "set_block_height", "params": ["0x112de9b"]},
  {"id": 2, "jsonrpc": "2.0", "method": "get_live_cell", "params": [
    {"tx_hash": "0x82f18d6dd30acd5aaf74737852cb020a38beaa481d21013344f597a2f5c4e7d9", "index": "0x0"},
    true
  ]}
]'
# Expected: First result true, second result status="live"

# Test Bug #8: WebSocket should reject set_block_height
# Use wscat or similar:
# wscat -c ws://127.0.0.1:28114
# > {"id":1,"jsonrpc":"2.0","method":"set_block_height","params":["0x100"]}
# Expected: Error response
```

---

## Devnet Testing

### Approach

For devnet testing, we have two options:

#### Option A: Extend Existing Integration Tests (Recommended)

The CKB source already has a comprehensive integration test framework in `test/`. We can add archive-specific specs.

**Location:** `test/src/specs/rpc/archive_mode.rs`

```rust
use crate::{Node, Spec};

pub struct ArchiveNodeGetLiveCell;

impl Spec for ArchiveNodeGetLiveCell {
    fn run(&self, nodes: &mut Vec<Node>) {
        let node = &nodes[0];

        // Mine some blocks
        node.mine(10);

        // Create a transaction that spends a cell
        // ... setup code ...

        // Verify consumed cell shows as unknown (per v0.36.0 deprecation)
        let cell = node.rpc_client().get_live_cell(out_point, true);
        assert_eq!(cell.status, "unknown");

        // Verify historical query shows it as live
        // ... batch request with set_block_height ...
    }

    fn modify_app_config(&self, config: &mut ckb_app_config::CKBAppConfig) {
        config.store.archive_enable = true;
    }
}
```

**Run:**
```bash
cargo run --bin ckb-test -- --bin target/release/ckb ArchiveNodeGetLiveCell
```

#### Option B: Standalone TypeScript Tests with Devnet

Start a local devnet and run TypeScript tests against it.

**Setup:**
```bash
# Initialize devnet
ckb init --chain dev --ba-arg 0x...

# Edit ckb.toml to enable archive mode
# [store]
# archive_enable = true

# Start node
ckb run

# Run tests
cd test/archive-node
CKB_RPC_URL=http://127.0.0.1:8114 npm test
```

### Devnet Test Scenarios

| Test | Description | Steps |
|------|-------------|-------|
| Cell lifecycle | Create and consume a cell, verify states | 1. Mine blocks 2. Send tx creating cell 3. Mine 4. Send tx consuming cell 5. Mine 6. Query at various heights |
| Fork handling | Verify archive handles reorgs | 1. Create fork scenario 2. Verify lifecycle data updates correctly |
| Migration | Test pruning→archive migration | 1. Run node in pruning mode 2. Stop 3. Migrate 4. Verify historical data |

---

## Test Implementation

### TypeScript Test Structure

```
test/archive-node/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── src/
│   ├── rpc-client.ts      # RPC client wrapper
│   ├── ws-client.ts       # WebSocket client
│   ├── test-data.ts       # Mainnet test cell data
│   └── tests/
│       ├── prerequisites.test.ts
│       ├── lifecycle.test.ts
│       ├── historical.test.ts
│       ├── rich-indexer.test.ts
│       ├── error-handling.test.ts
│       ├── websocket.test.ts
│       └── smoke.test.ts
```

### Example Test File

```typescript
// src/tests/lifecycle.test.ts
import { describe, it, expect, beforeAll } from 'vitest';
import { RpcClient } from '../rpc-client';
import { TEST_CELLS } from '../test-data';

describe('Bug #1: Lifecycle Check', () => {
  let rpc: RpcClient;

  beforeAll(() => {
    rpc = new RpcClient(process.env.CKB_RPC_URL || 'http://127.0.0.1:8114');
  });

  it('consumed cell should show as unknown without set_block_height', async () => {
    const cell = await rpc.getLiveCell(TEST_CELLS.RECENT.outPoint, true);
    expect(cell.status).toBe('unknown');
  });

  it('consumed cell from history should show as unknown', async () => {
    const cell = await rpc.getLiveCell(TEST_CELLS.OLDER.outPoint, true);
    expect(cell.status).toBe('unknown');
  });
});
```

### RPC Client Implementation

```typescript
// src/rpc-client.ts
export class RpcClient {
  constructor(private url: string) {}

  async call<T>(method: string, params: unknown[] = []): Promise<T> {
    const response = await fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
    });
    const json = await response.json();
    if (json.error) throw new Error(json.error.message);
    return json.result;
  }

  async batchCall(calls: Array<{ method: string; params: unknown[] }>): Promise<unknown[]> {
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

  async getLiveCell(outPoint: OutPoint, withData: boolean): Promise<CellWithStatus> {
    return this.call('get_live_cell', [outPoint, withData]);
  }

  async getLiveCellAtHeight(outPoint: OutPoint, withData: boolean, height: string): Promise<CellWithStatus> {
    const results = await this.batchCall([
      { method: 'set_block_height', params: [height] },
      { method: 'get_live_cell', params: [outPoint, withData] },
    ]);
    return (results as any[])[1].result;
  }
}
```

---

## Bug #5 Testing Note

**Bug #5 (Rich Indexer pool filtering)** requires pending mempool transactions that consume cells being queried. This is difficult to reproduce reliably on mainnet.

**Recommended approach:**
1. Test on devnet where you control transaction submission.
2. Steps:
   - Create a cell.
   - Mine blocks to confirm.
   - Submit a transaction consuming the cell (don't mine yet).
   - Query historical state - should NOT be affected by pending tx.
   - Query current state - SHOULD show cell as consumed in pool.

---

## Test Implementation Status

The test suite is implemented in `test/archive-node/`. To get current test counts:

```bash
cd test/archive-node && npm test
```

Test files: `01-prerequisites`, `02-lifecycle`, `03-historical`, `04-error-handling`, `05-websocket`, `06-smoke`, `07-rich-indexer`, `08-historical-tx-block`, `09-edge-cases`, `10-archive-module`, `11-count-methods`.

### Lessons Learned During Testing

#### "dead" vs "unknown" Status Clarification

**Initial Assumption:** Consumed cells should return `status: "dead"`.

**Correct Behavior:** Per CKB v0.36.0 deprecation, consumed cells return `status: "unknown"`. The RPC layer only distinguishes between "live" (cell exists and unspent) and "unknown" (all other cases including consumed, not yet created, or never existed).

**Resolution:** Updated all test expectations and documentation to use "unknown" for consumed cells. See `ARCHIVE_NODE_DESIGN.md` section "CellStatus Dead Deprecation Compliance" for full rationale.

---

## Running the Full Test Suite

```bash
# Install dependencies
cd test/archive-node
npm install

# Run all tests
npm test

# Run specific test file
npm test -- src/tests/03-historical.test.ts

# Run with watch mode
npm run test:watch

# Environment variables
CKB_RPC_URL=http://127.0.0.1:8114 CKB_WS_URL=ws://127.0.0.1:28114 npm test
```

### Test Output Example

```
 ✓ src/tests/01-prerequisites.test.ts
 ✓ src/tests/02-lifecycle.test.ts
 ✓ src/tests/03-historical.test.ts
 ...
 ✓ src/tests/11-count-methods.test.ts

 Test Files  11 passed (11)
      Tests  ~200 passed
```

Note: Actual test counts change as tests are added. Run `npm test` for current numbers.

---

## Appendix: Test Data Collection Script

Use this script to collect fresh test data from mainnet:

```python
#!/usr/bin/env python3
"""Collect archive node test data from mainnet."""
import json
import urllib.request

def rpc_call(url, method, params):
    data = json.dumps({"id": 1, "jsonrpc": "2.0", "method": method, "params": params}).encode()
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read())["result"]

def find_consumed_cell(url, block_number):
    """Find a consumed cell in a given block."""
    block = rpc_call(url, "get_block_by_number", [hex(block_number)])
    for tx in block["transactions"][1:]:  # Skip cellbase
        if tx.get("inputs"):
            inp = tx["inputs"][0]["previous_output"]
            prev_tx = rpc_call(url, "get_transaction", [inp["tx_hash"]])
            if prev_tx.get("tx_status", {}).get("block_number"):
                created = int(prev_tx["tx_status"]["block_number"], 16)
                return {
                    "tx_hash": inp["tx_hash"],
                    "index": inp["index"],
                    "created_at": created,
                    "consumed_at": block_number,
                }
    return None

if __name__ == "__main__":
    url = "http://127.0.0.1:8114"
    tip = int(rpc_call(url, "get_tip_block_number", []), 16)

    # Find recent consumed cell
    for offset in range(0, 100):
        cell = find_consumed_cell(url, tip - offset)
        if cell:
            print(f"Recent cell: {json.dumps(cell, indent=2)}")
            break
```
