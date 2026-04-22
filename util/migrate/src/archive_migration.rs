//! Archive mode migration infrastructure.
//!
//! This module handles converting between pruning and archive node modes.
//! Unlike schema migrations which are version-based, archive migrations
//! convert the operational mode of the database.

use ckb_app_config::StoreConfig;
use ckb_db::{ReadOnlyDB, RocksDB};
use ckb_db_schema::{
    COLUMN_CELL, COLUMN_CELL_DATA, COLUMN_CELL_DATA_HASH, COLUMN_CELL_LIFECYCLE, COLUMNS,
    META_ARCHIVE_MODE_KEY, META_MIGRATION_STATUS_KEY,
};
use ckb_error::{Error, InternalErrorKind};
use ckb_logger::{error, info, warn};
use ckb_store::{ChainDB, ChainStore, Freezer, StoreWriteBatch};
use ckb_types::{
    core::{BlockNumber, BlockView},
    packed,
    prelude::*,
};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

/// Checkpoint interval in blocks for migration progress.
const CHECKPOINT_INTERVAL: u64 = 1000;

/// Migration direction.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MigrationDirection {
    /// Convert from pruning mode to archive mode.
    ToArchive,
    /// Convert from archive mode to pruning mode.
    ToPruning,
}

/// Migration status stored in the database.
#[derive(Debug, Clone)]
pub struct MigrationStatus {
    /// Direction of the migration.
    pub direction: MigrationDirection,
    /// Last completed block number (checkpoint).
    pub last_block: BlockNumber,
    /// Total blocks to process.
    pub total_blocks: BlockNumber,
    /// Whether migration is complete.
    pub complete: bool,
}

impl MigrationStatus {
    /// Serialize status to bytes for storage.
    pub fn to_bytes(&self) -> Vec<u8> {
        let mut bytes = Vec::with_capacity(26);
        // Version byte.
        bytes.push(1);
        // Direction: 0 = ToArchive, 1 = ToPruning.
        bytes.push(match self.direction {
            MigrationDirection::ToArchive => 0,
            MigrationDirection::ToPruning => 1,
        });
        // Last block (8 bytes, little endian).
        bytes.extend_from_slice(&self.last_block.to_le_bytes());
        // Total blocks (8 bytes, little endian).
        bytes.extend_from_slice(&self.total_blocks.to_le_bytes());
        // Complete flag.
        bytes.push(if self.complete { 1 } else { 0 });
        bytes
    }

    /// Deserialize status from bytes.
    pub fn from_bytes(bytes: &[u8]) -> Option<Self> {
        if bytes.len() < 19 {
            return None;
        }
        let version = bytes[0];
        if version != 1 {
            return None;
        }
        let direction = match bytes[1] {
            0 => MigrationDirection::ToArchive,
            1 => MigrationDirection::ToPruning,
            _ => return None,
        };
        let last_block = u64::from_le_bytes(bytes[2..10].try_into().ok()?);
        let total_blocks = u64::from_le_bytes(bytes[10..18].try_into().ok()?);
        let complete = bytes[18] != 0;

        Some(MigrationStatus {
            direction,
            last_block,
            total_blocks,
            complete,
        })
    }
}

/// Create an internal database error.
fn internal_error<S: std::fmt::Display>(reason: S) -> Error {
    InternalErrorKind::Database.other(reason).into()
}

/// Archive migration runner.
pub struct ArchiveMigration {
    db_path: PathBuf,
    /// Path to the freezer (ancient) directory.
    ancient_path: Option<PathBuf>,
    /// Store configuration (includes freezer_enable, archive_enable).
    store_config: StoreConfig,
    /// Path to the regular indexer store (RocksDB).
    indexer_store_path: Option<PathBuf>,
    /// Path to the rich indexer store (SQLite).
    rich_indexer_store_path: Option<PathBuf>,
    stop_signal: Arc<AtomicBool>,
}

impl ArchiveMigration {
    /// Create a new archive migration runner.
    pub fn new<P: AsRef<Path>>(db_path: P, store_config: StoreConfig) -> Self {
        Self {
            db_path: db_path.as_ref().to_path_buf(),
            ancient_path: None,
            store_config,
            indexer_store_path: None,
            rich_indexer_store_path: None,
            stop_signal: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Set the ancient (freezer) path for accessing frozen block data.
    ///
    /// When blocks are frozen, their bodies are moved to the ancient directory.
    /// This path is required to read frozen block data during migration.
    pub fn with_ancient_path<P: AsRef<Path>>(mut self, ancient_path: Option<P>) -> Self {
        self.ancient_path = ancient_path.map(|p| p.as_ref().to_path_buf());
        self
    }

    /// Set the indexer store paths for cleanup during migration.
    ///
    /// When archive mode changes, the indexer databases must be deleted and rebuilt
    /// because the regular indexer uses different key prefixes for consumed cells
    /// in archive vs pruning mode. The databases will be automatically rebuilt
    /// when the node restarts.
    pub fn with_indexer_paths<P1: AsRef<Path>, P2: AsRef<Path>>(
        mut self,
        indexer_store: Option<P1>,
        rich_indexer_store: Option<P2>,
    ) -> Self {
        self.indexer_store_path = indexer_store.map(|p| p.as_ref().to_path_buf());
        self.rich_indexer_store_path = rich_indexer_store.map(|p| p.as_ref().to_path_buf());
        self
    }

    /// Get a clone of the stop signal for Ctrl+C handling.
    pub fn stop_signal(&self) -> Arc<AtomicBool> {
        Arc::clone(&self.stop_signal)
    }

    /// Request graceful stop of migration.
    pub fn request_stop(&self) {
        self.stop_signal.store(true, Ordering::SeqCst);
    }

    /// Check if stop was requested.
    fn should_stop(&self) -> bool {
        self.stop_signal.load(Ordering::SeqCst)
    }

    /// Open the ChainDB with optional freezer support.
    ///
    /// If `freezer_enable` is true in the config and `ancient_path` is provided,
    /// the freezer will be opened to provide transparent access to frozen blocks.
    fn open_store(&self) -> Result<ChainDB, Error> {
        let db = RocksDB::open_in(&self.db_path, COLUMNS);

        if self.store_config.freezer_enable {
            if let Some(ref ancient_path) = self.ancient_path {
                if ancient_path.exists() {
                    info!(
                        "Opening freezer at {} for migration",
                        ancient_path.display()
                    );
                    let freezer = Freezer::open(ancient_path.clone())
                        .map_err(|e| internal_error(format!("Failed to open freezer: {}", e)))?;
                    return Ok(ChainDB::new_with_freezer(
                        db,
                        freezer,
                        self.store_config.clone(),
                    ));
                }
            }
        }

        Ok(ChainDB::new(db, self.store_config.clone()))
    }

    /// Get the current archive mode state from the database.
    pub fn get_current_mode(&self) -> Result<Option<bool>, Error> {
        // Open with "default" CF to match store's get_archive_mode_state().
        let db = ReadOnlyDB::open_cf(&self.db_path, vec!["default"])?;

        match db {
            Some(db) => {
                let result = db.get_pinned_default(META_ARCHIVE_MODE_KEY)?;
                match result {
                    Some(bytes) if !bytes.is_empty() => Ok(Some(bytes[0] != 0)),
                    _ => Ok(None),
                }
            }
            None => Ok(None),
        }
    }

    /// Get the current migration status from the database.
    pub fn get_migration_status(&self) -> Result<Option<MigrationStatus>, Error> {
        // Open with "default" CF to match store's has_interrupted_migration().
        let db = ReadOnlyDB::open_cf(&self.db_path, vec!["default"])?;

        match db {
            Some(db) => {
                let result = db.get_pinned_default(META_MIGRATION_STATUS_KEY)?;
                match result {
                    Some(bytes) => Ok(MigrationStatus::from_bytes(&bytes)),
                    None => Ok(None),
                }
            }
            None => Ok(None),
        }
    }

    /// Display current status.
    pub fn show_status(&self) -> Result<(), Error> {
        println!("Archive Migration Status");
        println!("========================");
        println!("Database path: {}", self.db_path.display());
        println!();

        // Read both values with a single DB open for performance.
        let (current_mode, migration_status) = self.get_status_info()?;

        match current_mode {
            Some(true) => println!("Current mode: Archive"),
            Some(false) => println!("Current mode: Pruning"),
            None => println!("Current mode: Not initialized"),
        }

        match migration_status {
            Some(status) => {
                println!();
                println!("Migration in progress:");
                println!("  Direction: {:?}", status.direction);
                println!(
                    "  Progress: {}/{} blocks ({:.1}%)",
                    status.last_block,
                    status.total_blocks,
                    if status.total_blocks > 0 {
                        (status.last_block as f64 / status.total_blocks as f64) * 100.0
                    } else {
                        0.0
                    }
                );
                println!("  Complete: {}", status.complete);
                if !status.complete {
                    println!();
                    println!("Use 'ckb archive-migrate --resume' to continue.");
                }
            }
            None => {
                println!();
                println!("No migration in progress.");
            }
        }

        Ok(())
    }

    /// Get both archive mode and migration status with a single DB open.
    fn get_status_info(&self) -> Result<(Option<bool>, Option<MigrationStatus>), Error> {
        // Open with "default" CF to match store's methods.
        let db = ReadOnlyDB::open_cf(&self.db_path, vec!["default"])?;

        match db {
            Some(db) => {
                // Read archive mode from default column.
                let current_mode = match db.get_pinned_default(META_ARCHIVE_MODE_KEY)? {
                    Some(bytes) if !bytes.is_empty() => Some(bytes[0] != 0),
                    _ => None,
                };

                // Read migration status from default column.
                let migration_status = match db.get_pinned_default(META_MIGRATION_STATUS_KEY)? {
                    Some(bytes) => MigrationStatus::from_bytes(&bytes),
                    None => None,
                };

                Ok((current_mode, migration_status))
            }
            None => Ok((None, None)),
        }
    }

    /// Abandon an interrupted migration without completing it.
    ///
    /// This clears the migration status from the database, allowing you to start fresh
    /// or run the node without completing the migration. Note that this may leave the
    /// database in an inconsistent state with partial lifecycle data.
    pub fn abandon_migration(&self) -> Result<(), Error> {
        let status = match self.get_migration_status()? {
            Some(status) => status,
            None => {
                info!("No migration in progress to abandon.");
                return Ok(());
            }
        };

        if status.complete {
            info!("Migration was already complete. Nothing to abandon.");
            return Ok(());
        }

        info!(
            "Abandoning {:?} migration at block {}/{}.",
            status.direction, status.last_block, status.total_blocks
        );

        // Open database and clear migration status.
        let db = RocksDB::open_in(&self.db_path, COLUMNS);
        self.clear_migration_status(&db)?;

        info!("Migration status cleared. The database may have partial lifecycle data.");
        info!("You can restart the migration with --to-archive or --to-pruning.");

        Ok(())
    }

    /// Migrate from pruning to archive mode.
    pub fn migrate_to_archive(&self) -> Result<(), Error> {
        info!("Starting migration to archive mode");

        // Check current state.
        let current_mode = self.get_current_mode()?;
        if current_mode == Some(true) {
            warn!("Database is already in archive mode");
            return Ok(());
        }

        // Check for existing migration.
        if let Some(status) = self.get_migration_status()? {
            if !status.complete {
                error!("An incomplete migration exists. Use --resume to continue or manually clear the status.");
                return Err(internal_error("Incomplete migration exists"));
            }
        }

        // Open database for migration with freezer support for transparent access to frozen blocks.
        let store = self.open_store()?;

        // Get tip block number.
        let tip_number = self.get_tip_number(&store)?;
        info!("Tip block number: {}", tip_number);

        // Initialize migration status.
        let initial_status = MigrationStatus {
            direction: MigrationDirection::ToArchive,
            last_block: 0,
            total_blocks: tip_number,
            complete: false,
        };
        self.save_migration_status(store.db(), &initial_status)?;

        // Phase 1: Build lifecycle data for existing cells.
        info!("Phase 1: Building lifecycle data for existing cells...");
        self.build_lifecycle_data(&store, 0, tip_number)?;

        if self.should_stop() {
            info!("Migration stopped by user. Use --resume to continue.");
            return Ok(());
        }

        // Atomically set archive mode and clear migration status.
        // Using a batch ensures both operations succeed or neither does, preventing
        // inconsistent state if the process crashes during finalization.
        let mut batch = store.db().new_write_batch();
        batch.put_default(META_ARCHIVE_MODE_KEY, [1u8])?;
        batch.delete_default(META_MIGRATION_STATUS_KEY)?;
        store.db().write(&batch)?;

        // Delete indexer databases so they are rebuilt with archive mode enabled.
        self.delete_indexer_databases()?;

        info!("Migration to archive mode complete");
        Ok(())
    }

    /// Migrate from archive to pruning mode.
    pub fn migrate_to_pruning(&self) -> Result<(), Error> {
        info!("Starting migration to pruning mode");

        // Check current state.
        let current_mode = self.get_current_mode()?;
        if current_mode == Some(false) {
            warn!("Database is already in pruning mode");
            return Ok(());
        }

        // Check for existing migration.
        if let Some(status) = self.get_migration_status()? {
            if !status.complete {
                error!("An incomplete migration exists. Use --resume to continue or manually clear the status.");
                return Err(internal_error("Incomplete migration exists"));
            }
        }

        // Open database for migration with freezer support for transparent access to frozen blocks.
        let store = self.open_store()?;

        // Get tip block number.
        let tip_number = self.get_tip_number(&store)?;
        info!("Tip block number: {}", tip_number);

        // Initialize migration status.
        let initial_status = MigrationStatus {
            direction: MigrationDirection::ToPruning,
            last_block: 0,
            total_blocks: tip_number,
            complete: false,
        };
        self.save_migration_status(store.db(), &initial_status)?;

        // Phase 1: Remove consumed cells.
        info!("Phase 1: Removing consumed cells...");
        self.remove_consumed_cells(&store, 0, tip_number)?;

        if self.should_stop() {
            info!("Migration stopped by user. Use --resume to continue.");
            return Ok(());
        }

        // Phase 2: Drop and recreate lifecycle column to remove all entries efficiently.
        info!("Phase 2: Clearing lifecycle data...");
        let mut db = store.into_inner();
        db.drop_cf(COLUMN_CELL_LIFECYCLE)?;
        db.create_cf(COLUMN_CELL_LIFECYCLE)?;

        // Atomically set archive mode and clear migration status.
        // Using a batch ensures both operations succeed or neither does, preventing
        // inconsistent state if the process crashes during finalization.
        let mut batch = db.new_write_batch();
        batch.put_default(META_ARCHIVE_MODE_KEY, [0u8])?;
        batch.delete_default(META_MIGRATION_STATUS_KEY)?;
        db.write(&batch)?;

        // Delete indexer databases so they are rebuilt with pruning mode enabled.
        self.delete_indexer_databases()?;

        info!("Migration to pruning mode complete");
        Ok(())
    }

    /// Resume an interrupted migration.
    pub fn resume_migration(&self) -> Result<(), Error> {
        let status =
            self.get_migration_status()?
                .ok_or_else(|| internal_error("No migration to resume"))?;

        if status.complete {
            info!("Previous migration was already complete");
            return Ok(());
        }

        info!("Resuming migration from block {}", status.last_block);

        // Open database for migration with freezer support for transparent access to frozen blocks.
        let store = self.open_store()?;

        match status.direction {
            MigrationDirection::ToArchive => {
                self.build_lifecycle_data(&store, status.last_block, status.total_blocks)?;

                if self.should_stop() {
                    info!("Migration stopped by user. Use --resume to continue.");
                    return Ok(());
                }

                // Atomically set archive mode and clear migration status.
                // Using a batch ensures both operations succeed or neither does, preventing
                // inconsistent state if the process crashes during finalization.
                let mut batch = store.db().new_write_batch();
                batch.put_default(META_ARCHIVE_MODE_KEY, [1u8])?;
                batch.delete_default(META_MIGRATION_STATUS_KEY)?;
                store.db().write(&batch)?;
            }
            MigrationDirection::ToPruning => {
                self.remove_consumed_cells(&store, status.last_block, status.total_blocks)?;

                if self.should_stop() {
                    info!("Migration stopped by user. Use --resume to continue.");
                    return Ok(());
                }

                // Drop and recreate lifecycle column to remove all entries efficiently.
                info!("Clearing lifecycle data...");
                let mut db = store.into_inner();
                db.drop_cf(COLUMN_CELL_LIFECYCLE)?;
                db.create_cf(COLUMN_CELL_LIFECYCLE)?;

                // Atomically set archive mode and clear migration status.
                // Using a batch ensures both operations succeed or neither does, preventing
                // inconsistent state if the process crashes during finalization.
                let mut batch = db.new_write_batch();
                batch.put_default(META_ARCHIVE_MODE_KEY, [0u8])?;
                batch.delete_default(META_MIGRATION_STATUS_KEY)?;
                db.write(&batch)?;
            }
        }

        // Delete indexer databases so they are rebuilt with the new archive mode.
        self.delete_indexer_databases()?;

        info!("Migration complete");
        Ok(())
    }

    /// Build lifecycle data for blocks in the given range.
    fn build_lifecycle_data(
        &self,
        store: &ChainDB,
        start_block: BlockNumber,
        end_block: BlockNumber,
    ) -> Result<(), Error> {
        let mut last_checkpoint = start_block;

        for block_num in start_block..=end_block {
            if self.should_stop() {
                // Save checkpoint before stopping.
                self.save_checkpoint(store.db(), MigrationDirection::ToArchive, last_checkpoint, end_block)?;
                return Ok(());
            }

            // Process block and build lifecycle entries.
            self.process_block_for_lifecycle(store, block_num)?;

            // Save checkpoint every CHECKPOINT_INTERVAL blocks.
            if block_num > 0 && block_num % CHECKPOINT_INTERVAL == 0 {
                self.save_checkpoint(store.db(), MigrationDirection::ToArchive, block_num, end_block)?;
                last_checkpoint = block_num;
                info!(
                    "Progress: {}/{} blocks ({:.1}%)",
                    block_num,
                    end_block,
                    (block_num as f64 / end_block as f64) * 100.0
                );
            }
        }

        Ok(())
    }

    /// Process a single block to build lifecycle entries and reconstruct pruned cells.
    ///
    /// Uses a two-pass approach to handle intra-block dependencies (e.g., genesis block
    /// where transaction 1 consumes a cell from transaction 0):
    /// - Pass 1: Create lifecycle entries for all outputs in all transactions.
    /// - Pass 2: Update consumed_at for all inputs in all transactions.
    ///
    /// This method uses ChainStore::get_block() which provides transparent access to
    /// both frozen blocks (in the freezer) and unfrozen blocks (in RocksDB).
    fn process_block_for_lifecycle(
        &self,
        store: &ChainDB,
        block_num: BlockNumber,
    ) -> Result<(), Error> {
        // Get block using ChainStore trait method which handles frozen blocks transparently.
        let block = match self.get_block_at_height(store, block_num)? {
            Some(block) => block,
            None => {
                warn!("Block {} not found, skipping", block_num);
                return Ok(());
            }
        };

        let block_hash = block.header().hash();
        let block_epoch = block.header().epoch();
        let transactions = block.transactions();

        // PASS 1: Create lifecycle entries for all outputs first.
        // This ensures that when we process inputs in pass 2, the lifecycle entries exist.
        let mut batch = store.new_write_batch();

        for (tx_index, tx) in transactions.iter().enumerate() {
            let tx_hash = tx.hash();

            // Process outputs: create lifecycle entries and reconstruct pruned cells.
            for (output_index, (cell_output, data)) in tx.outputs_with_data_iter().enumerate() {
                let out_point = packed::OutPoint::new_builder()
                    .tx_hash(tx_hash.clone())
                    .index(output_index as u32)
                    .build();

                let cell_key = out_point.to_cell_key();

                // Create lifecycle entry with created_at_height and consumed_at = MAX.
                self.create_lifecycle_entry(&mut batch, &out_point, block_num)?;

                // Check if cell data exists; if not, reconstruct it.
                let cell_exists = store.get(COLUMN_CELL, &cell_key).is_some();

                if !cell_exists {
                    // Cell was pruned, reconstruct it.
                    let entry = packed::CellEntryBuilder::default()
                        .output(cell_output)
                        .block_hash(block_hash.clone())
                        .block_number(block_num)
                        .block_epoch(block_epoch)
                        .index(tx_index)
                        .data_size(data.len() as u64)
                        .build();

                    batch.put(COLUMN_CELL, &cell_key, entry.as_slice())?;

                    // Store cell data if not empty.
                    if !data.is_empty() {
                        let data_hash = packed::CellOutput::calc_data_hash(&data);
                        let data_entry = packed::CellDataEntryBuilder::default()
                            .output_data(data.pack())
                            .output_data_hash(data_hash.clone())
                            .build();
                        batch.put(COLUMN_CELL_DATA, &cell_key, data_entry.as_slice())?;
                        batch.put(COLUMN_CELL_DATA_HASH, &cell_key, data_hash.as_slice())?;
                    } else {
                        // Empty data still needs entries.
                        batch.put(COLUMN_CELL_DATA, &cell_key, &[])?;
                        batch.put(COLUMN_CELL_DATA_HASH, &cell_key, &[])?;
                    }
                }
            }
        }

        // Commit pass 1 so pass 2 can read the lifecycle entries from DB.
        store.write(&batch)?;

        // PASS 2: Update consumed_at for all inputs.
        // Now all lifecycle entries exist, so we can safely update them.
        let mut batch = store.new_write_batch();

        for (tx_index, tx) in transactions.iter().enumerate() {
            // Skip cellbase inputs (first tx has no real inputs).
            if tx_index > 0 {
                // Mark consumed cells from inputs.
                for input in tx.inputs().into_iter() {
                    let out_point = input.previous_output();
                    // Update lifecycle: set consumed_at_height.
                    self.update_lifecycle_consumed(store, &mut batch, &out_point, block_num)?;
                }
            }
        }

        store.write(&batch)?;

        Ok(())
    }

    /// Remove consumed cells for blocks in the given range.
    fn remove_consumed_cells(
        &self,
        store: &ChainDB,
        start_block: BlockNumber,
        end_block: BlockNumber,
    ) -> Result<(), Error> {
        let mut last_checkpoint = start_block;

        // For pruning, we iterate through lifecycle data and remove consumed cells.
        // This is a simplified implementation - a full implementation would iterate
        // through COLUMN_CELL_LIFECYCLE to find and remove consumed cells.

        for block_num in start_block..=end_block {
            if self.should_stop() {
                self.save_checkpoint(store.db(), MigrationDirection::ToPruning, last_checkpoint, end_block)?;
                return Ok(());
            }

            // Process block to identify and remove consumed cells.
            self.process_block_for_pruning(store, block_num)?;

            if block_num > 0 && block_num % CHECKPOINT_INTERVAL == 0 {
                self.save_checkpoint(store.db(), MigrationDirection::ToPruning, block_num, end_block)?;
                last_checkpoint = block_num;
                info!(
                    "Progress: {}/{} blocks ({:.1}%)",
                    block_num,
                    end_block,
                    (block_num as f64 / end_block as f64) * 100.0
                );
            }
        }

        Ok(())
    }

    /// Process a single block to remove consumed cells.
    ///
    /// This method uses ChainStore::get_block() which provides transparent access to
    /// both frozen blocks (in the freezer) and unfrozen blocks (in RocksDB).
    ///
    /// Note: Lifecycle entries are not deleted here. The entire COLUMN_CELL_LIFECYCLE
    /// is dropped and recreated at the end of migration for efficiency.
    fn process_block_for_pruning(&self, store: &ChainDB, block_num: BlockNumber) -> Result<(), Error> {
        // Get block using ChainStore trait method which handles frozen blocks transparently.
        let block = match self.get_block_at_height(store, block_num)? {
            Some(block) => block,
            None => return Ok(()),
        };

        let transactions = block.transactions();

        let mut batch = store.new_write_batch();

        for (tx_index, tx) in transactions.iter().enumerate() {
            // Skip cellbase inputs (first tx has no real inputs).
            if tx_index > 0 {
                for input in tx.inputs().into_iter() {
                    let out_point = input.previous_output();
                    // Cell columns use to_cell_key() format.
                    let cell_key = out_point.to_cell_key();

                    // Remove cell data.
                    batch.delete(COLUMN_CELL, &cell_key)?;
                    batch.delete(COLUMN_CELL_DATA, &cell_key)?;
                    batch.delete(COLUMN_CELL_DATA_HASH, &cell_key)?;
                }
            }
        }

        store.write(&batch)?;

        Ok(())
    }

    // Helper methods for database access.

    /// Get the tip block number using ChainStore trait.
    fn get_tip_number(&self, store: &ChainDB) -> Result<BlockNumber, Error> {
        match store.get_tip_header() {
            Some(header) => Ok(header.number()),
            None => Ok(0),
        }
    }

    /// Get block at a given height using ChainStore trait methods.
    ///
    /// This uses ChainStore::get_block_hash() and ChainStore::get_block() which
    /// provide transparent access to frozen blocks in the freezer.
    fn get_block_at_height(
        &self,
        store: &ChainDB,
        block_num: BlockNumber,
    ) -> Result<Option<BlockView>, Error> {
        // Use ChainStore::get_block_hash() which is already implemented.
        let block_hash = match store.get_block_hash(block_num) {
            Some(hash) => hash,
            None => return Ok(None),
        };

        // Use ChainStore::get_block() which handles frozen blocks transparently.
        Ok(store.get_block(&block_hash))
    }

    fn create_lifecycle_entry(
        &self,
        batch: &mut StoreWriteBatch,
        out_point: &packed::OutPoint,
        created_at: BlockNumber,
    ) -> Result<(), Error> {
        // Use out_point.as_slice() for lifecycle key to match runtime code in store/src/transaction.rs.
        let lifecycle = packed::CellLifecycle::new_builder()
            .created_at_height(created_at)
            .consumed_at_height(u64::MAX)
            .build();
        batch.put(COLUMN_CELL_LIFECYCLE, out_point.as_slice(), lifecycle.as_slice())
    }

    fn update_lifecycle_consumed(
        &self,
        store: &ChainDB,
        batch: &mut StoreWriteBatch,
        out_point: &packed::OutPoint,
        consumed_at: BlockNumber,
    ) -> Result<(), Error> {
        // Use out_point.as_slice() for lifecycle key to match runtime code in store/src/transaction.rs.
        let key = out_point.as_slice();

        // Read existing lifecycle using ChainStore::get() method.
        let bytes = store
            .get(COLUMN_CELL_LIFECYCLE, key)
            .ok_or_else(|| {
                internal_error(format!(
                    "Lifecycle entry not found for consumed cell at block {}",
                    consumed_at
                ))
            })?;

        let existing = packed::CellLifecycleReader::from_slice(&bytes)
            .map_err(|e| internal_error(format!("Corrupted lifecycle data: {}", e)))?;

        let created_at: u64 = existing.created_at_height().unpack();
        let lifecycle = packed::CellLifecycle::new_builder()
            .created_at_height(created_at)
            .consumed_at_height(consumed_at)
            .build();
        batch.put(COLUMN_CELL_LIFECYCLE, key, lifecycle.as_slice())
    }

    fn save_checkpoint(
        &self,
        db: &RocksDB,
        direction: MigrationDirection,
        block_num: BlockNumber,
        total: BlockNumber,
    ) -> Result<(), Error> {
        let status = MigrationStatus {
            direction,
            last_block: block_num,
            total_blocks: total,
            complete: false,
        };
        self.save_migration_status(db, &status)
    }

    fn save_migration_status(&self, db: &RocksDB, status: &MigrationStatus) -> Result<(), Error> {
        // Write to the default column to match store's has_interrupted_migration().
        db.put_default(META_MIGRATION_STATUS_KEY, status.to_bytes())
    }

    fn clear_migration_status(&self, db: &RocksDB) -> Result<(), Error> {
        // Delete from the default column to match store's has_interrupted_migration().
        db.delete_default(META_MIGRATION_STATUS_KEY)
    }

    /// Delete indexer databases to force rebuild with new archive mode setting.
    ///
    /// The regular indexer uses different key prefixes for consumed cells in archive
    /// vs pruning mode (ConsumedCellLockScript/ConsumedCellTypeScript keys only exist
    /// in archive mode). Therefore, the indexer database must be deleted and rebuilt
    /// when the archive mode changes.
    ///
    /// The rich indexer (SQLite) is also deleted because its query logic differs
    /// between archive and pruning modes.
    fn delete_indexer_databases(&self) -> Result<(), Error> {
        if let Some(ref path) = self.indexer_store_path {
            if path.exists() {
                info!("Deleting regular indexer database at: {}", path.display());
                std::fs::remove_dir_all(path).map_err(|e| {
                    internal_error(format!("Failed to delete indexer database: {}", e))
                })?;
                info!("Regular indexer database deleted. It will be rebuilt on next start.");
            }
        }

        if let Some(ref path) = self.rich_indexer_store_path {
            if path.exists() {
                info!("Deleting rich indexer database at: {}", path.display());
                std::fs::remove_file(path).map_err(|e| {
                    internal_error(format!("Failed to delete rich indexer database: {}", e))
                })?;
                info!("Rich indexer database deleted. It will be rebuilt on next start.");
            }
        }

        Ok(())
    }
}
