//! The games catalog: PlayStation Store metadata, the user's own self-hosted catalog, and
//! installing the archives that catalog points at. Game content is never fetched from Sony or
//! from anywhere the user did not enter.

use base64::Engine;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
    time::{Duration, Instant},
};
use tauri::Emitter;

use crate::{
    atomic_json, chrono_millis,
    install::{self, ImportRequest},
    library as installed, load_index, safe_slug, user_library_dir,
};

static STORE: Mutex<()> = Mutex::new(());

fn lock() -> MutexGuard<'static, ()> {
    STORE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn load() -> Result<(PathBuf, Value), String> {
    let path = user_library_dir()?.join("store.json");
    let mut data = load_index(&path)?.unwrap_or_else(|| json!({}));
    if !data["settings"].is_object() {
        data["settings"] = json!({"region": "GB", "language": "en", "catalogUrl": null});
    }
    if !data["entries"].is_array() {
        data["entries"] = json!([]);
    }
    Ok((path, data))
}

/// Read, change and save the catalog state as one step, then return the saved entries.
fn update(
    change: impl FnOnce(&mut Vec<Value>) -> Result<(), String>,
) -> Result<Vec<Value>, String> {
    let _guard = lock();
    let (path, mut data) = load()?;
    change(data["entries"].as_array_mut().expect("normalized above"))?;
    atomic_json(&path, &data)?;
    Ok(entries(&data))
}

fn entries(data: &Value) -> Vec<Value> {
    let mut entries = data["entries"].as_array().cloned().unwrap_or_default();
    entries.sort_by_key(|entry| std::cmp::Reverse(entry["addedAt"].as_u64().unwrap_or(0)));
    entries
}

pub fn regions() -> Vec<Value> {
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
    .map(|(code, language, label)| json!({"code": code, "language": language, "label": label}))
    .collect()
}

pub fn settings() -> Result<Value, String> {
    let _guard = lock();
    Ok(load()?.1["settings"].clone())
}

pub fn set_settings(patch: &Value) -> Result<Value, String> {
    let _guard = lock();
    let (path, mut data) = load()?;
    if let (Some(settings), Some(patch)) = (data["settings"].as_object_mut(), patch.as_object()) {
        settings.extend(patch.clone());
    }
    atomic_json(&path, &data)?;
    Ok(data["settings"].clone())
}

pub fn library() -> Result<Vec<Value>, String> {
    let _guard = lock();
    Ok(entries(&load()?.1))
}

pub fn add(mut game: Value) -> Result<Vec<Value>, String> {
    let id = game["id"]
        .as_str()
        .ok_or("Store entry has no id")?
        .to_owned();
    update(|entries| {
        match entries
            .iter_mut()
            .find(|entry| entry["game"]["id"] == id.as_str())
        {
            Some(entry) => {
                if game["downloadUrl"].is_null() {
                    game["downloadUrl"] = entry["game"]["downloadUrl"].clone();
                }
                entry["game"] = game;
            }
            None => entries.push(
                json!({"game": game, "addedAt": chrono_millis() as u64, "status": "wishlist"}),
            ),
        }
        Ok(())
    })
}

pub fn remove(id: &str) -> Result<Vec<Value>, String> {
    update(|entries| {
        entries.retain(|entry| entry["game"]["id"] != id);
        Ok(())
    })
}

fn change_entry(id: &str, change: impl FnOnce(&mut Value)) -> Result<Vec<Value>, String> {
    update(|entries| {
        let entry = entries
            .iter_mut()
            .find(|entry| entry["game"]["id"] == id)
            .ok_or("Add this game to your library first.")?;
        change(entry);
        Ok(())
    })
}

pub fn set_download(id: &str, url: Option<String>) -> Result<Vec<Value>, String> {
    let url = url
        .map(|url| url.trim().to_owned())
        .filter(|url| !url.is_empty());
    change_entry(id, |entry| {
        // Such a link is the user's: the catalog's own link and checksum no longer apply to it.
        entry["linkAttached"] = json!(url.is_some());
        entry["game"]["downloadUrl"] = json!(url);
    })
}

/// Offer a removed game for installing again.
pub fn forget_install(game_id: &str) -> Result<(), String> {
    let installed = |entry: &Value| entry["installedGameId"] == game_id;
    if !library()?.iter().any(installed) {
        return Ok(());
    }
    update(|entries| {
        for entry in entries.iter_mut().filter(|entry| installed(entry)) {
            entry["status"] = json!("wishlist");
            entry["installedGameId"] = Value::Null;
        }
        Ok(())
    })
    .map(drop)
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreQuery {
    text: Option<String>,
    genre: Option<String>,
    offset: Option<usize>,
    size: Option<usize>,
}

fn store_region() -> Result<(String, String), String> {
    let settings = settings()?;
    let code = settings["region"].as_str().unwrap_or("GB").to_uppercase();
    let language = settings["language"].as_str().unwrap_or("en").to_lowercase();
    Ok((code, language))
}

/// The store links to full-size art. Its image service has the same files in the size asked for,
/// which is over ten times less to download and keep in memory.
fn sized_art(url: &str, width: u32) -> String {
    match url.strip_prefix("https://vulcan.dl.playstation.net/") {
        Some(path) => format!("https://image.api.playstation.com/vulcan/{path}?w={width}"),
        None => url.to_owned(),
    }
}

/// Display name of a genre key such as `ROLE_PLAYING_GAMES`.
fn genre_label(key: &str) -> String {
    match key.to_ascii_uppercase().as_str() {
        "ROLE_PLAYING_GAMES" => "RPG".into(),
        "MUSICRHYTHM" => "Music/Rhythm".into(),
        _ => key.replace('_', " "),
    }
}

fn has_genre(game: &Value, key: &str) -> bool {
    let wanted = genre_label(key).to_lowercase();
    game["genres"].as_array().is_some_and(|genres| {
        genres
            .iter()
            .filter_map(Value::as_str)
            .any(|genre| genre_label(genre).to_lowercase() == wanted)
    })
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
    let find_image = |types: &[u64], width: u32| -> Option<String> {
        types.iter().find_map(|wanted| {
            images
                .iter()
                .find(|img| img["type"].as_u64() == Some(*wanted))
                .and_then(|img| img["url"].as_str())
                .map(|url| sized_art(url, width))
        })
    };
    let cover = find_image(&[10, 1, 12, 13], 440)?;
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
                let label = genre_label(raw);
                if !genres.contains(&label) {
                    genres.push(label);
                }
            }
        }
    }
    let locale = format!("{}-{}", language, region).to_ascii_lowercase();
    Some(
        json!({"id":format!("psn:{id}"),"source":"psn","name":name,"titleId":title_id,"publisher":link["provider_name"].as_str(),"genres":genres,"releaseDate":link["release_date"].as_str(),"coverUrl":cover,"heroUrl":find_image(&[12,13,14,10], 1280),"sizeBytes":null,"downloadUrl":null,"sha256":null,"storeUrl":format!("https://store.playstation.com/{locale}/product/{id}")}),
    )
}

fn playstation(query: &StoreQuery) -> Result<Value, String> {
    let (region, language) = store_region()?;
    let offset = query.offset.unwrap_or(0);
    let size = query.size.unwrap_or(36).clamp(1, 100);
    let text = query.text.as_deref().unwrap_or("").trim().to_owned();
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
        .timeout(Duration::from_secs(20))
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
                    if !has_genre(&game, genre) {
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

fn is_http(value: &str) -> bool {
    value.starts_with("https://") || value.starts_with("http://")
}

/// A local path, from either a plain path or a `file://` URL.
fn local_path(value: &str) -> PathBuf {
    url::Url::parse(value)
        .ok()
        .filter(|url| url.scheme() == "file")
        .and_then(|url| url.to_file_path().ok())
        .unwrap_or_else(|| PathBuf::from(value))
}

/// Resolve a catalog value against the place the catalog was read from.
fn resolve(value: &Value, source: &str) -> Option<String> {
    let value = value.as_str()?.trim();
    if value.is_empty() {
        return None;
    }
    if is_http(value) || value.starts_with("file://") || value.starts_with("data:image/") {
        return Some(value.to_owned());
    }
    if is_http(source) {
        return Some(url::Url::parse(source).ok()?.join(value).ok()?.to_string());
    }
    let file = local_path(source).parent()?.join(value);
    Some(file.to_string_lossy().to_string())
}

/// The page cannot open arbitrary local files, so local art is embedded.
fn artwork(value: &Value, source: &str) -> Option<String> {
    const LIMIT: u64 = 4 << 20;
    let target = resolve(value, source)?;
    if is_http(&target) || target.starts_with("data:") {
        return Some(target);
    }
    let path = local_path(&target);
    let mime = match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        _ => return None,
    };
    if path.metadata().ok()?.len() > LIMIT {
        return None;
    }
    let data = base64::engine::general_purpose::STANDARD.encode(fs::read(path).ok()?);
    Some(format!("data:{mime};base64,{data}"))
}

fn catalog_game(raw: &Value, index: usize, source: &str) -> Option<Value> {
    let name = raw["name"].as_str().or(raw["title"].as_str())?.trim();
    if name.is_empty() {
        return None;
    }
    let id = match raw["id"]
        .as_str()
        .map(str::trim)
        .filter(|id| !id.is_empty())
    {
        Some(id) => id.to_owned(),
        None => format!("{}-{index}", safe_slug(name)),
    };
    Some(json!({
        "id": format!("catalog:{id}"), "source": "catalog", "name": name,
        "titleId": raw["titleId"].as_str(), "publisher": raw["publisher"].as_str(),
        "genres": raw["genres"].as_array().cloned().unwrap_or_default(),
        "releaseDate": raw["releaseDate"].as_str(),
        "coverUrl": artwork(&raw["coverUrl"], source), "heroUrl": artwork(&raw["heroUrl"], source),
        "sizeBytes": raw["sizeBytes"].as_u64(), "downloadUrl": resolve(&raw["downloadUrl"], source),
        "sha256": raw["sha256"].as_str(), "storeUrl": raw["storeUrl"].as_str(),
    }))
}

/// The user's own catalog, see docs/store-catalog.md. Empty when none is set.
fn catalog() -> Result<Vec<Value>, String> {
    let settings = settings()?;
    let Some(source) = settings["catalogUrl"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(Vec::new());
    };
    let unavailable = |e: String| format!("Your catalog could not be read: {e}");
    let bytes = if is_http(source) {
        client(Duration::from_secs(15))?
            .get(source)
            .send()
            .and_then(|response| response.error_for_status())
            .and_then(|response| response.bytes())
            .map_err(|e| unavailable(e.to_string()))?
            .to_vec()
    } else {
        fs::read(local_path(source)).map_err(|e| unavailable(e.to_string()))?
    };
    let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(&bytes);
    let root: Value = serde_json::from_slice(bytes).map_err(|e| unavailable(e.to_string()))?;
    let games = root.as_array().or_else(|| root["games"].as_array());
    Ok(games
        .into_iter()
        .flatten()
        .enumerate()
        .filter_map(|(index, raw)| catalog_game(raw, index, source))
        .collect())
}

/// One page of the catalog: the user's own games first, then the PlayStation Store.
pub fn search(query: StoreQuery) -> Result<Value, String> {
    let mut problem = None;
    let mut own = Vec::new();
    if query.offset.unwrap_or(0) == 0 {
        match catalog() {
            Ok(games) => own = games,
            Err(error) => problem = Some(error),
        }
        let contains = |value: &Value, part: &str| {
            value
                .as_str()
                .is_some_and(|value| value.to_lowercase().contains(&part.to_lowercase()))
        };
        if let Some(text) = query.text.as_deref().map(str::trim) {
            own.retain(|game| contains(&game["name"], text));
        }
        if let Some(genre) = query.genre.as_deref() {
            own.retain(|game| has_genre(game, genre));
        }
    }
    let mut page = match playstation(&query) {
        Ok(page) => page,
        Err(error) if own.is_empty() => return Err(error),
        Err(error) => {
            problem = Some(error);
            json!({"games": [], "total": 0, "offset": 0, "size": 0, "hasMore": false,
                "region": store_region()?.0})
        }
    };
    if let Some(games) = page["games"].as_array_mut() {
        games.splice(0..0, own);
    }
    page["error"] = json!(problem);
    Ok(page)
}

pub fn featured() -> Result<Value, String> {
    let mut page = playstation(&StoreQuery {
        size: Some(10),
        ..Default::default()
    })?;
    Ok(page["games"].take())
}

/// `timeout` is for the response and then for each read, so it also ends a stalled download.
fn client(timeout: Duration) -> Result<reqwest::blocking::Client, String> {
    reqwest::blocking::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(timeout)
        .user_agent("NovaPS5")
        .build()
        .map_err(|e| e.to_string())
}

static CANCELLED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn cancelled(job: &str) -> bool {
    let guard = CANCELLED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.as_ref().is_some_and(|jobs| jobs.contains(job))
}

pub fn cancel(job: String) {
    let mut guard = CANCELLED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    guard.get_or_insert_default().insert(job);
}

fn archive_extension(name: &str) -> Option<&'static str> {
    let name = name
        .split(['?', '#'])
        .next()?
        .trim_matches('"')
        .to_ascii_lowercase();
    install::ARCHIVES
        .into_iter()
        .find(|ext| name.ends_with(&format!(".{ext}")))
}

struct Job<'a> {
    app: &'a tauri::AppHandle,
    id: &'a str,
    game: &'a Value,
}

impl Job<'_> {
    fn emit(&self, step: &str, message: &str, percent: u8, extra: Value) {
        let mut event = json!({
            "jobId": self.id, "gameId": self.game["id"], "gameName": self.game["name"],
            "step": step, "message": message, "percent": percent, "status": "running",
        });
        if let (Some(event), Some(extra)) = (event.as_object_mut(), extra.as_object()) {
            event.extend(extra.clone());
        }
        let _ = self.app.emit("store:progress", event);
    }

    fn download(&self, url: &str, dir: &Path) -> Result<PathBuf, String> {
        self.emit("queued", "Connecting…", 0, json!({}));
        let mut response = client(Duration::from_secs(30))?
            .get(url)
            .send()
            .and_then(|response| response.error_for_status())
            .map_err(|e| format!("Download failed: {e}"))?;
        // Links often redirect to a storage address without a file name.
        let disposition = response
            .headers()
            .get(reqwest::header::CONTENT_DISPOSITION)
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.split("filename=").nth(1)?.split(';').next());
        let extension = archive_extension(url)
            .or_else(|| archive_extension(disposition?.trim()))
            .or_else(|| archive_extension(response.url().path()))
            .ok_or("This link is not a ZIP, RAR, 7z or TAR archive.")?;
        let total = response
            .content_length()
            .or(self.game["sizeBytes"].as_u64())
            .unwrap_or(0);
        let path = dir.join(format!("game.{extension}"));
        let mut file = fs::File::create(&path).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new();
        let mut buffer = vec![0u8; 1 << 18];
        let (mut received, mut shown) = (0u64, Instant::now());
        loop {
            if cancelled(self.id) {
                return Err("Download cancelled.".into());
            }
            let read = response.read(&mut buffer).map_err(|e| {
                format!("The download stopped because the connection was lost ({e}).")
            })?;
            if read == 0 {
                break;
            }
            file.write_all(&buffer[..read])
                .map_err(|e| format!("Could not save the download: {e}"))?;
            hash.update(&buffer[..read]);
            received += read as u64;
            if shown.elapsed() > Duration::from_millis(250) {
                shown = Instant::now();
                let percent = (received.min(total) * 60).checked_div(total).unwrap_or(5) as u8;
                let bytes =
                    json!({"receivedBytes": received, "totalBytes": (total > 0).then_some(total)});
                self.emit("downloading", "Downloading…", percent, bytes);
            }
        }
        if let Some(expected) = self.game["sha256"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let actual: String = hash
                .finalize()
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect();
            if !actual.eq_ignore_ascii_case(expected) {
                return Err(
                    "The download does not match its checksum, so it was not installed.".into(),
                );
            }
        }
        Ok(path)
    }

    fn run(&self, target: &str) -> Result<Value, String> {
        let dir = user_library_dir()?.join("downloads").join(self.id);
        let (source, base) = if is_http(target) {
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            (self.download(target, &dir), 60)
        } else {
            (Ok(local_path(target)), 0)
        };
        let result = source.and_then(|source| {
            let request = ImportRequest {
                source_path: source.to_string_lossy().to_string(),
                name: self.game["name"].as_str().map(str::to_owned),
                game_id: None,
            };
            install::install(self.app, request, &|progress| {
                let percent = base + (progress.percent as u16 * (100 - base as u16) / 100) as u8;
                self.emit("installing", progress.message, percent, json!({}));
            })
        });
        if dir.exists() {
            let _ = fs::remove_dir_all(dir);
            if let Some(id) = result.as_ref().ok().and_then(|game| game["id"].as_str()) {
                // The archive is gone, so a reinstall has to ask for the dump.
                let _ = installed::update_game(id, |game| game["sourcePath"] = json!(""));
            }
        }
        result
    }
}

/// The entry as the user's catalog describes it now: the archive may have been replaced since the
/// game was added. Keeps a link the user attached.
fn refreshed(entry: &Value) -> Value {
    let mut game = entry["game"].clone();
    if entry["linkAttached"] == true {
        game["sha256"] = Value::Null;
    } else if game["source"] == "catalog" {
        let current = catalog().unwrap_or_default();
        if let Some(current) = current.into_iter().find(|other| other["id"] == game["id"]) {
            game = current;
        }
    }
    game
}

/// Install a catalog game from a URL or a local path, streaming `store:progress`.
pub fn start(app: tauri::AppHandle, id: String, target: Option<String>) -> Result<Value, String> {
    let entry = library()?
        .into_iter()
        .find(|entry| entry["game"]["id"] == id.as_str())
        .ok_or("Add this game to your library first.")?;
    let game = &entry["game"];
    let saved = game["downloadUrl"].as_str().map(str::to_owned);
    // Anything but the saved link was chosen for this install only.
    let chosen = target
        .map(|target| target.trim().to_owned())
        .filter(|target| !target.is_empty() && Some(target) != saved.as_ref());
    if chosen.is_none() && saved.is_none() {
        return Err(
            "This game has no download link. Attach one you host, or install from a file.".into(),
        );
    }
    let job_id = format!(
        "{}-{}",
        safe_slug(game["name"].as_str().unwrap_or("game")),
        chrono_millis()
    );
    let response = json!({"jobId": job_id});
    std::thread::spawn(move || {
        let mut game = refreshed(&entry);
        let target = match chosen {
            Some(target) => {
                game["sha256"] = Value::Null;
                target
            }
            None => game["downloadUrl"]
                .as_str()
                .or(saved.as_deref())
                .unwrap_or_default()
                .to_owned(),
        };
        let job = Job {
            app: &app,
            id: &job_id,
            game: &game,
        };
        let _ = change_entry(&id, |entry| entry["status"] = json!("downloading"));
        match job.run(&target) {
            Ok(installed) => {
                let _ = change_entry(&id, |entry| {
                    entry["status"] = json!("installed");
                    entry["installedGameId"] = installed["id"].clone();
                });
                job.emit(
                    "done",
                    "Installed",
                    100,
                    json!({"status": "done", "installedGameId": installed["id"]}),
                );
            }
            Err(error) => {
                let _ = change_entry(&id, |entry| entry["status"] = json!("wishlist"));
                job.emit(
                    "error",
                    "Install failed",
                    0,
                    json!({"status": "error", "error": error}),
                );
            }
        }
    });
    Ok(response)
}

/// Downloads do not survive a restart, so nothing can still be in progress at startup.
pub fn reset_interrupted() {
    if !library().is_ok_and(|all| all.iter().any(|entry| entry["status"] == "downloading")) {
        return;
    }
    let _ = update(|entries| {
        for entry in entries
            .iter_mut()
            .filter(|entry| entry["status"] == "downloading")
        {
            entry["status"] = json!("wishlist");
        }
        Ok(())
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn genres_match_their_labels() {
        let game = json!({"genres": ["RPG"]});
        assert!(has_genre(&game, "role_playing_games") && !has_genre(&game, "action"));
    }

    #[test]
    fn archive_type_survives_queries() {
        assert_eq!(archive_extension("https://x/game.7z?sig=a.b"), Some("7z"));
        assert_eq!(archive_extension("\"My game.tar\""), Some("tar"));
        assert_eq!(archive_extension("https://x/objects/1234"), None);
    }

    #[test]
    fn catalog_values_resolve_against_their_source() {
        let remote = "https://nas.local/games/catalog.json";
        assert_eq!(
            resolve(&json!("a.zip"), remote).as_deref(),
            Some("https://nas.local/games/a.zip")
        );
        assert_eq!(
            resolve(&json!("https://x/y.7z"), remote).as_deref(),
            Some("https://x/y.7z")
        );
        assert_eq!(resolve(&json!(" "), remote), None);
        let game = catalog_game(
            &json!({"name": "My Game", "downloadUrl": "g.zip"}),
            3,
            remote,
        )
        .unwrap();
        assert_eq!(game["id"], "catalog:my-game-3");
        assert!(catalog_game(&json!({"id": "no-name"}), 0, remote).is_none());
    }
}
