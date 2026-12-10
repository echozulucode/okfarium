//! Synthetic-only IPC probe in a separate, opt-in executable.
#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            spike_manifest,
            spike_tile_json,
            spike_tile_raw,
        ])
        .run(tauri::generate_context!())
        .expect("could not run OKFarium graph scale spike");
}
use serde::Serialize;
use tauri::ipc::Response;

const GROUPS: usize = 60;
const PER_GROUP: usize = 100;
const OFFSETS: [usize; 10] = [1, 5, 19, 59, 60, 120, 301, 601, 1201, 3001];

#[derive(Serialize)]
pub struct Manifest {
    concepts: usize,
    distinct_edges: usize,
    occurrences: usize,
    columns: usize,
    groups: usize,
    tile_size: u32,
    // One [source group, target group, distinct edge count] per directed pair.
    connections: Vec<[u32; 3]>,
}

#[tauri::command]
fn spike_manifest() -> Manifest {
    let mut pairs = [[0u32; GROUPS]; GROUPS];
    for (from, targets) in pairs.iter_mut().enumerate() {
        for offset in OFFSETS {
            targets[(from + offset) % GROUPS] += PER_GROUP as u32;
        }
    }
    Manifest {
        concepts: GROUPS * PER_GROUP,
        distinct_edges: GROUPS * PER_GROUP * OFFSETS.len(),
        occurrences: GROUPS * PER_GROUP * OFFSETS.len() + 5000,
        columns: 10,
        groups: GROUPS,
        tile_size: 160,
        connections: pairs
            .into_iter()
            .enumerate()
            .flat_map(|(from, targets)| {
                targets
                    .into_iter()
                    .enumerate()
                    .filter_map(move |(to, count)| {
                        (count != 0).then_some([from as u32, to as u32, count])
                    })
            })
            .collect(),
    }
}

fn tile(key: u32) -> Result<Vec<[u32; 3]>, String> {
    if key >= GROUPS as u32 {
        return Err("Unknown synthetic tile".into());
    }
    Ok((0..PER_GROUP as u32)
        .map(|i| {
            [
                i * GROUPS as u32 + key,
                20 + 13 * (i % 10),
                20 + 13 * (i / 10),
            ]
        })
        .collect())
}

#[tauri::command]
fn spike_tile_json(key: u32) -> Result<Vec<[u32; 3]>, String> {
    tile(key)
}

#[tauri::command]
fn spike_tile_raw(key: u32) -> Result<Response, String> {
    let bytes: Vec<u8> = tile(key)?
        .into_iter()
        .flatten()
        .flat_map(u32::to_le_bytes)
        .collect();
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_all_counts_and_ids() {
        let manifest = spike_manifest();
        assert_eq!(
            manifest.connections.iter().map(|r| r[2]).sum::<u32>(),
            60_000
        );
        assert_eq!(manifest.occurrences, 65_000);
        let mut ids = (0..60)
            .flat_map(|k| tile(k).unwrap())
            .map(|r| r[0])
            .collect::<Vec<_>>();
        ids.sort_unstable();
        assert_eq!(ids, (0..6000).collect::<Vec<_>>());
        assert!(tile(60).is_err());
    }
}
