use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{Emitter, Manager};

mod activity;
mod install;
mod launch;
mod library;
mod metadata;
mod modules;
mod saves;
mod store;
mod system;
mod trophies;

use system::command;

const RUNTIME_REPO: &str = "boykopovar/AnyPS5";
const APP_REPO: &str = "Houssem-DH/NovaPS5";

struct AppPaths {
    library: PathBuf,
    config: PathBuf,
}

fn user_library_dir() -> Result<PathBuf, String> {
    // Development builds can be pointed at a throwaway library.
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("NOVAPS5_LIBRARY") {
        return Ok(dir.into());
    }
    let docs = dirs::document_dir()
        .or_else(|| dirs_path("DOCUMENTS"))
        .or_else(|| {
            std::env::var_os("USERPROFILE")
                .map(PathBuf::from)
                .map(|p| p.join("Documents"))
        })
        .ok_or_else(|| "Could not locate the Documents folder".to_string())?;
    let old = docs.join("PS5 Library");
    Ok(if old.is_dir() {
        old
    } else {
        docs.join("NovaPS5 Library")
    })
}

fn dirs_path(key: &str) -> Option<PathBuf> {
    std::env::var_os(key).map(PathBuf::from)
}

fn paths() -> Result<AppPaths, String> {
    let root = user_library_dir()?;
    Ok(AppPaths {
        library: root.join("library.json"),
        config: root.join("config.json"),
    })
}

fn read_json(path: &Path, fallback: Value) -> Value {
    fs::read(path)
        .ok()
        .and_then(|bytes| {
            let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes);
            serde_json::from_slice(bytes).ok()
        })
        .unwrap_or(fallback)
}

/// A damaged index must never be mistaken for an empty one: the next save would erase it. Falls
/// back to the backup, and to `None` only when the file does not exist at all.
fn load_index(path: &Path) -> Result<Option<Value>, String> {
    let backup = path.with_extension("json.bak");
    for file in [path, backup.as_path()] {
        let data = read_json(file, Value::Null);
        if data.is_object() {
            return Ok(Some(data));
        }
    }
    if path.exists() {
        return Err(format!(
            "This file is damaged and has no usable backup: {}",
            path.display()
        ));
    }
    Ok(None)
}

pub(crate) fn atomic_json(path: &Path, value: &Value) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Invalid data path".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    // A damaged file must not replace the good backup.
    if read_json(path, Value::Null).is_object() {
        let _ = fs::copy(path, path.with_extension("json.bak"));
    }
    fs::rename(tmp, path).map_err(|e| e.to_string())
}

pub(crate) fn tools_directory(app: &tauri::AppHandle) -> PathBuf {
    let development_tools = std::env::current_dir()
        .unwrap_or_default()
        .join("resources/tools");
    if development_tools.join("relinker.exe").is_file() {
        return development_tools;
    }
    if let Ok(resources) = app.path().resource_dir() {
        let bundled = resources.join("tools");
        if bundled.join("relinker.exe").is_file() {
            return bundled;
        }
    }
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| PathBuf::from("NovaPS5"))
        .join("tools")
}

fn manifest_version(tools: &Path) -> Option<String> {
    let manifest: Value =
        serde_json::from_slice(&fs::read(tools.join("runtime.json")).ok()?).ok()?;
    manifest.get("version")?.as_str().map(str::to_owned)
}

fn safe_slug(value: &str) -> String {
    value
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-")
}

fn chrono_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

/// Run slow work (disk, network) off the UI thread. The HTTP client also needs a plain thread: it
/// panics on an async one.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("The operation stopped unexpectedly: {e}"))?
}

/// Let the page show covers from the games folder, which may be on any drive.
fn allow_artwork(app: &tauri::AppHandle) {
    if let Ok(dir) = library::games_dir() {
        let _ = app.asset_protocol_scope().allow_directory(dir, true);
    }
}

#[tauri::command]
fn app_info(app: tauri::AppHandle) -> Result<Value, String> {
    let docs = user_library_dir()?;
    let games = library::games_dir()?;
    let tools = tools_directory(&app);
    let bundled_python = app
        .path()
        .resource_dir()
        .ok()
        .as_ref()
        .map(|p| p.join("python/python.exe"));
    let python = bundled_python
        .filter(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("resources/python/python.exe"));
    let python_bundled = python.is_file();
    let libs_present = tools.join("libs").is_dir();
    Ok(json!({
        "toolsDir": tools, "appVersion": app.package_info().version.to_string(),
        "relinkerPresent": tools.join("relinker.exe").is_file(), "libsPresent": libs_present,
        "pythonPath": if python_bundled { Some(python) } else { None }, "pythonBundled": python_bundled,
        "libraryRoot": docs, "gamesDir": games, "runtimeVersion": manifest_version(&tools),
        "runtimeRepo": "boykopovar/AnyPS5", "appRepo": "Houssem-DH/NovaPS5"
    }))
}

#[tauri::command]
fn app_displays() -> Vec<Value> {
    system::displays()
}

#[tauri::command]
fn app_gpus() -> Vec<String> {
    system::gpus()
}

#[tauri::command]
fn app_system() -> Result<Value, String> {
    Ok(system::specs(&library::games_dir()?))
}

#[tauri::command]
async fn app_update_check() -> Result<Value, String> {
    blocking(|| {
        let current = env!("CARGO_PKG_VERSION");
        Ok(match latest_release(APP_REPO) {
            Ok(latest) if is_newer(&latest, current) => {
                json!({"status": "available", "currentVersion": current, "version": latest})
            }
            Ok(_) => json!({"status": "current", "currentVersion": current}),
            Err(error) => json!({"status": "error", "currentVersion": current,  "detail": error}),
        })
    })
    .await
}

fn is_newer(candidate: &str, current: &str) -> bool {
    let parts = |version: &str| -> Vec<u64> {
        version
            .split(['.', '-', '+'])
            .map_while(|part| part.parse().ok())
            .collect()
    };
    parts(candidate) > parts(current)
}

#[tauri::command]
fn library_list() -> Result<Vec<Value>, String> {
    let mut games = library::games()?;
    library::sort(&mut games);
    for game in &mut games {
        game["running"] = json!(launch::is_running(game));
    }
    Ok(games)
}

#[tauri::command]
async fn library_scan() -> Result<Value, String> {
    blocking(library::scan).await
}

#[tauri::command]
async fn game_launch(app: tauri::AppHandle, id: String) -> Result<(), String> {
    blocking(move || launch::launch(&app, &id)).await
}

#[tauri::command]
fn game_stop(id: String) -> Result<(), String> {
    launch::stop(&id)
}

/// How the player files a game. Only the fields that are sent change.
#[derive(serde::Deserialize)]
struct Details {
    favorite: Option<bool>,
    hidden: Option<bool>,
    collections: Option<Vec<String>>,
    notes: Option<String>,
}

#[tauri::command]
fn game_set_details(id: String, patch: Details) -> Result<Value, String> {
    let mut collections = patch.collections;
    if let Some(names) = &mut collections {
        for name in names.iter_mut() {
            *name = name.trim().to_owned();
        }
        if names.iter().any(|name| name.is_empty() || name.chars().count() > 40) {
            return Err("Enter a collection name of up to 40 characters.".into());
        }
        names.sort();
        names.dedup();
    }
    if patch.notes.as_ref().is_some_and(|notes| notes.len() > 100_000) {
        return Err("These notes are too long to save.".into());
    }
    library::update_game(&id, |game| {
        if let Some(favorite) = patch.favorite {
            game["favorite"] = json!(favorite);
        }
        if let Some(hidden) = patch.hidden {
            game["hidden"] = json!(hidden);
        }
        if let Some(collections) = collections {
            game["collections"] = json!(collections);
        }
        if let Some(notes) = patch.notes {
            game["notes"] = json!(notes);
        }
    })
}

#[tauri::command]
async fn game_trophies(id: String) -> Result<Vec<Value>, String> {
    blocking(move || trophies::read(&library::find(&id)?)).await
}

/// Runs of every game, and how far the player is with the trophies of the installed ones.
#[tauri::command]
async fn activity_overview() -> Result<Value, String> {
    blocking(|| {
        let mut recent = Vec::new();
        let mut progress = Vec::new();
        for game in library::games()? {
            // A game with a damaged trophy file must not hide the others.
            let list = trophies::read(&game).unwrap_or_default();
            if list.is_empty() {
                continue;
            }
            let total = list.len();
            let earned: Vec<Value> = list
                .into_iter()
                .filter(|trophy| trophy["unlockedAt"].is_u64())
                .collect();
            progress.push(json!({"gameId": game["id"], "total": total, "unlocked": earned.len()}));
            recent.extend(
                earned
                    .into_iter()
                    .map(|trophy| json!({"gameId": game["id"], "trophy": trophy})),
            );
        }
        recent.sort_by_key(|one| std::cmp::Reverse(one["trophy"]["unlockedAt"].as_u64()));
        recent.truncate(12);
        Ok(json!({"sessions": activity::sessions()?, "trophies": progress, "recentTrophies": recent}))
    })
    .await
}

#[tauri::command]
async fn game_saves(id: String) -> Result<Value, String> {
    blocking(move || saves::list(&library::find(&id)?)).await
}

/// False when there was nothing new to copy.
#[tauri::command]
async fn game_saves_back_up(id: String) -> Result<bool, String> {
    blocking(move || {
        let game = library::find(&id)?;
        let _claim = launch::claim(&game)?;
        saves::back_up(&game, false)
    })
    .await
}

#[tauri::command]
async fn game_saves_restore(id: String, name: String) -> Result<(), String> {
    blocking(move || {
        let game = library::find(&id)?;
        let _claim = launch::claim(&game)?;
        saves::restore(&game, &name)
    })
    .await
}

#[tauri::command]
async fn game_saves_delete(id: String, name: String) -> Result<(), String> {
    blocking(move || saves::delete(&library::find(&id)?, &name)).await
}

#[tauri::command]
fn game_set_graphics(id: String, patch: Value) -> Result<Value, String> {
    library::update_game(&id, |game| {
        if !game["graphics"].is_object() {
            game["graphics"] = json!({});
        }
        if let (Some(graphics), Some(patch)) = (game["graphics"].as_object_mut(), patch.as_object())
        {
            graphics.extend(patch.clone());
        }
    })
}

#[tauri::command]
fn game_set_compatibility(id: String, patch: Value) -> Result<Value, String> {
    let placeholders = patch["trophyData"] == "placeholders";
    launch::set_trophy_mode(&library::folder(&library::find(&id)?)?, placeholders)?;
    let mode = if placeholders {
        "placeholders"
    } else {
        "package"
    };
    library::update_game(&id, |game| {
        game["compatibility"] = json!({"trophyData": mode})
    })
}

#[tauri::command]
fn game_rename(id: String, name: String) -> Result<Value, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 90 {
        return Err("Enter a name of up to 90 characters.".into());
    }
    library::update_game(&id, |game| {
        game["name"] = json!(name);
        game["customName"] = json!(true);
    })
}

#[tauri::command]
fn game_open_folder(id: String) -> Result<(), String> {
    command("explorer.exe")
        .arg(library::folder(&library::find(&id)?)?)
        .spawn()
        .map(drop)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn game_clear_shader_cache(id: String) -> Result<Value, String> {
    blocking(move || {
        let dir = library::folder(&library::find(&id)?)?.join("shader_cache");
        let size = library::dir_size(&dir);
        if dir.exists() {
            fs::remove_dir_all(dir).map_err(|e| format!("Close the game first: {e}"))?;
        }
        Ok(json!({"ok": true, "freedBytes": size}))
    })
    .await
}

#[tauri::command]
fn game_performance(id: String) -> Result<Value, String> {
    let path = library::folder(&library::find(&id)?)?.join("app0/sce_sys/param.json");
    let parsed: Value = match fs::read(path)
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
    {
        Some(value) => value,
        None => {
            return Ok(
                json!({"attribute3":null,"highFrameRate":null,"source":"none","detail":"NovaPS5 could not read this game’s app0/sce_sys/param.json, so its 120 Hz output flag is unknown."}),
            )
        }
    };
    let value = parsed.get("attribute3").and_then(Value::as_u64);
    Ok(
        json!({"attribute3":value,"highFrameRate":value.map(|v| v & 0x40 != 0),"source":"param.json","detail":if value.is_none() { Some("attribute3 is missing or invalid" ) } else { None }}),
    )
}

#[tauri::command]
fn game_session(id: String) -> Value {
    launch::session(&id)
}

#[tauri::command]
async fn game_diagnostics(app: tauri::AppHandle, id: String) -> Result<Value, String> {
    blocking(move || launch::diagnostics(&app, &library::find(&id)?)).await
}

/// Screenshots the player took with F12, newest first.
#[tauri::command]
async fn game_screenshots(id: String) -> Result<Vec<Value>, String> {
    blocking(move || {
        let dir = library::folder(&library::find(&id)?)?.join(install::SCREENSHOTS);
        let mut shots: Vec<(u64, Value)> = fs::read_dir(dir)
            .into_iter()
            .flatten()
            .flatten()
            .filter(|entry| entry.path().extension().is_some_and(|ext| ext == "png"))
            .map(|entry| {
                let taken = entry
                    .metadata()
                    .and_then(|meta| meta.modified())
                    .ok()
                    .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |age| age.as_millis() as u64);
                let name = entry.file_name().to_string_lossy().to_string();
                let file = format!("{}/{name}", install::SCREENSHOTS);
                (taken, json!({"file": file, "name": name, "takenAt": taken}))
            })
            .collect();
        shots.sort_by_key(|(taken, _)| std::cmp::Reverse(*taken));
        Ok(shots.into_iter().map(|(_, shot)| shot).collect())
    })
    .await
}

#[tauri::command]
fn game_trophy_package(id: String) -> Result<Value, String> {
    let dir = library::folder(&library::find(&id)?)?.join("app0/sce_sys/trophy2");
    let mut files = Vec::new();
    for entry in fs::read_dir(&dir).into_iter().flatten().flatten() {
        let file = entry.file_name().to_string_lossy().to_string();
        let lower = file.to_ascii_lowercase();
        let disabled = lower.ends_with(".ucp.disabled");
        if lower.starts_with("trophy") && (disabled || lower.ends_with(".ucp")) {
            files.push(json!({
                "file": file, "packageName": file.trim_end_matches(".disabled"), "disabled": disabled,
                "sizeBytes": entry.metadata().map(|m| m.len()).unwrap_or(0),
                "trophyCount": null, "idRange": null,
            }));
        }
    }
    Ok(json!({"dir": dir, "files": files}))
}

#[tauri::command]
async fn game_remove(id: String) -> Result<Value, String> {
    blocking(move || {
        let game = library::find(&id)?;
        let _claim = launch::claim(&game)?;
        let folder = library::folder(&game)?;
        // Files first: if one is locked the game stays listed and removing it can be retried.
        if folder.exists() {
            fs::remove_dir_all(&folder)
                .map_err(|e| format!("Could not delete the game files: {e}"))?;
        }
        library::update(|games| {
            games.retain(|game| game["id"] != id.as_str());
            Ok(())
        })?;
        store::forget_install(&id)?;
        Ok(json!({"ok": true}))
    })
    .await
}

#[tauri::command]
async fn game_detect(source_path: String) -> Result<Value, String> {
    blocking(move || Ok(install::detect(Path::new(&source_path)))).await
}

#[tauri::command]
fn install_start(app: tauri::AppHandle, req: install::ImportRequest) -> Value {
    install::start(app, req)
}

#[tauri::command]
async fn settings_set_games_dir(app: tauri::AppHandle, dir: String) -> Result<Value, String> {
    let result = blocking(move || library::set_games_dir(Path::new(&dir))).await;
    allow_artwork(&app);
    result
}

#[tauri::command]
fn store_regions() -> Vec<Value> {
    store::regions()
}
#[tauri::command]
fn store_settings_get() -> Result<Value, String> {
    store::settings()
}
#[tauri::command]
fn store_settings_set(patch: Value) -> Result<Value, String> {
    store::set_settings(&patch)
}
#[tauri::command]
async fn store_search(query: Option<store::StoreQuery>) -> Result<Value, String> {
    blocking(move || store::search(query.unwrap_or_default())).await
}
#[tauri::command]
async fn store_featured() -> Result<Value, String> {
    blocking(store::featured).await
}
#[tauri::command]
fn store_library() -> Result<Vec<Value>, String> {
    store::library()
}
#[tauri::command]
fn store_add(game: Value) -> Result<Vec<Value>, String> {
    store::add(game)
}
#[tauri::command]
fn store_remove(id: String) -> Result<Vec<Value>, String> {
    store::remove(&id)
}
#[tauri::command]
fn store_set_download(id: String, url: Option<String>) -> Result<Vec<Value>, String> {
    store::set_download(&id, url)
}
#[tauri::command]
fn store_install(
    app: tauri::AppHandle,
    id: String,
    target: Option<String>,
) -> Result<Value, String> {
    store::start(app, id, target)
}
#[tauri::command]
fn store_cancel(job_id: String) -> Value {
    store::cancel(job_id);
    json!({"ok": true})
}

/// Newest release tag of a repository. Follows the release page redirect because the GitHub API
/// is rate limited per IP address.
fn latest_release(repo: &str) -> Result<String, String> {
    let response = reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("NovaPS5")
        .build()
        .and_then(|client| {
            client
                .get(format!("https://github.com/{repo}/releases/latest"))
                .send()
        })
        .and_then(|response| response.error_for_status())
        .map_err(|e| format!("GitHub could not be reached: {e}"))?;
    let (_, tag) = response
        .url()
        .path()
        .split_once("/releases/tag/")
        .ok_or("No release has been published yet")?;
    Ok(tag.trim_start_matches('v').to_owned())
}

#[tauri::command]
async fn runtime_bootstrap(app: tauri::AppHandle) -> Result<Value, String> {
    // Blocking HTTP and a long download: neither may run on the UI or async threads.
    blocking(move || bootstrap_runtime(&app)).await
}

fn bootstrap_runtime(app: &tauri::AppHandle) -> Result<Value, String> {
    let tools = tools_directory(app);
    let ready = tools.join("relinker.exe").is_file()
        && fs::read_dir(tools.join("libs"))
            .map(|items| {
                items
                    .flatten()
                    .any(|item| item.path().extension().is_some_and(|ext| ext == "prx"))
            })
            .unwrap_or(false);
    let version = manifest_version(&tools);
    // An installed runtime is replaced only when a newer release is known to exist, so being
    // offline never blocks startup. A runtime without a manifest was placed by hand: keep it.
    let latest = (ready && version.is_some()).then(|| latest_release(RUNTIME_REPO));
    let problem = latest
        .as_ref()
        .and_then(|latest| latest.as_ref().err().cloned());
    let update = latest.is_some_and(|latest| latest.is_ok_and(|latest| Some(latest) != version));
    if ready && !update {
        let _ = app.emit("bootstrap:step", json!({"id":"check","label":"Checking conversion runtime","status":"done","detail":format!("Runtime v{} is ready",version.as_deref().unwrap_or("installed"))}));
        let _ = app.emit(
            "bootstrap:step",
            json!({"id":"ready","label":"Runtime ready","status":"done"}),
        );
        return Ok(json!({"ok":true,"runtimeVersion":version,"updated":false,"error":problem}));
    }
    let _ = app.emit(
        "bootstrap:step",
        json!({"id":"check","label":"Checking conversion runtime","status":"done"}),
    );
    let _ = app.emit(
        "bootstrap:step",
        json!({"id":"download","label":"Downloading AnyPS5 runtime","status":"active"}),
    );
    #[cfg(not(target_os = "windows"))]
    return Ok(
        json!({"ok":false,"runtimeVersion":null,"updated":false,"error":"The AnyPS5 runtime bootstrap currently requires Windows PowerShell."}),
    );
    #[cfg(target_os = "windows")]
    {
        let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
        let script = resources.join("bootstrap-runtime.ps1");
        let unwrap = resources.join("unwrap_self.py");
        let result = command("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(script)
            .arg("-TargetDir")
            .arg(&tools)
            .arg("-UnwrapScript")
            .arg(unwrap)
            .output()
            .map_err(|e| format!("Could not start runtime setup: {e}"))?;
        if !result.status.success() {
            let stderr = String::from_utf8_lossy(&result.stderr).trim().to_string();
            let stdout = String::from_utf8_lossy(&result.stdout).trim().to_string();
            let error = if !stderr.is_empty() { stderr } else { stdout };
            let _ = app.emit("bootstrap:step", json!({"id":"download","label":"Downloading AnyPS5 runtime","status":"error","detail":error}));
            if update {
                // The script swaps atomically, so the previous runtime is still usable.
                return Ok(
                    json!({"ok":true,"runtimeVersion":version,"updated":false,"error":error}),
                );
            }
            return Ok(json!({"ok":false,"runtimeVersion":null,"updated":false,"error":error}));
        }
        let version = manifest_version(&tools);
        let _ = app.emit(
            "bootstrap:step",
            json!({"id":"ready","label":"Runtime ready","status":"done","detail":version}),
        );
        Ok(json!({"ok":true,"runtimeVersion":version,"updated":true}))
    }
}

#[tauri::command]
fn open_external(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Only web links can be opened externally".into());
    }
    #[cfg(target_os = "windows")]
    {
        command("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        command("open")
            .arg(url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        command("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn open_display_settings() -> Result<(), String> {
    command("explorer.exe")
        .arg("ms-settings:display")
        .spawn()
        .map(drop)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn window_minimize(window: tauri::Window) -> Result<(), String> {
    window.minimize().map_err(|e| e.to_string())
}
#[tauri::command]
fn window_toggle_maximize(window: tauri::Window) -> Result<(), String> {
    if window.is_maximized().map_err(|e| e.to_string())? {
        window.unmaximize()
    } else {
        window.maximize()
    }
    .map_err(|e| e.to_string())
}
#[tauri::command]
fn window_close(window: tauri::Window) -> Result<(), String> {
    window.close().map_err(|e| e.to_string())
}
#[tauri::command]
fn window_set_fullscreen(window: tauri::Window, on: bool) -> Result<(), String> {
    window.set_fullscreen(on).map_err(|e| e.to_string())
}
#[tauri::command]
fn window_start_dragging(window: tauri::Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

/// While the window is minimized (a game is usually running), ask WebView2 to trim its
/// memory; restoring the window puts it back to normal.
#[cfg(windows)]
fn lighten_when_minimized(window: &tauri::Window) {
    use tauri::Manager;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
        COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows_core::Interface;

    let low = window.is_minimized().unwrap_or(false);
    let Some(webview) = window.get_webview_window(window.label()) else {
        return;
    };
    let _ = webview.with_webview(move |platform| unsafe {
        let level = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        // Older WebView2 runtimes lack ICoreWebView2_19; they simply keep the normal level.
        if let Ok(core) = platform.controller().CoreWebView2() {
            if let Ok(core) = core.cast::<ICoreWebView2_19>() {
                let _ = core.SetMemoryUsageTargetLevel(level);
            }
        }
    });
}

#[cfg(not(windows))]
fn lighten_when_minimized(_window: &tauri::Window) {}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            allow_artwork(app.handle());
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if library::refresh_details() == Ok(true) {
                    let _ = handle.emit("library:changed", ());
                }
                install::sweep_leftovers();
                store::reset_interrupted();
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Resized(_) = event {
                lighten_when_minimized(window);
            }
        })
        .invoke_handler(tauri::generate_handler![
            app_info,
            app_displays,
            app_gpus,
            app_system,
            app_update_check,
            library_list,
            library_scan,
            game_launch,
            game_stop,
            game_set_details,
            game_trophies,
            game_saves,
            game_saves_back_up,
            game_saves_restore,
            game_saves_delete,
            activity_overview,
            game_set_graphics,
            game_set_compatibility,
            game_rename,
            game_open_folder,
            game_clear_shader_cache,
            game_performance,
            game_session,
            game_diagnostics,
            game_screenshots,
            game_trophy_package,
            game_remove,
            game_detect,
            install_start,
            settings_set_games_dir,
            store_regions,
            store_settings_get,
            store_settings_set,
            store_search,
            store_featured,
            store_library,
            store_add,
            store_remove,
            store_set_download,
            store_install,
            store_cancel,
            runtime_bootstrap,
            open_external,
            open_display_settings,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_set_fullscreen,
            window_start_dragging,
        ])
        .run(tauri::generate_context!())
        .expect("failed to launch NovaPS5 desktop app");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions_by_number() {
        assert!(is_newer("0.1.10", "0.1.9"));
        assert!(!is_newer("0.1.3", "0.1.3"));
        assert!(!is_newer("0.1.2", "0.1.3"));
    }
}
