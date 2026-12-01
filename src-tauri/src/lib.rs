use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::{Mutex, OnceLock},
};
use tauri::Manager;

#[derive(Clone)]
pub(crate) struct AppPaths {
    pub(crate) library: PathBuf,
    config: PathBuf,
}

fn user_library_dir() -> Result<PathBuf, String> {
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

pub(crate) fn atomic_json(path: &Path, value: &Value) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "Invalid data path".to_string())?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::copy(path, path.with_extension("json.bak"));
    }
    fs::rename(tmp, path).map_err(|e| e.to_string())
}

pub(crate) fn library_data() -> Result<(AppPaths, Value), String> {
    let paths = paths()?;
    let mut data = read_json(&paths.library, json!({"games": []}));
    if !data.get("games").is_some_and(Value::is_array) {
        data["games"] = json!([]);
    }
    Ok((paths, data))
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

static SESSIONS: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();
fn sessions() -> &'static Mutex<HashMap<String, Value>> {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn game_folder(game: &Value) -> Result<PathBuf, String> {
    game.get("installPath")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .ok_or_else(|| "Game entry has no install path".to_string())
}

#[tauri::command]
fn app_info(app: tauri::AppHandle) -> Result<Value, String> {
    let paths = paths()?;
    let cfg = read_json(&paths.config, json!({}));
    let docs = user_library_dir()?;
    let games = cfg
        .get("gamesDir")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .unwrap_or_else(|| docs.join("games"));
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
fn library_list() -> Result<Vec<Value>, String> {
    let (_, mut data) = library_data()?;
    let games = data["games"].as_array_mut().expect("normalized game array");
    games.sort_by(|a, b| {
        b["installedAt"]
            .as_i64()
            .unwrap_or(0)
            .cmp(&a["installedAt"].as_i64().unwrap_or(0))
    });
    Ok(games.clone())
}

#[tauri::command]
fn game_launch(app: tauri::AppHandle, id: String) -> Result<Value, String> {
    let (_, data) = library_data()?;
    let game = data["games"]
        .as_array()
        .and_then(|games| games.iter().find(|g| g["id"] == id))
        .ok_or_else(|| "Game not found in library".to_string())?;
    let exe = game
        .get("exePath")
        .and_then(Value::as_str)
        .ok_or_else(|| "Game executable is missing".to_string())?;
    if !Path::new(exe).is_file() {
        return Err("Game executable is missing from its install folder".into());
    }
    let graphics = game.get("graphics").cloned().unwrap_or_else(|| json!({}));
    let mut child = Command::new(exe);
    child.current_dir(game_folder(game)?);
    child.env(
        "ANYPS5_PRESENT_MODE",
        graphics
            .get("presentMode")
            .and_then(Value::as_str)
            .unwrap_or("fifo"),
    );
    if let Some(gpu) = graphics
        .get("gpu")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
    {
        child.env("ANYPS5_GPU", gpu);
    }
    if graphics.get("overlay").and_then(Value::as_bool) == Some(true) {
        child.env("ANYPS5_OVERLAY", "1").env(
            "ANYPS5_OVERLAY_POS",
            graphics
                .get("overlayPosition")
                .and_then(Value::as_str)
                .unwrap_or("tl"),
        );
    }
    if graphics.get("shaderCache").and_then(Value::as_bool) == Some(false) {
        child.env("ANYPS5_NO_SHADER_CACHE", "1");
    }
    if graphics.get("gpuProfile").and_then(Value::as_bool) == Some(true) {
        child.env("APS5_PROFILE_GPU", "1");
    }
    if graphics.get("drawProfile").and_then(Value::as_bool) == Some(true) {
        child.env("APS5_PROFILE_DRAW", "1");
    }
    let telemetry = graphics.get("telemetry").and_then(Value::as_bool) != Some(false);
    let mut telemetry_path = None;
    if telemetry {
        if let Ok(root) = app.path().app_data_dir() {
            let folder = root
                .join("telemetry")
                .join(&id)
                .join(chrono_millis().to_string());
            if fs::create_dir_all(&folder).is_ok() {
                child.env("APS5_VIDEOOUT_TELEMETRY_DIR", &folder);
                telemetry_path = Some(folder.join("videoout.jsonl"));
            }
        }
    }
    let mut process = child
        .spawn()
        .map_err(|e| format!("Could not launch game: {e}"))?;
    let pid = process.id();
    sessions().lock().map_err(|e| e.to_string())?.insert(id.clone(), json!({
        "active":true,"pid":pid,"startedAt":chrono_millis(),"endedAt":null,"telemetry":telemetry_path.is_some(),"telemetryPath":telemetry_path,"samples":[],"dropped":0,"lastSampleAt":null
    }));
    let game_id = id.clone();
    std::thread::spawn(move || {
        if process.wait().is_ok() {
            if let Ok(mut state) = sessions().lock() {
                if let Some(session) = state.get_mut(&game_id) {
                    session["active"] = json!(false);
                    session["endedAt"] = json!(chrono_millis());
                }
            }
        }
    });
    let (paths, mut data) = library_data()?;
    if let Some(game) = data["games"]
        .as_array_mut()
        .and_then(|games| games.iter_mut().find(|g| g["id"] == id))
    {
        game["lastPlayedAt"] = json!(chrono_millis());
        atomic_json(&paths.library, &data)?;
    }
    Ok(json!({"ok": true}))
}

#[tauri::command]
fn game_set_graphics(id: String, patch: Value) -> Result<Value, String> {
    let (paths, mut data) = library_data()?;
    let game = data["games"]
        .as_array_mut()
        .and_then(|games| games.iter_mut().find(|g| g["id"] == id))
        .ok_or_else(|| "Game not found in library".to_string())?;
    let mut graphics = game.get("graphics").cloned().unwrap_or_else(|| json!({"presentMode":"fifo","gpu":null,"overlay":false,"overlayPosition":"tl","shaderCache":true,"gpuProfile":false,"drawProfile":false,"telemetry":true}));
    if let (Some(dst), Some(src)) = (graphics.as_object_mut(), patch.as_object()) {
        dst.extend(src.clone());
    }
    game["graphics"] = graphics;
    let result = game.clone();
    atomic_json(&paths.library, &data)?;
    Ok(result)
}

#[tauri::command]
fn game_set_compatibility(id: String, patch: Value) -> Result<Value, String> {
    let (paths, mut data) = library_data()?;
    let game = data["games"]
        .as_array_mut()
        .and_then(|games| games.iter_mut().find(|g| g["id"] == id))
        .ok_or_else(|| "Game not found in library".to_string())?;
    let mode = patch
        .get("trophyData")
        .and_then(Value::as_str)
        .unwrap_or("package");
    let trophy_dir = game_folder(game)?.join("app0/sce_sys/trophy2");
    if trophy_dir.is_dir() {
        for entry in fs::read_dir(&trophy_dir)
            .map_err(|e| e.to_string())?
            .flatten()
        {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let is_package = name.to_ascii_lowercase().starts_with("trophy")
                && name.to_ascii_lowercase().ends_with(".ucp");
            let is_disabled = name.to_ascii_lowercase().ends_with(".ucp.disabled");
            if mode == "placeholders" && is_package {
                fs::rename(&path, path.with_file_name(format!("{name}.disabled")))
                    .map_err(|e| e.to_string())?;
            } else if mode != "placeholders" && is_disabled {
                fs::rename(
                    &path,
                    path.with_file_name(name.trim_end_matches(".disabled")),
                )
                .map_err(|e| e.to_string())?;
            }
        }
    }
    let mut compatibility = game
        .get("compatibility")
        .cloned()
        .unwrap_or_else(|| json!({}));
    compatibility["trophyData"] = json!(if mode == "placeholders" {
        "placeholders"
    } else {
        "package"
    });
    game["compatibility"] = compatibility;
    let result = game.clone();
    atomic_json(&paths.library, &data)?;
    Ok(result)
}

#[tauri::command]
fn game_clear_shader_cache(id: String) -> Result<Value, String> {
    let (_, data) = library_data()?;
    let game = data["games"]
        .as_array()
        .and_then(|games| games.iter().find(|g| g["id"] == id))
        .ok_or_else(|| "Game not found in library".to_string())?;
    let dir = game_folder(game)?.join("shader_cache");
    let size = if dir.is_dir() { dir_size(&dir) } else { 0 };
    if dir.exists() {
        fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(json!({"ok":true,"freedBytes":size}))
}

fn dir_size(path: &Path) -> u64 {
    fs::read_dir(path)
        .ok()
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| {
            if entry.path().is_dir() {
                dir_size(&entry.path())
            } else {
                entry.metadata().map(|m| m.len()).unwrap_or(0)
            }
        })
        .sum()
}

#[tauri::command]
fn game_performance(id: String) -> Result<Value, String> {
    let (_, data) = library_data()?;
    let game = data["games"]
        .as_array()
        .and_then(|games| games.iter().find(|g| g["id"] == id))
        .ok_or_else(|| "Game not found in library".to_string())?;
    let path = game_folder(game)?.join("app0/sce_sys/param.json");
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
    let Ok(mut all) = sessions().lock() else {
        return json!({"active":false,"telemetry":false,"samples":[],"dropped":0});
    };
    let Some(session) = all.get_mut(&id) else {
        return json!({"active":false,"telemetry":false,"samples":[],"dropped":0});
    };
    if let Some(path) = session
        .get("telemetryPath")
        .and_then(Value::as_str)
        .map(PathBuf::from)
    {
        if let Ok(contents) = fs::read_to_string(path) {
            let mut samples = Vec::new();
            let mut dropped = 0u64;
            for line in contents
                .lines()
                .rev()
                .take(400)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
            {
                let Ok(event) = serde_json::from_str::<Value>(line) else {
                    continue;
                };
                if event["ev"] == "present" {
                    if let (Some(time), Some(fps)) = (event["t_ns"].as_u64(), event["fps"].as_f64())
                    {
                        samples.push(json!({"t":time/1_000_000,"fps":fps.max(0.0)}));
                    }
                } else if event["ev"] == "drops" {
                    dropped = dropped.max(event["dropped"].as_u64().unwrap_or(0));
                }
            }
            if samples.len() > 240 {
                samples = samples.split_off(samples.len() - 240);
            }
            if samples.len() > session["samples"].as_array().map(Vec::len).unwrap_or(0) {
                session["lastSampleAt"] = json!(chrono_millis());
            }
            session["samples"] = json!(samples);
            session["dropped"] = json!(dropped);
        }
    }
    let mut result = session.clone();
    if let Some(object) = result.as_object_mut() {
        object.remove("telemetryPath");
    }
    result
}

#[tauri::command]
fn game_trophy_package(id: String) -> Result<Value, String> {
    let (_, data) = library_data()?;
    let game = data["games"]
        .as_array()
        .and_then(|games| games.iter().find(|g| g["id"] == id))
        .ok_or_else(|| "Game not found in library".to_string())?;
    let dir = game_folder(game)?.join("app0/sce_sys/trophy2");
    let mut files = Vec::new();
    if dir.is_dir() {
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())?.flatten() {
            let file = entry.file_name().to_string_lossy().to_string();
            let lower = file.to_ascii_lowercase();
            if !lower.starts_with("trophy")
                || !(lower.ends_with(".ucp") || lower.ends_with(".ucp.disabled"))
            {
                continue;
            }
            let disabled = lower.ends_with(".disabled");
            let package = if disabled {
                file.trim_end_matches(".disabled").to_owned()
            } else {
                file.clone()
            };
            files.push(json!({"file":file,"packageName":package,"disabled":disabled,"sizeBytes":entry.metadata().map(|m|m.len()).unwrap_or(0),"trophyCount":null,"idRange":null}));
        }
    }
    Ok(json!({"dir":dir,"files":files}))
}

#[tauri::command]
fn app_displays() -> Vec<Value> {
    vec![
        json!({"id":1,"label":"Primary display","width":1920,"height":1080,"refreshRate":60,"scaleFactor":1,"primary":true}),
    ]
}

fn store_file() -> Result<PathBuf, String> {
    Ok(user_library_dir()?.join("store.json"))
}
fn empty_store() -> Value {
    json!({"settings":{"region":"GB","language":"en","catalogUrl":null},"entries":[]})
}
fn read_store() -> Result<(PathBuf, Value), String> {
    let path = store_file()?;
    let mut data = read_json(&path, empty_store());
    if !data.get("settings").is_some_and(Value::is_object) {
        data["settings"] = empty_store()["settings"].clone();
    }
    if !data.get("entries").is_some_and(Value::is_array) {
        data["entries"] = json!([]);
    }
    Ok((path, data))
}
fn save_store(path: &Path, data: &Value) -> Result<(), String> {
    atomic_json(path, data)
}

#[tauri::command]
fn store_regions() -> Vec<Value> {
    [
        ("GB", "en", "United Kingdom"),
        ("IE", "en", "Ireland"),
        ("DE", "de", "Germany"),
        ("FR", "fr", "France"),
        ("ES", "es", "Spain"),
        ("IT", "it", "Italy"),
        ("NL", "nl", "Netherlands"),
        ("AT", "de", "Austria"),
        ("CH", "de", "Switzerland"),
        ("AU", "en", "Australia"),
        ("JP", "ja", "Japan"),
        ("US", "en", "United States"),
    ]
    .iter()
    .map(|(code, language, label)| json!({"code":code,"language":language,"label":label}))
    .collect()
}

#[tauri::command]
fn store_settings_get() -> Result<Value, String> {
    Ok(read_store()?.1["settings"].clone())
}

#[tauri::command]
fn store_settings_set(patch: Value) -> Result<Value, String> {
    let (path, mut data) = read_store()?;
    if let (Some(settings), Some(patch)) = (data["settings"].as_object_mut(), patch.as_object()) {
        settings.extend(patch.clone());
    }
    save_store(&path, &data)?;
    Ok(data["settings"].clone())
}

#[tauri::command]
fn store_library() -> Result<Vec<Value>, String> {
    let mut entries = read_store()?.1["entries"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    entries.sort_by(|a, b| {
        b["addedAt"]
            .as_u64()
            .unwrap_or(0)
            .cmp(&a["addedAt"].as_u64().unwrap_or(0))
    });
    Ok(entries)
}

#[tauri::command]
fn store_add(game: Value) -> Result<Vec<Value>, String> {
    let id = game
        .get("id")
        .and_then(Value::as_str)
        .ok_or_else(|| "Store entry has no id".to_string())?
        .to_owned();
    let (path, mut data) = read_store()?;
    let entries = data["entries"]
        .as_array_mut()
        .expect("entry array normalized");
    if let Some(entry) = entries.iter_mut().find(|entry| entry["game"]["id"] == id) {
        let previous_url = entry["game"]["downloadUrl"].clone();
        let mut next = game;
        if next["downloadUrl"].is_null() {
            next["downloadUrl"] = previous_url;
        }
        entry["game"] = next;
    } else {
        entries.push(json!({"game":game,"addedAt":chrono_millis(),"status":"wishlist"}));
    }
    save_store(&path, &data)?;
    store_library()
}

#[tauri::command]
fn store_remove(id: String) -> Result<Vec<Value>, String> {
    let (path, mut data) = read_store()?;
    data["entries"]
        .as_array_mut()
        .expect("entry array normalized")
        .retain(|entry| entry["game"]["id"] != id);
    save_store(&path, &data)?;
    store_library()
}

#[tauri::command]
fn store_set_download(id: String, url: Option<String>) -> Result<Vec<Value>, String> {
    let (path, mut data) = read_store()?;
    let entry = data["entries"]
        .as_array_mut()
        .and_then(|entries| entries.iter_mut().find(|e| e["game"]["id"] == id))
        .ok_or_else(|| {
            "Add this game to your library before giving it a download URL.".to_string()
        })?;
    entry["game"]["downloadUrl"] = json!(url.filter(|value| !value.trim().is_empty()));
    save_store(&path, &data)?;
    store_library()
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct StoreQuery {
    text: Option<String>,
    genre: Option<String>,
    offset: Option<usize>,
    size: Option<usize>,
}

fn store_region() -> Result<(String, String), String> {
    let settings = store_settings_get()?;
    let code = settings["region"].as_str().unwrap_or("GB").to_uppercase();
    let language = settings["language"].as_str().unwrap_or("en").to_lowercase();
    Ok((code, language))
}

fn parse_store_product(link: &Value, region: &str, language: &str) -> Option<Value> {
    let id = link["id"].as_str()?;
    if link["top_category"] == "add_on" {
        return None;
    }
    let platforms = link["playable_platform"].as_array()?;
    if !platforms.iter().any(|p| {
        p.as_str()
            .unwrap_or("")
            .to_ascii_lowercase()
            .contains("ps5")
    }) {
        return None;
    }
    let name = link
        .get("name")
        .or_else(|| link.get("title_name"))?
        .as_str()?
        .trim();
    if name.is_empty() {
        return None;
    }
    let images = link["images"].as_array()?;
    let find_image = |types: &[u64]| -> Option<String> {
        types.iter().find_map(|wanted| {
            images
                .iter()
                .find(|img| img["type"].as_u64() == Some(*wanted))
                .and_then(|img| img["url"].as_str())
                .map(str::to_owned)
        })
    };
    let cover = find_image(&[10, 1, 12, 13])?;
    let title_id = id
        .find("PPSA")
        .or_else(|| id.find("CUSA"))
        .map(|index| {
            id[index..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric())
                .take(9)
                .collect::<String>()
        })
        .filter(|v| v.len() == 9);
    let mut genres = Vec::new();
    let values = link
        .pointer("/metadata/genre/values")
        .or_else(|| link.pointer("/metadata/game_genre/values"))
        .and_then(Value::as_array);
    if let Some(values) = values {
        for value in values {
            if let Some(raw) = value.as_str() {
                let label = match raw.to_ascii_uppercase().as_str() {
                    "ROLE_PLAYING_GAMES" => "RPG",
                    "MUSICRHYTHM" => "Music/Rhythm",
                    _ => raw,
                };
                if !genres.iter().any(|g| g == label) {
                    genres.push(label.to_owned());
                }
            }
        }
    }
    let locale = format!("{}-{}", language, region).to_ascii_lowercase();
    Some(
        json!({"id":format!("psn:{id}"),"source":"psn","name":name,"titleId":title_id,"publisher":link["provider_name"].as_str(),"genres":genres,"releaseDate":link["release_date"].as_str(),"coverUrl":cover,"heroUrl":find_image(&[12,13,14,10]),"sizeBytes":null,"downloadUrl":null,"sha256":null,"storeUrl":format!("https://store.playstation.com/{locale}/product/{id}")}),
    )
}

#[tauri::command]
fn store_query(query: Option<StoreQuery>) -> Result<Value, String> {
    let query = query.unwrap_or_default();
    let (region, language) = store_region()?;
    let offset = query.offset.unwrap_or(0);
    let size = query.size.unwrap_or(36).clamp(1, 100);
    let text = query.text.unwrap_or_default().trim().to_owned();
    let mut url = if text.is_empty() {
        reqwest::Url::parse(&format!("https://store.playstation.com/store/api/chihiro/00_09_000/container/{region}/{language}/999/STORE-MSF75508-FULLGAMES")).map_err(|e|e.to_string())?
    } else {
        let encoded: String = url::form_urlencoded::byte_serialize(
            text.replace(['\'', '’', '™', '®', '©'], "").as_bytes(),
        )
        .collect();
        reqwest::Url::parse(&format!("https://store.playstation.com/store/api/chihiro/00_09_000/tumbler/{region}/{language}/999/{encoded}")).map_err(|e|e.to_string())?
    };
    {
        let mut params = url.query_pairs_mut();
        params
            .append_pair("size", &size.to_string())
            .append_pair("start", &offset.to_string());
        if text.is_empty() {
            params
                .append_pair("game_content_type", "games")
                .append_pair("platform", "ps5")
                .append_pair("sort", "release_date")
                .append_pair("direction", "desc");
            if let Some(genre) = query.genre.as_deref() {
                params.append_pair("genre", genre);
            } else {
                params.append_pair("release_date", "last_30_days");
            }
        } else {
            params.append_pair("mode", "game");
            if let Some(genre) = query.genre.as_deref() {
                params.append_pair("genre", genre);
            }
        }
    }
    let response = reqwest::blocking::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .user_agent("NovaPS5")
        .build()
        .map_err(|e| e.to_string())?
        .get(url)
        .send()
        .map_err(|e| format!("PlayStation Store unavailable: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("PlayStation Store returned {}", response.status()));
    }
    let root: Value = response
        .json()
        .map_err(|e| format!("Invalid PlayStation Store response: {e}"))?;
    let mut games = Vec::<Value>::new();
    if let Some(links) = root["links"].as_array() {
        for link in links {
            if let Some(game) = parse_store_product(link, &region, &language) {
                if let Some(genre) = query.genre.as_deref() {
                    let wanted = genre.replace('_', " ").to_ascii_lowercase();
                    if !game["genres"].as_array().is_some_and(|genres| {
                        genres
                            .iter()
                            .any(|g| g.as_str().unwrap_or("").to_ascii_lowercase() == wanted)
                    }) {
                        continue;
                    }
                }
                if !games.iter().any(|other| other["id"] == game["id"]) {
                    games.push(game);
                }
            }
        }
    }
    let total = root["total_results"].as_u64().unwrap_or(games.len() as u64) as usize;
    Ok(
        json!({"games":games,"total":total.max(offset+games.len()),"offset":offset,"size":size,"hasMore":offset+size<total,"region":region}),
    )
}

#[tauri::command]
fn store_browse(query: Option<StoreQuery>) -> Result<Value, String> {
    store_query(query)
}
#[tauri::command]
fn store_search(query: Option<StoreQuery>) -> Result<Value, String> {
    store_query(query)
}
#[tauri::command]
fn store_featured() -> Result<Vec<Value>, String> {
    Ok(store_browse(Some(StoreQuery {
        size: Some(10),
        ..Default::default()
    }))?["games"]
        .as_array()
        .cloned()
        .unwrap_or_default())
}

#[tauri::command]
fn store_install_local(
    app: tauri::AppHandle,
    id: String,
    source_path: String,
) -> Result<Value, String> {
    let entries = store_library()?;
    let entry = entries
        .iter()
        .find(|entry| entry["game"]["id"] == id)
        .ok_or_else(|| "Add this game to your library first.".to_string())?;
    install::start(
        app,
        install::ImportRequest {
            source_path,
            name: entry["game"]["name"].as_str().map(str::to_owned),
        },
    )
}

#[tauri::command]
fn store_download(app: tauri::AppHandle, id: String, url: Option<String>) -> Result<Value, String> {
    let entries = store_library()?;
    let entry = entries
        .iter()
        .find(|entry| entry["game"]["id"] == id)
        .ok_or_else(|| "Add this game to your library first.".to_string())?;
    let game = &entry["game"];
    let target = url
        .filter(|value| !value.trim().is_empty())
        .or_else(|| game["downloadUrl"].as_str().map(str::to_owned))
        .ok_or_else(|| {
            "This game has no download URL. Attach one you host, or install from a file."
                .to_string()
        })?;
    if target.starts_with("http://") || target.starts_with("https://") {
        let response = reqwest::blocking::Client::builder()
            .timeout(std::time::Duration::from_secs(60 * 60))
            .user_agent("NovaPS5")
            .build()
            .map_err(|e| e.to_string())?
            .get(&target)
            .send()
            .map_err(|e| format!("Download failed: {e}"))?;
        if !response.status().is_success() {
            return Err(format!("Download failed (HTTP {})", response.status()));
        }
        let root = user_library_dir()?.join("downloads");
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let ext = target
            .split('?')
            .next()
            .unwrap_or(&target)
            .rsplit('.')
            .next()
            .filter(|s| s.len() <= 8)
            .unwrap_or("zip");
        let dest = root.join(format!(
            "{}-{}.{}",
            safe_slug(game["name"].as_str().unwrap_or("game")),
            chrono_millis(),
            ext
        ));
        let bytes = response.bytes().map_err(|e| e.to_string())?;
        fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
        install::start(
            app,
            install::ImportRequest {
                source_path: dest.to_string_lossy().to_string(),
                name: game["name"].as_str().map(str::to_owned),
            },
        )
    } else {
        let local = if let Some(path) = target.strip_prefix("file://") {
            path.to_owned()
        } else {
            target
        };
        install::start(
            app,
            install::ImportRequest {
                source_path: local,
                name: game["name"].as_str().map(str::to_owned),
            },
        )
    }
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

#[tauri::command]
fn store_cancel(_job_id: String) -> Value {
    json!({"ok":true})
}

fn chrono_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

#[tauri::command]
fn game_remove(id: String) -> Result<Value, String> {
    let (paths, mut data) = library_data()?;
    let games = data["games"].as_array_mut().expect("normalized game array");
    let index = games
        .iter()
        .position(|g| g["id"] == id)
        .ok_or_else(|| "Game not found in library".to_string())?;
    let game = games.remove(index);
    atomic_json(&paths.library, &data)?;
    let folder = game_folder(&game)?;
    if folder.exists() {
        fs::remove_dir_all(folder)
            .map_err(|e| format!("Removed library entry, but could not delete game files: {e}"))?;
    }
    Ok(json!({"ok": true}))
}

#[tauri::command]
fn settings_get() -> Result<Value, String> {
    let paths = paths()?;
    let docs = user_library_dir()?;
    let cfg = read_json(&paths.config, json!({}));
    Ok(
        json!({"gamesDir": cfg.get("gamesDir").and_then(Value::as_str).map(PathBuf::from).unwrap_or_else(|| docs.join("games")), "runtimeRepo": cfg.get("runtimeRepo").and_then(Value::as_str).unwrap_or("boykopovar/AnyPS5")}),
    )
}

#[tauri::command]
fn settings_set_games_dir(dir: String) -> Result<Value, String> {
    let target = PathBuf::from(&dir);
    fs::create_dir_all(&target).map_err(|e| e.to_string())?;
    let paths = paths()?;
    let mut config = read_json(&paths.config, json!({}));
    config["gamesDir"] = json!(target);
    atomic_json(&paths.config, &config)?;
    Ok(json!({"ok": true, "moved": 0}))
}

#[tauri::command]
fn game_detect(source_path: String) -> Result<Value, String> {
    let source = PathBuf::from(source_path);
    if !source.is_dir() {
        return Err(
            "Select a dump folder. Archive import is handled by the install workflow.".into(),
        );
    }
    let eboot = source.join("eboot.bin");
    if !eboot.is_file() {
        return Err("No eboot.bin found — this does not look like a PS5 game dump.".into());
    }
    let meta = read_json(
        &source.join("sce_sys/param.json"),
        read_json(&source.join("app0/sce_sys/param.json"), json!({})),
    );
    Ok(json!({
        "isDump": true,
        "name": meta.get("title").and_then(Value::as_str).unwrap_or_else(|| source.file_name().and_then(|s| s.to_str()).unwrap_or("PS5 game")),
        "titleId": meta.get("titleId").and_then(Value::as_str),
        "compatible": true,
        "hasCover": source.join("sce_sys/icon0.png").is_file() || source.join("app0/sce_sys/icon0.png").is_file(),
        "checks": []
    }))
}

#[tauri::command]
fn install_start(app: tauri::AppHandle, req: install::ImportRequest) -> Result<Value, String> {
    install::start(app, req)
}

#[tauri::command]
fn runtime_bootstrap(app: tauri::AppHandle) -> Result<Value, String> {
    use tauri::Emitter;
    let tools = tools_directory(&app);
    let ready = tools.join("relinker.exe").is_file()
        && fs::read_dir(tools.join("libs"))
            .map(|items| {
                items
                    .flatten()
                    .any(|item| item.path().extension().is_some_and(|ext| ext == "prx"))
            })
            .unwrap_or(false);
    let version = manifest_version(&tools);
    if ready {
        let _ = app.emit("bootstrap:step", json!({"id":"check","label":"Checking conversion runtime","status":"done","detail":format!("Runtime v{} is ready",version.as_deref().unwrap_or("installed"))}));
        let _ = app.emit(
            "bootstrap:step",
            json!({"id":"ready","label":"Runtime ready","status":"done"}),
        );
        return Ok(json!({"ok":true,"runtimeVersion":version,"updated":false}));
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
        let result = Command::new("powershell.exe")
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
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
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
fn window_start_dragging(window: tauri::Window) -> Result<(), String> {
    window.start_dragging().map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            app_info,
            app_displays,
            library_list,
            game_launch,
            game_set_graphics,
            game_set_compatibility,
            game_clear_shader_cache,
            game_performance,
            game_session,
            game_trophy_package,
            store_regions,
            store_settings_get,
            store_settings_set,
            store_browse,
            store_search,
            store_featured,
            store_library,
            store_add,
            store_remove,
            store_set_download,
            store_download,
            store_install_local,
            store_cancel,
            game_remove,
            settings_get,
            settings_set_games_dir,
            game_detect,
            install_start,
            runtime_bootstrap,
            open_external,
            window_minimize,
            window_toggle_maximize,
            window_close,
            window_start_dragging
        ])
        .run(tauri::generate_context!())
        .expect("failed to launch NovaPS5 desktop app");
}
mod install;
