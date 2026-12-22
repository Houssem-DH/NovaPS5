//! The library index (`library.json`) and everything that keeps it in step with the disk.

use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use crate::{
    atomic_json, chrono_millis, install, launch, load_index, paths, read_json, user_library_dir,
};

/// Commands, installs and game exits all rewrite the index from different threads.
static INDEX: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    INDEX
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn load(path: &Path) -> Result<Vec<Value>, String> {
    match load_index(path)? {
        Some(mut data) => match data["games"].take() {
            Value::Array(games) => Ok(games),
            _ => Err(format!("The library file is damaged: {}", path.display())),
        },
        None => Ok(Vec::new()),
    }
}

pub fn games() -> Result<Vec<Value>, String> {
    let _guard = lock();
    load(&paths()?.library)
}

pub fn find(id: &str) -> Result<Value, String> {
    games()?
        .into_iter()
        .find(|game| game["id"] == id)
        .ok_or_else(|| "Game not found in library".to_string())
}

/// Read, change and save the index as one step.
pub fn update<R>(change: impl FnOnce(&mut Vec<Value>) -> Result<R, String>) -> Result<R, String> {
    let _guard = lock();
    let path = paths()?.library;
    let mut games = load(&path)?;
    let result = change(&mut games)?;
    atomic_json(&path, &json!({ "games": games }))?;
    Ok(result)
}

pub fn update_game(id: &str, change: impl FnOnce(&mut Value)) -> Result<Value, String> {
    update(|games| {
        let game = games
            .iter_mut()
            .find(|game| game["id"] == id)
            .ok_or_else(|| "Game not found in library".to_string())?;
        change(game);
        Ok(game.clone())
    })
}

pub fn folder(game: &Value) -> Result<PathBuf, String> {
    game["installPath"]
        .as_str()
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "Game entry has no install path".to_string())
}

pub fn games_dir() -> Result<PathBuf, String> {
    let config = read_json(&paths()?.config, json!({}));
    match config["gamesDir"].as_str().filter(|dir| !dir.is_empty()) {
        Some(dir) => Ok(PathBuf::from(dir)),
        None => Ok(user_library_dir()?.join("games")),
    }
}

pub fn dir_size(path: &Path) -> u64 {
    fs::read_dir(path)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => dir_size(&entry.path()),
            Ok(kind) if kind.is_file() => entry.metadata().map(|m| m.len()).unwrap_or(0),
            _ => 0,
        })
        .sum()
}

/// Copy a tree, reporting the bytes of every file copied. Links are not followed.
pub fn copy_tree(source: &Path, target: &Path, copied: &mut dyn FnMut(u64)) -> Result<(), String> {
    fs::create_dir_all(target)
        .map_err(|e| format!("Could not create {}: {e}", target.display()))?;
    let entries =
        fs::read_dir(source).map_err(|e| format!("Could not read {}: {e}", source.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let kind = entry.file_type().map_err(|e| e.to_string())?;
        let (from, to) = (entry.path(), target.join(entry.file_name()));
        if kind.is_dir() {
            copy_tree(&from, &to, copied)?;
        } else if kind.is_file() {
            let bytes = fs::copy(&from, &to)
                .map_err(|e| format!("Could not copy {}: {e}", from.display()))?;
            copied(bytes);
        }
    }
    Ok(())
}

fn installed_exe(dir: &Path) -> Option<PathBuf> {
    if !dir.join("app0").is_dir() {
        return None;
    }
    fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .find(|path| {
            path.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
        })
}

/// Older versions named games after their executable and saved no wide art. Both are in the game's
/// own files. Returns whether anything changed. A name the player chose is left alone.
fn fill_details(game: &mut Value) -> bool {
    let Ok(dir) = folder(game) else {
        return false;
    };
    let mut changed = false;
    if game["hero"].is_null() {
        if let Some(hero) = crate::metadata::hero(&dir) {
            game["hero"] = json!(hero);
            changed = true;
        }
    }
    let exe = game["exePath"].as_str().unwrap_or("").to_owned();
    let named_after_exe = Path::new(&exe)
        .file_stem()
        .is_some_and(|stem| game["name"] == *stem.to_string_lossy());
    if named_after_exe && game["customName"] != true {
        if let Some(title) = crate::metadata::read(&dir.join("app0")).title {
            if game["name"] != title.as_str() {
                game["name"] = json!(title);
                changed = true;
            }
        }
    }
    changed
}

/// Fill in what older versions left out. Returns whether anything changed.
pub fn refresh_details() -> Result<bool, String> {
    let mut changed = false;
    let mut all = games()?;
    for game in &mut all {
        if fill_details(game) {
            // Applied to the current entry: it may have changed while this one was read.
            update_game(game["id"].as_str().unwrap_or(""), |entry| {
                fill_details(entry);
            })?;
            changed = true;
        }
    }
    Ok(changed)
}

/// Reconcile the index with the disk and adopt installs it does not know about.
pub fn scan() -> Result<Value, String> {
    let root = games_dir()?;
    update(|games| {
        let (mut added, mut missing, mut repaired) = (0, 0, 0);
        for game in games.iter_mut() {
            let problem = if Path::new(game["exePath"].as_str().unwrap_or("")).is_file() {
                None
            } else if folder(game).is_ok_and(|dir| dir.is_dir()) {
                Some("The game executable is missing — reinstall the game.")
            } else {
                Some("The install folder is gone.")
            };
            match problem {
                None if game["status"] != "ready" => {
                    game["status"] = json!("ready");
                    game.as_object_mut().map(|entry| entry.remove("error"));
                    repaired += 1;
                }
                Some(detail) if game["error"] != detail => {
                    game["status"] = json!("error");
                    game["error"] = json!(detail);
                    missing += 1;
                }
                _ => {}
            }
        }
        for entry in fs::read_dir(&root).into_iter().flatten().flatten() {
            let dir = entry.path();
            let id = entry.file_name().to_string_lossy().to_string();
            let known = games.iter().any(|game| {
                game["id"] == id.as_str() || folder(game).is_ok_and(|other| other == dir)
            });
            if id.starts_with('.') || known {
                continue;
            }
            let Some(exe) = installed_exe(&dir) else {
                continue;
            };
            let meta = crate::metadata::read(&dir.join("app0"));
            let stem = exe
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            games.push(json!({
                "id": id, "name": meta.title.unwrap_or(stem), "titleId": meta.title_id,
                "sourcePath": "", "installPath": dir, "exePath": exe, "sizeBytes": dir_size(&dir),
                "cover": dir.join("cover.png").is_file().then_some("cover.png"),
                "hero": crate::metadata::hero(&dir),
                "status": "ready", "installedAt": chrono_millis() as u64,
            }));
            added += 1;
        }
        let mut list = games.clone();
        sort(&mut list);
        Ok(
            json!({"games": list, "summary": {"added": added, "missing": missing, "repaired": repaired}}),
        )
    })
}

pub fn sort(games: &mut [Value]) {
    games.sort_by_key(|game| std::cmp::Reverse(game["installedAt"].as_u64().unwrap_or(0)));
}

/// Move a folder, falling back to copy + delete when the target is on another drive.
fn move_dir(from: &Path, to: &Path) -> Result<(), String> {
    if fs::rename(from, to).is_ok() {
        return Ok(());
    }
    if let Err(error) = copy_tree(from, to, &mut |_| {}) {
        let _ = fs::remove_dir_all(to);
        return Err(error);
    }
    if dir_size(from) != dir_size(to) {
        let _ = fs::remove_dir_all(to);
        return Err("the copy is incomplete".into());
    }
    // Games installed by the Electron version link to shared runtime libraries. Links are not
    // followed above, and the target needs the files.
    let libs = from.join("libs");
    if fs::symlink_metadata(&libs).is_ok_and(|meta| meta.file_type().is_symlink()) {
        if let Err(error) = copy_tree(&libs, &to.join("libs"), &mut |_| {}) {
            let _ = fs::remove_dir_all(to);
            return Err(error);
        }
    }
    // The copy is complete, so leftovers of a locked original only waste space.
    let _ = fs::remove_dir_all(from);
    Ok(())
}

/// Point new installs at another folder and bring the installed games along.
pub fn set_games_dir(target: &Path) -> Result<Value, String> {
    let _turn = install::try_turn()
        .ok_or("Wait until the current install has finished before changing the folder.")?;
    fs::create_dir_all(target).map_err(|e| e.to_string())?;
    let games = games()?;
    // Held for the whole move, so no game can start or be removed half way.
    let _claims = games
        .iter()
        .map(launch::claim)
        .collect::<Result<Vec<_>, _>>()?;
    let mut moved = 0;
    for game in games {
        let from = folder(&game)?;
        if !from.is_dir() || from.parent() == Some(target) {
            continue;
        }
        let (Some(name), Some(id)) = (from.file_name(), game["id"].as_str()) else {
            continue;
        };
        if target.starts_with(&from) {
            return Err("The games folder cannot be inside an installed game.".into());
        }
        let to = target.join(name);
        let title = game["name"].as_str().unwrap_or(id);
        if to.exists() {
            return Err(format!(
                "Could not move {title}: {} already exists.",
                to.display()
            ));
        }
        move_dir(&from, &to).map_err(|e| format!("Could not move {title}: {e}"))?;
        // Saved per game, so an interrupted move leaves every entry pointing at real files.
        update_game(id, |entry| {
            let exe = Path::new(entry["exePath"].as_str().unwrap_or(""))
                .file_name()
                .map(|exe| to.join(exe));
            entry["installPath"] = json!(to);
            entry["exePath"] = json!(exe);
        })?;
        moved += 1;
    }
    let config_path = paths()?.config;
    let mut config = read_json(&config_path, json!({}));
    config["gamesDir"] = json!(target);
    atomic_json(&config_path, &config)?;
    Ok(json!({"ok": true, "moved": moved}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn old_entries_get_their_title_and_art() {
        let dir = std::env::temp_dir().join(format!("novaps5-details-{}", chrono_millis()));
        let sys = dir.join("app0/sce_sys");
        fs::create_dir_all(&sys).unwrap();
        fs::write(sys.join("pic0.png"), "png").unwrap();
        fs::write(
            sys.join("param.json"),
            r#"{"localizedParameters":{"defaultLanguage":"en-US","en-US":{"titleName":"Real Name"}}}"#,
        )
        .unwrap();
        let entry = |name: &str| json!({"name": name, "installPath": dir, "exePath": dir.join("PPSA1-app0.exe")});

        let mut old = entry("PPSA1-app0");
        assert!(fill_details(&mut old));
        assert_eq!((&old["name"], &old["hero"]), (&json!("Real Name"), &json!("app0/sce_sys/pic0.png")));
        assert!(!fill_details(&mut old));

        let mut renamed = entry("My name for it");
        fill_details(&mut renamed);
        assert_eq!(renamed["name"], "My name for it");
        fs::remove_dir_all(dir).unwrap();
    }
}
