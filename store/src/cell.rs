use crate::{ChainStore, StoreTransaction};
use ckb_error::Error;
use ckb_types::{core::BlockView, packed, prelude::*};
use std::collections::HashMap;

/*
 * Live cell entry.
 *
 *  table CellEntry {
 *      output:                CellOutput,
 *      block_hash:            Byte32,
 *      block_number:          Uint64,
 *      block_epoch:           Uint64,
 *      index:                 Uint32,
 *      data_size:             Uint64,
 *  }
 *
 *
 *  table CellDataEntry {
 *      output_data:           Bytes,
 *      output_data_hash:      Byte32,
 *  }
 */

/// Apply the effects of this block on the live cell set.
pub fn attach_block_cell(txn: &StoreTransaction, block: &BlockView) -> Result<(), Error> {
    let transactions = block.transactions();
    let block_number = block.header().number();
    let archive_mode = txn.archive_mode();

    // Collect new cells for insertion.
    let new_cells: Vec<_> = transactions
        .iter()
        .enumerate()
        .flat_map(|(tx_index, tx)| {
            let tx_hash = tx.hash();
            let block_hash = block.header().hash();
            let block_number = block.header().number();
            let block_epoch = block.header().epoch();

            tx.outputs_with_data_iter()
                .enumerate()
                .map(move |(index, (cell_output, data))| {
                    let out_point = packed::OutPoint::new_builder()
                        .tx_hash(tx_hash.clone())
                        .index(index)
                        .build();

                    let entry = packed::CellEntryBuilder::default()
                        .output(cell_output)
                        .block_hash(block_hash.clone())
                        .block_number(block_number)
                        .block_epoch(block_epoch)
                        .index(tx_index)
                        .data_size(data.len() as u64)
                        .build();

                    let data_entry = if !data.is_empty() {
                        let data_hash = packed::CellOutput::calc_data_hash(&data);
                        Some(
                            packed::CellDataEntryBuilder::default()
                                .output_data(data)
                                .output_data_hash(data_hash)
                                .build(),
                        )
                    } else {
                        None
                    };

                    (out_point, entry, data_entry)
                })
        })
        .collect();

    // Insert cells and track lifecycle in archive mode.
    if archive_mode {
        for (out_point, entry, data_entry) in new_cells.iter() {
            txn.insert_cell(out_point, entry, data_entry.as_ref())?;
            txn.insert_cell_lifecycle(out_point, block_number)?;
        }
    } else {
        txn.insert_cells(new_cells.into_iter())?;
    }

    // Handle consumed cells.
    // Skip cellbase (first transaction has no inputs).
    let consumed_out_points: Vec<_> = transactions
        .iter()
        .skip(1)
        .flat_map(|tx| tx.input_pts_iter())
        .collect();

    if archive_mode {
        // Update lifecycle, keep cells.
        for out_point in consumed_out_points {
            txn.update_cell_consumed_at_height(&out_point, block_number)?;
        }
    } else {
        // Delete consumed cells.
        txn.delete_cells(consumed_out_points.into_iter())?;
    }

    Ok(())
}

/// Undoes the effects of this block on the live cell set.
pub fn detach_block_cell(txn: &StoreTransaction, block: &BlockView) -> Result<(), Error> {
    let transactions = block.transactions();
    let archive_mode = txn.archive_mode();

    // Collect consumed input out_points (skip cellbase).
    let consumed_out_points: Vec<_> = transactions
        .iter()
        .skip(1)
        .flat_map(|tx| tx.input_pts_iter())
        .collect();

    if archive_mode {
        // Reset consumed_at_height to u64::MAX (cells were never deleted).
        for out_point in consumed_out_points {
            if let Some(existing) = txn.get_cell_lifecycle(&out_point) {
                let updated = packed::CellLifecycle::new_builder()
                    .created_at_height(existing.created_at_height())
                    .consumed_at_height(u64::MAX)
                    .build();
                txn.update_cell_lifecycle(&out_point, updated)?;
            }
        }
    } else {
        // Restore consumed cells by reinserting them.
        let mut input_pts = HashMap::with_capacity(transactions.len());
        for out_point in consumed_out_points {
            let tx_hash = out_point.tx_hash();
            let index: usize = out_point.index().into();
            let indexes = input_pts.entry(tx_hash).or_insert_with(Vec::new);
            indexes.push(index);
        }

        let undo_deads = input_pts
            .iter()
            .filter_map(|(tx_hash, indexes)| {
                txn.get_transaction_with_info(tx_hash)
                    .map(move |(tx, info)| {
                        let block_hash = info.block_hash;
                        let block_number = info.block_number;
                        let block_epoch = info.block_epoch;
                        let tx_index = info.index;

                        indexes.iter().filter_map(move |index| {
                            tx.output_with_data(*index).map(|(cell_output, data)| {
                                let out_point = packed::OutPoint::new_builder()
                                    .tx_hash(tx_hash.clone())
                                    .index(index)
                                    .build();

                                let entry = packed::CellEntryBuilder::default()
                                    .output(cell_output)
                                    .block_hash(block_hash.clone())
                                    .block_number(block_number)
                                    .block_epoch(block_epoch)
                                    .index(tx_index)
                                    .data_size(data.len() as u64)
                                    .build();

                                let data_entry = if !data.is_empty() {
                                    let data_hash = packed::CellOutput::calc_data_hash(&data);
                                    Some(
                                        packed::CellDataEntryBuilder::default()
                                            .output_data(data)
                                            .output_data_hash(data_hash)
                                            .build(),
                                    )
                                } else {
                                    None
                                };

                                (out_point, entry, data_entry)
                            })
                        })
                    })
            })
            .flatten();
        txn.insert_cells(undo_deads)?;
    }

    // Undo live cells (delete cells created by this block).
    let undo_cells: Vec<_> = transactions
        .iter()
        .flat_map(|tx| tx.output_pts_iter())
        .collect();

    if archive_mode {
        // Delete lifecycle entries for cells created by this block.
        for out_point in undo_cells.iter() {
            txn.delete_cell_lifecycle(out_point)?;
        }
    }
    txn.delete_cells(undo_cells.into_iter())?;

    Ok(())
}
