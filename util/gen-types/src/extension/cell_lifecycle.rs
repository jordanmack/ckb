//! Extension methods for CellLifecycle in archive mode.

use crate::generated::packed::CellLifecycle;
use crate::prelude::*;

/// Extension trait for CellLifecycle archive mode operations.
pub trait CellLifecycleExt {
    /// Returns true if the cell was live at the given block height.
    ///
    /// A cell is live at height H if: created_at <= H < consumed_at
    fn was_live_at(&self, height: u64) -> bool;

    /// Returns true if the cell is currently live (never consumed).
    fn is_live(&self) -> bool;

    /// Returns true if the cell has been consumed.
    fn is_consumed(&self) -> bool;
}

impl CellLifecycleExt for CellLifecycle {
    fn was_live_at(&self, height: u64) -> bool {
        let created_at: u64 = self.created_at_height().unpack();
        let consumed_at: u64 = self.consumed_at_height().unpack();
        created_at <= height && (consumed_at == u64::MAX || height < consumed_at)
    }

    fn is_live(&self) -> bool {
        let consumed_at: u64 = self.consumed_at_height().unpack();
        consumed_at == u64::MAX
    }

    fn is_consumed(&self) -> bool {
        !self.is_live()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::generated::packed::CellLifecycleBuilder;

    fn build_lifecycle(created_at: u64, consumed_at: u64) -> CellLifecycle {
        use crate::generated::packed::Uint64;
        CellLifecycleBuilder::default()
            .created_at_height(Pack::<Uint64>::pack(&created_at))
            .consumed_at_height(Pack::<Uint64>::pack(&consumed_at))
            .build()
    }

    #[test]
    fn test_was_live_at_before_creation() {
        let lifecycle = build_lifecycle(100, u64::MAX);
        assert!(!lifecycle.was_live_at(99));
    }

    #[test]
    fn test_was_live_at_creation_block() {
        let lifecycle = build_lifecycle(100, u64::MAX);
        assert!(lifecycle.was_live_at(100));
    }

    #[test]
    fn test_was_live_at_after_creation_before_consumption() {
        let lifecycle = build_lifecycle(100, 200);
        assert!(lifecycle.was_live_at(150));
    }

    #[test]
    fn test_was_live_at_consumption_block() {
        let lifecycle = build_lifecycle(100, 200);
        // At block 200, cell is consumed, so not live.
        assert!(!lifecycle.was_live_at(200));
    }

    #[test]
    fn test_was_live_at_after_consumption() {
        let lifecycle = build_lifecycle(100, 200);
        assert!(!lifecycle.was_live_at(250));
    }

    #[test]
    fn test_is_live_never_consumed() {
        let lifecycle = build_lifecycle(100, u64::MAX);
        assert!(lifecycle.is_live());
        assert!(!lifecycle.is_consumed());
    }

    #[test]
    fn test_is_consumed() {
        let lifecycle = build_lifecycle(100, 200);
        assert!(!lifecycle.is_live());
        assert!(lifecycle.is_consumed());
    }
}
