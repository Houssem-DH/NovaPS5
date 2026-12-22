//! When games were played: one entry per run. Entries outlive the game they belong to.

use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{Mutex, MutexGuard},
};

use crate::{atomic_json, load_index, user_library_dir};

/// Runs kept, oldest dropped first.
const LIMIT: usize = 5000;

static FILE: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    FILE.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn path() -> Result<PathBuf, String> {
    Ok(user_library_dir()?.join("activity.json"))
}

fn load() -> Result<Vec<Value>, String> {
    let data = load_index(&path()?)?.unwrap_or_default();
    Ok(data["sessions"].as_array().cloned().unwrap_or_default())
}

/// Every recorded run, oldest first.
pub fn sessions() -> Result<Vec<Value>, String> {
    let _guard = lock();
    load()
}

/// Save how long a run has lasted so far. The same run replaces its earlier entry.
pub fn record(id: &str, name: &str, started_at: u64, seconds: u64) -> Result<(), String> {
    let _guard = lock();
    let mut all = load()?;
    put(&mut all, id, name, started_at, seconds);
    atomic_json(&path()?, &json!({ "sessions": all }))
}

fn put(all: &mut Vec<Value>, id: &str, name: &str, started_at: u64, seconds: u64) {
    let entry = json!({"gameId": id, "name": name, "startedAt": started_at, "seconds": seconds});
    match all
        .iter_mut()
        .rev()
        .find(|other| other["gameId"] == id && other["startedAt"] == started_at)
    {
        Some(saved) => *saved = entry,
        None => all.push(entry),
    }
    let extra = all.len().saturating_sub(LIMIT);
    all.drain(..extra);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_run_has_one_entry_that_grows() {
        let mut all = Vec::new();
        put(&mut all, "a", "A", 1, 60);
        put(&mut all, "b", "B", 2, 5);
        put(&mut all, "a", "A", 1, 120);
        put(&mut all, "a", "A", 9, 30);
        assert_eq!(all.len(), 3);
        assert_eq!(all[0]["seconds"], 120);
        for run in 10..10 + LIMIT as u64 {
            put(&mut all, "c", "C", run, 1);
        }
        assert_eq!(all.len(), LIMIT);
        assert_eq!(all[0]["startedAt"], 10);
    }
}
