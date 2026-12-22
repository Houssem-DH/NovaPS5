//! Copies of a game's saved games, so a bad save or a mistake can be undone.

use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

use crate::{
    chrono_millis,
    library::{self, copy_tree, dir_size},
    user_library_dir,
};

/// Where the runtime keeps saved games, next to the game.
const SAVES: &str = "_sd";
/// Automatic copies kept per game. Copies the player made are never deleted by the app.
const KEEP_AUTOMATIC: usize = 5;

/// (saved games, backups) of a game. Backups live outside the game so they survive its removal.
fn folders(game: &Value) -> Result<(PathBuf, PathBuf), String> {
    let id = game["id"].as_str().ok_or("Game entry has no id")?;
    let backups = user_library_dir()?.join("save-backups").join(id);
    Ok((library::folder(game)?.join(SAVES), backups))
}

/// Backup names, newest first: `<milliseconds>-auto` or `<milliseconds>-manual`.
fn names(backups: &Path) -> Vec<(u64, String)> {
    let mut all: Vec<_> = fs::read_dir(backups)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_string();
            let (time, kind) = name.split_once('-')?;
            let time = time.parse().ok()?;
            ["auto", "manual"].contains(&kind).then_some((time, name))
        })
        .collect();
    all.sort_by_key(|(time, _)| std::cmp::Reverse(*time));
    all
}

fn list_in(saves: &Path, backups: &Path) -> Value {
    let copies: Vec<Value> = names(backups)
        .into_iter()
        .map(|(time, name)| {
            json!({"name": name, "createdAt": time, "automatic": name.ends_with("-auto"),
                "sizeBytes": dir_size(&backups.join(&name))})
        })
        .collect();
    json!({"hasSaves": has_files(saves), "sizeBytes": dir_size(saves), "dir": backups, "backups": copies})
}

fn has_files(dir: &Path) -> bool {
    fs::read_dir(dir).is_ok_and(|mut entries| entries.next().is_some())
}

fn same_tree(a: &Path, b: &Path) -> std::io::Result<bool> {
    let entries = |dir: &Path| -> std::io::Result<Vec<_>> {
        let mut all = fs::read_dir(dir)?
            .map(|entry| entry.map(|entry| entry.file_name()))
            .collect::<Result<Vec<_>, _>>()?;
        all.sort();
        Ok(all)
    };
    let all = entries(a)?;
    if all != entries(b)? {
        return Ok(false);
    }
    for name in all {
        let (a, b) = (a.join(&name), b.join(&name));
        let same = match (a.is_dir(), b.is_dir()) {
            (true, true) => same_tree(&a, &b)?,
            (false, false) => {
                a.metadata()?.len() == b.metadata()?.len() && fs::read(&a)? == fs::read(&b)?
            }
            _ => false,
        };
        if !same {
            return Ok(false);
        }
    }
    Ok(true)
}

/// Copy the saved games. Does nothing when there are none or the newest copy is identical.
fn back_up_in(saves: &Path, backups: &Path, automatic: bool) -> Result<bool, String> {
    if !has_files(saves) {
        return Ok(false);
    }
    let known = names(backups);
    if let Some((_, newest)) = known.first() {
        if same_tree(saves, &backups.join(newest)).unwrap_or(false) {
            return Ok(false);
        }
    }
    let newest = known.first().map_or(0, |(time, _)| *time);
    let time = (chrono_millis() as u64).max(newest + 1);
    let partial = backups.join(".partial");
    let _ = fs::remove_dir_all(&partial);
    let kind = if automatic { "auto" } else { "manual" };
    // Renamed once complete, so a copy that was cut off is never offered.
    let result = copy_tree(saves, &partial, &mut |_| {}).and_then(|()| {
        fs::rename(&partial, backups.join(format!("{time}-{kind}"))).map_err(|e| e.to_string())
    });
    if let Err(error) = result {
        let _ = fs::remove_dir_all(&partial);
        return Err(format!("Could not back up the saved games: {error}"));
    }
    Ok(true)
}

fn drop_old_automatic(backups: &Path) {
    let automatic = names(backups).into_iter().filter(|(_, name)| name.ends_with("-auto"));
    for (_, name) in automatic.skip(KEEP_AUTOMATIC) {
        let _ = fs::remove_dir_all(backups.join(name));
    }
}

/// The folder of a listed backup. Names from the page are never used as paths unchecked.
fn listed(backups: &Path, name: &str) -> Result<PathBuf, String> {
    names(backups)
        .into_iter()
        .find(|(_, other)| other == name)
        .map(|(_, name)| backups.join(name))
        .ok_or_else(|| "That backup no longer exists.".into())
}

/// Put a backup in place of the current saves, which are backed up first. All or nothing.
fn restore_in(saves: &Path, backups: &Path, name: &str) -> Result<(), String> {
    let source = listed(backups, name)?;
    back_up_in(saves, backups, true)?;
    let failed = |e: String| format!("Could not restore the backup, so nothing was changed: {e}");
    let (staged, old) = (
        saves.with_file_name("_sd.restoring"),
        saves.with_file_name("_sd.replaced"),
    );
    let _ = fs::remove_dir_all(&staged);
    if let Err(error) = copy_tree(&source, &staged, &mut |_| {}) {
        let _ = fs::remove_dir_all(&staged);
        return Err(failed(error));
    }
    let had_saves = saves.exists();
    if had_saves {
        let _ = fs::remove_dir_all(&old);
        fs::rename(saves, &old).map_err(|e| failed(e.to_string()))?;
    }
    if let Err(error) = fs::rename(&staged, saves) {
        if had_saves {
            let _ = fs::rename(&old, saves);
        }
        return Err(failed(error.to_string()));
    }
    let _ = fs::remove_dir_all(old);
    drop_old_automatic(backups);
    Ok(())
}

pub fn list(game: &Value) -> Result<Value, String> {
    let (saves, backups) = folders(game)?;
    Ok(list_in(&saves, &backups))
}

/// The caller holds the game's claim, so its saves are not being written.
pub fn back_up(game: &Value, automatic: bool) -> Result<bool, String> {
    let (saves, backups) = folders(game)?;
    let made = back_up_in(&saves, &backups, automatic)?;
    if made {
        drop_old_automatic(&backups);
    }
    Ok(made)
}

/// The caller holds the game's claim.
pub fn restore(game: &Value, name: &str) -> Result<(), String> {
    let (saves, backups) = folders(game)?;
    restore_in(&saves, &backups, name)
}

pub fn delete(game: &Value, name: &str) -> Result<(), String> {
    let (_, backups) = folders(game)?;
    fs::remove_dir_all(listed(&backups, name)?)
        .map_err(|e| format!("Could not delete the backup: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_are_backed_up_and_restored() {
        let root = std::env::temp_dir().join(format!("novaps5-saves-{}", chrono_millis()));
        let (saves, backups) = (root.join("game/_sd"), root.join("backups"));
        let write = |text: &str| {
            fs::create_dir_all(saves.join("SAVEDATA00")).unwrap();
            fs::write(saves.join("SAVEDATA00/save"), text).unwrap();
        };
        let read = || fs::read_to_string(saves.join("SAVEDATA00/save")).unwrap();

        assert!(!back_up_in(&saves, &backups, true).unwrap());
        write("one");
        assert!(back_up_in(&saves, &backups, false).unwrap());
        assert!(!back_up_in(&saves, &backups, true).unwrap());
        let first = names(&backups)[0].1.clone();

        // Restoring keeps a copy of what it replaces.
        write("two");
        restore_in(&saves, &backups, &first).unwrap();
        assert_eq!(read(), "one");
        let replaced = names(&backups)[0].1.clone();
        restore_in(&saves, &backups, &replaced).unwrap();
        assert_eq!(read(), "two");
        assert_eq!(fs::read_dir(root.join("game")).unwrap().count(), 1);

        assert!(restore_in(&saves, &backups, "../game").is_err());
        assert_eq!(read(), "two");

        for turn in 0..KEEP_AUTOMATIC + 3 {
            write(&format!("turn {turn}"));
            assert!(back_up_in(&saves, &backups, true).unwrap());
            drop_old_automatic(&backups);
        }
        let left = names(&backups);
        assert_eq!(left.len(), KEEP_AUTOMATIC + 1);
        assert!(left.iter().any(|(_, name)| *name == first));
        fs::remove_dir_all(root).unwrap();
    }
}
