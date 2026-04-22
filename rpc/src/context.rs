//! Historical query height context for archive node queries.
//!
//! This module provides task-local storage for passing block height context
//! to RPC methods without modifying their signatures.

use ckb_types::core::BlockNumber;
use tokio::task_local;

task_local! {
    /// Historical query height context for archive node queries.
    ///
    /// When set via `set_block_height` in a batch request, all height-aware
    /// RPC methods within that batch will query state at this height.
    ///
    /// None = query current state (default behavior)
    /// Some(height) = query historical state at specified block height
    pub static QUERY_HEIGHT: Option<BlockNumber>;
}

/// Execute an async function with query height context.
///
/// This wraps async execution to ensure the height is available via
/// `QUERY_HEIGHT.try_with()` for the duration of the async task.
pub async fn with_query_height<F, T>(height: Option<BlockNumber>, f: F) -> T
where
    F: std::future::Future<Output = T>,
{
    QUERY_HEIGHT.scope(height, f).await
}

/// Get the current query height context.
///
/// Returns `Some(height)` if `set_block_height` was called in the current batch,
/// otherwise returns `None` for current state queries.
pub fn get_query_height() -> Option<BlockNumber> {
    QUERY_HEIGHT.try_with(|h| *h).ok().flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn test_query_height_none_by_default() {
        assert_eq!(get_query_height(), None);
    }

    #[tokio::test]
    async fn test_query_height_with_context() {
        let result = with_query_height(Some(12345), async {
            get_query_height()
        })
        .await;
        assert_eq!(result, Some(12345));
    }

    #[tokio::test]
    async fn test_query_height_isolation() {
        // Outside context should be None.
        assert_eq!(get_query_height(), None);

        // Inside context should have the value.
        let result = with_query_height(Some(100), async {
            get_query_height()
        })
        .await;
        assert_eq!(result, Some(100));

        // After context should be None again.
        assert_eq!(get_query_height(), None);
    }
}
