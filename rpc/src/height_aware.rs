//! Method compatibility definitions for `set_block_height` batches.
//!
//! When `set_block_height` is used in a batch request, only compatible methods
//! are allowed. Methods not in the compatible or utility lists will cause the
//! entire batch to fail with an appropriate error message.
//!
//! # Method Categories
//!
//! - **Compatible**: Height-aware methods that query historical state.
//! - **Utility**: Stateless methods always allowed (e.g., `ping`).
//! - **Deferred**: Could be height-aware but not yet implemented.
//! - **Incompatible**: All other methods (writes, current-state queries, etc.).
//!
//! # Design Decision
//!
//! We use an explicit whitelist rather than allowing all methods silently because:
//! 1. Methods that don't check `get_query_height()` would silently ignore the
//!    height context, leading to confusing behavior.
//! 2. Explicit errors help users understand which methods support historical queries.
//! 3. The deferred category provides a clear upgrade path for future enhancements.

/// Result of checking a method's compatibility with `set_block_height`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum MethodCompatibility {
    /// Method is fully compatible with `set_block_height`.
    /// These methods check `get_query_height()` and return historical state.
    Compatible,

    /// Method is a stateless utility (e.g., `ping`).
    /// Always allowed but not listed as a "compatible" method in error messages.
    Utility,

    /// Method could support `set_block_height` but is not yet implemented.
    /// Returns a specific error message indicating future support.
    Deferred,

    /// Method is fundamentally incompatible with `set_block_height`.
    /// Examples: write operations, current-state queries, node management.
    Incompatible,
}

/// Methods that are fully compatible with `set_block_height`.
///
/// These methods check `get_query_height()` in their implementation and
/// return state as of the specified block height.
const COMPATIBLE_METHODS: &[&str] = &[
    // Chain module - historical queries.
    "get_live_cell",
    "get_transaction",
    "get_block",
    "get_block_by_number",
    // Rich Indexer module - historical queries.
    // Note: Regular Indexer is disabled when archive mode is enabled,
    // so these method names only resolve to Rich Indexer implementations.
    "get_cells",
    "get_transactions",
    "get_cells_capacity",
    "get_cells_count",
    "get_transactions_count",
    // The trigger method itself.
    "set_block_height",
];

/// Stateless utility methods that are always allowed.
///
/// These methods don't query chain state, so they work fine in any context.
/// They are not listed in the "compatible methods" error message since they
/// are not height-aware - they simply have no state dependency.
const UTILITY_METHODS: &[&str] = &["ping"];

/// Methods that could support `set_block_height` but are deferred.
///
/// These methods query chain state that varies by height, but the
/// height-aware implementation is not yet complete. Users receive a
/// specific error message indicating this is a known limitation.
const DEFERRED_METHODS: &[&str] = &[
    // Chain module - could be height-aware.
    "get_header",
    "get_header_by_number",
    "get_block_hash",
    "get_epoch_by_number",
    "get_block_economic_state",
    "get_block_filter",
    "get_block_median_time",
    "get_transaction_proof",
    "get_transaction_and_witness_proof",
    // Experiment module - could be height-aware.
    "calculate_dao_maximum_withdraw",
];

// Note: Archive module methods (get_cell_lifecycle, get_cells_by_lifecycle,
// count_cells_by_lifecycle, count_transactions_by_lifecycle) are intentionally
// not listed in any category. They return complete lifecycle data spanning all
// historical states, so set_block_height filtering is not applicable.

/// Check a method's compatibility with `set_block_height`.
///
/// Returns the compatibility category for the given method name.
pub(crate) fn check_compatibility(method: &str) -> MethodCompatibility {
    if COMPATIBLE_METHODS.contains(&method) {
        MethodCompatibility::Compatible
    } else if UTILITY_METHODS.contains(&method) {
        MethodCompatibility::Utility
    } else if DEFERRED_METHODS.contains(&method) {
        MethodCompatibility::Deferred
    } else {
        MethodCompatibility::Incompatible
    }
}

/// Get a comma-separated list of compatible methods for error messages.
///
/// This excludes `set_block_height` itself since it's the trigger, not a
/// query method. It also excludes utility methods since they're not
/// height-aware, just stateless.
pub(crate) fn compatible_methods_list() -> &'static str {
    "get_live_cell, get_transaction, get_block, get_block_by_number, \
     get_cells, get_transactions, get_cells_capacity, get_cells_count, \
     get_transactions_count"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compatible_methods() {
        assert_eq!(
            check_compatibility("get_live_cell"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_transaction"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_block"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_block_by_number"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_cells"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_transactions"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_cells_capacity"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_cells_count"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("get_transactions_count"),
            MethodCompatibility::Compatible
        );
        assert_eq!(
            check_compatibility("set_block_height"),
            MethodCompatibility::Compatible
        );
    }

    #[test]
    fn test_utility_methods() {
        assert_eq!(check_compatibility("ping"), MethodCompatibility::Utility);
    }

    #[test]
    fn test_deferred_methods() {
        assert_eq!(
            check_compatibility("get_header"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_header_by_number"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_block_hash"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_epoch_by_number"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_block_economic_state"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_block_filter"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_block_median_time"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_transaction_proof"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("get_transaction_and_witness_proof"),
            MethodCompatibility::Deferred
        );
        assert_eq!(
            check_compatibility("calculate_dao_maximum_withdraw"),
            MethodCompatibility::Deferred
        );
    }

    #[test]
    fn test_incompatible_methods() {
        // Write operations.
        assert_eq!(
            check_compatibility("send_transaction"),
            MethodCompatibility::Incompatible
        );
        assert_eq!(
            check_compatibility("submit_block"),
            MethodCompatibility::Incompatible
        );

        // Current-state queries.
        assert_eq!(
            check_compatibility("get_tip_block_number"),
            MethodCompatibility::Incompatible
        );
        assert_eq!(
            check_compatibility("get_tip_header"),
            MethodCompatibility::Incompatible
        );
        assert_eq!(
            check_compatibility("get_blockchain_info"),
            MethodCompatibility::Incompatible
        );
        assert_eq!(
            check_compatibility("get_indexer_tip"),
            MethodCompatibility::Incompatible
        );

        // Node management.
        assert_eq!(
            check_compatibility("get_peers"),
            MethodCompatibility::Incompatible
        );
        assert_eq!(
            check_compatibility("local_node_info"),
            MethodCompatibility::Incompatible
        );

        // Pool operations.
        assert_eq!(
            check_compatibility("tx_pool_info"),
            MethodCompatibility::Incompatible
        );

        // Unknown method.
        assert_eq!(
            check_compatibility("nonexistent_method"),
            MethodCompatibility::Incompatible
        );
    }

    #[test]
    fn test_compatible_methods_list_format() {
        let list = compatible_methods_list();

        // Should contain all compatible methods except set_block_height.
        assert!(list.contains("get_live_cell"));
        assert!(list.contains("get_transaction"));
        assert!(list.contains("get_block"));
        assert!(list.contains("get_block_by_number"));
        assert!(list.contains("get_cells"));
        assert!(list.contains("get_transactions"));
        assert!(list.contains("get_cells_capacity"));

        // Should not contain set_block_height (it's the trigger, not a query).
        assert!(!list.contains("set_block_height"));

        // Should not contain utility methods.
        assert!(!list.contains("ping"));
    }
}
