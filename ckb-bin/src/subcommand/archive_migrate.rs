//! Archive mode migration subcommand.
//!
//! This module handles converting between pruning and archive node modes.

use ckb_app_config::{ArchiveMigrateAction, ArchiveMigrateArgs, ExitCode};
use ckb_migrate::archive_migration::ArchiveMigration;
use is_terminal::IsTerminal;
use std::sync::atomic::Ordering;

use crate::helper::prompt;

/// Executes the archive-migrate subcommand.
pub fn archive_migrate(args: ArchiveMigrateArgs) -> Result<(), ExitCode> {
    match args.action {
        ArchiveMigrateAction::Status => show_status(&args),
        ArchiveMigrateAction::Resume => resume_migration(&args),
        ArchiveMigrateAction::ToArchive => migrate_to_archive(&args),
        ArchiveMigrateAction::ToPruning => migrate_to_pruning(&args),
        ArchiveMigrateAction::Abandon => abandon_migration(&args),
    }
}

/// Displays the current archive mode status and migration progress.
fn show_status(args: &ArchiveMigrateArgs) -> Result<(), ExitCode> {
    let migration = create_migration(args);

    migration.show_status().map_err(|e| {
        eprintln!("Error: {}", e);
        ExitCode::Failure
    })
}

/// Create an ArchiveMigration with indexer paths, freezer path, and store config from config.
fn create_migration(args: &ArchiveMigrateArgs) -> ArchiveMigration {
    let db_path = &args.config.db.path;
    let ancient_path = &args.config.ancient;
    let store_config = args.config.store.clone();
    let indexer_store = &args.config.indexer.store;
    let rich_indexer_store = &args.config.indexer.rich_indexer.store;

    ArchiveMigration::new(db_path, store_config)
        .with_ancient_path(Some(ancient_path))
        .with_indexer_paths(Some(indexer_store), Some(rich_indexer_store))
}

/// Resumes an interrupted migration from the last checkpoint.
fn resume_migration(args: &ArchiveMigrateArgs) -> Result<(), ExitCode> {
    println!("Resuming archive migration...");
    println!("Database path: {}", args.config.db.path.display());

    let migration = create_migration(args);

    // Set up Ctrl+C handler.
    let stop_signal = migration.stop_signal();
    ctrlc::set_handler(move || {
        eprintln!("\nReceived Ctrl+C, saving checkpoint...");
        stop_signal.store(true, Ordering::SeqCst);
    })
    .expect("Failed to set Ctrl+C handler");

    migration.resume_migration().map_err(|e| {
        eprintln!("Error: {}", e);
        ExitCode::Failure
    })
}

/// Converts from pruning mode to archive mode.
fn migrate_to_archive(args: &ArchiveMigrateArgs) -> Result<(), ExitCode> {
    println!("Converting to archive mode...");
    println!("Database path: {}", args.config.db.path.display());

    // Confirm with user unless --force is specified.
    if !args.force {
        if std::io::stdin().is_terminal() && std::io::stdout().is_terminal() {
            let input = prompt(
                "\n\
                WARNING: This migration may take a long time depending on chain height.\n\
                \n\
                The migration process:\n\
                1. Builds lifecycle tracking data for all cells\n\
                2. Reconstructs pruned historical cell data (if possible)\n\
                3. Saves checkpoints every 1,000 blocks\n\
                4. Requires approximately 2x current database size\n\
                \n\
                You can interrupt with Ctrl+C and resume later with --resume.\n\
                \n\
                Do you want to proceed? Type YES to continue.\n\
                > ",
            );
            if input.trim().to_lowercase() != "yes" {
                eprintln!("Migration cancelled by user.");
                return Err(ExitCode::Failure);
            }
        } else {
            eprintln!("Error: Use --force to run migration without interactive prompt.");
            return Err(ExitCode::Failure);
        }
    }

    let migration = create_migration(args);

    // Set up Ctrl+C handler.
    let stop_signal = migration.stop_signal();
    ctrlc::set_handler(move || {
        eprintln!("\nReceived Ctrl+C, saving checkpoint...");
        stop_signal.store(true, Ordering::SeqCst);
    })
    .expect("Failed to set Ctrl+C handler");

    migration.migrate_to_archive().map_err(|e| {
        eprintln!("Error: {}", e);
        ExitCode::Failure
    })
}

/// Converts from archive mode to pruning mode.
fn migrate_to_pruning(args: &ArchiveMigrateArgs) -> Result<(), ExitCode> {
    println!("Converting to pruning mode...");
    println!("Database path: {}", args.config.db.path.display());

    // Confirm with user unless --force is specified.
    if !args.force {
        if std::io::stdin().is_terminal() && std::io::stdout().is_terminal() {
            let input = prompt(
                "\n\
                WARNING: This will remove historical cell data and lifecycle tracking.\n\
                \n\
                After this migration:\n\
                - Historical cell queries will no longer work\n\
                - Disk space will be reduced\n\
                - The migration cannot be reversed without re-syncing\n\
                \n\
                Do you want to proceed? Type YES to continue.\n\
                > ",
            );
            if input.trim().to_lowercase() != "yes" {
                eprintln!("Migration cancelled by user.");
                return Err(ExitCode::Failure);
            }
        } else {
            eprintln!("Error: Use --force to run migration without interactive prompt.");
            return Err(ExitCode::Failure);
        }
    }

    let migration = create_migration(args);

    // Set up Ctrl+C handler.
    let stop_signal = migration.stop_signal();
    ctrlc::set_handler(move || {
        eprintln!("\nReceived Ctrl+C, saving checkpoint...");
        stop_signal.store(true, Ordering::SeqCst);
    })
    .expect("Failed to set Ctrl+C handler");

    migration.migrate_to_pruning().map_err(|e| {
        eprintln!("Error: {}", e);
        ExitCode::Failure
    })
}

/// Abandons an interrupted migration without completing it.
fn abandon_migration(args: &ArchiveMigrateArgs) -> Result<(), ExitCode> {
    println!("Abandoning interrupted migration...");
    println!("Database path: {}", args.config.db.path.display());

    let migration = create_migration(args);

    migration.abandon_migration().map_err(|e| {
        eprintln!("Error: {}", e);
        ExitCode::Failure
    })
}
