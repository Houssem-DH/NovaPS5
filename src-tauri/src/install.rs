use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{Emitter, Manager};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRequest {
    pub source_path: String,
    pub name: Option<String>,
}

fn now_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

struct StageCleanup(PathBuf);

impl Drop for StageCleanup {
    fn drop(&mut self) {
        if self.0.exists() {
            let _ = fs::remove_dir_all(&self.0);
        }
    }
}

fn safe_slug(value: &str) -> String {
    let slug = value
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect::<String>()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    if slug.is_empty() {
        "game".into()
    } else {
        slug
    }
}

fn copy_tree(source: &Path, target: &Path, depth: usize) -> Result<(), String> {
    if depth > 64 {
        return Err("Dump folder nesting is too deep".into());
    }
    fs::create_dir_all(target)
        .map_err(|e| format!("Could not create {}: {e}", target.display()))?;
    for item in
        fs::read_dir(source).map_err(|e| format!("Could not read {}: {e}", source.display()))?
    {
        let item = item.map_err(|e| e.to_string())?;
        let name = item.file_name();
        let name_text = name.to_string_lossy();
        let lower_name = name_text.to_ascii_lowercase();
        if lower_name.ends_with(".bak") || lower_name.ends_with(".old") || lower_name.ends_with('~')
        {
            continue;
        }
        let from = item.path();
        let to = target.join(name);
        let metadata = fs::symlink_metadata(&from).map_err(|e| e.to_string())?;
        if metadata.file_type().is_symlink() {
            continue;
        }
        if metadata.is_dir() {
            copy_tree(&from, &to, depth + 1)?;
        } else if metadata.is_file() {
            fs::copy(&from, &to).map_err(|e| format!("Could not copy {}: {e}", from.display()))?;
        }
    }
    Ok(())
}

fn find_dump_root(dir: &Path, depth: usize) -> Option<PathBuf> {
    if dir.join("eboot.bin").is_file() {
        return Some(dir.to_path_buf());
    }
    if depth >= 8 {
        return None;
    }
    let mut children = fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.path())
        .collect::<Vec<_>>();
    children.sort();
    children
        .into_iter()
        .find_map(|child| find_dump_root(&child, depth + 1))
}

fn resolve_source(
    app: &tauri::AppHandle,
    source: &Path,
    job: &str,
) -> Result<(PathBuf, Option<StageCleanup>), String> {
    if source.is_dir() {
        return Ok((
            find_dump_root(source, 0).unwrap_or_else(|| source.to_path_buf()),
            None,
        ));
    }
    if !source.is_file() {
        return Err(format!(
            "The selected source does not exist: {}",
            source.display()
        ));
    }
    let ext = source
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !["zip", "rar", "7z", "tar", "tgz", "gz", "xz"].contains(&ext.as_str()) {
        return Err("Select a dump folder or a supported ZIP, RAR, 7z, or TAR archive.".into());
    }
    let temp = app
        .path()
        .temp_dir()
        .map_err(|e| e.to_string())?
        .join(format!("novaps5-import-{job}"));
    fs::create_dir_all(&temp).map_err(|e| e.to_string())?;
    let cleanup = StageCleanup(temp.clone());
    let output = Command::new("tar")
        .args(["-xf"])
        .arg(source)
        .arg("-C")
        .arg(&temp)
        .output()
        .map_err(|e| format!("Could not start Windows archive extractor: {e}"))?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "Could not extract {}: {}",
            source.file_name().unwrap_or_default().to_string_lossy(),
            if detail.is_empty() {
                "Windows tar could not read this archive"
            } else {
                &detail
            }
        ));
    }
    let root = find_dump_root(&temp, 0)
        .ok_or_else(|| "The archive does not contain a PS5 dump with eboot.bin.".to_string())?;
    Ok((root, Some(cleanup)))
}

fn magic(path: &Path) -> Result<[u8; 4], String> {
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = [0; 4];
    use std::io::Read;
    let _ = file.read(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes)
}

fn is_self(path: &Path) -> bool {
    matches!(
        magic(path),
        Ok([0x4f, 0x15, 0x3d, 0x1d]) | Ok([0x54, 0x14, 0xf5, 0xee])
    )
}

fn run_checked(command: &mut Command, label: &str) -> Result<(), String> {
    let output = command
        .output()
        .map_err(|e| format!("Could not start {label}: {e}"))?;
    if output.status.success() {
        return Ok(());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    Err(format!(
        "{label} failed: {}",
        if !stderr.is_empty() {
            stderr
        } else if !stdout.is_empty() {
            stdout
        } else {
            output.status.to_string()
        }
    ))
}

fn unwrap_file(python: &Path, script: &Path, file: &Path) -> Result<(), String> {
    let output = file.with_extension("novaps5-unwrap.tmp");
    let result = run_checked(
        Command::new(python).arg(script).arg(file).arg(&output),
        "SELF unwrapping",
    );
    if let Err(error) = result {
        let _ = fs::remove_file(&output);
        return Err(error);
    }
    if magic(&output)? != [0x7f, b'E', b'L', b'F'] {
        let _ = fs::remove_file(&output);
        return Err(format!(
            "{} did not unwrap to an ELF file",
            file.file_name().unwrap_or_default().to_string_lossy()
        ));
    }
    fs::remove_file(file).map_err(|e| e.to_string())?;
    fs::rename(output, file).map_err(|e| e.to_string())
}

fn unwrap_modules(root: &Path, python: &Path, script: &Path) -> Result<(), String> {
    fn visit(dir: &Path, depth: usize, python: &Path, script: &Path) -> Result<(), String> {
        if depth > 8 {
            return Ok(());
        }
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
                visit(&path, depth + 1, python, script)?;
            } else if is_self(&path) {
                unwrap_file(python, script, &path)?;
            }
        }
        Ok(())
    }
    for name in ["sce_module", "sce_modules", "prx", "modules", "plugins"] {
        let path = root.join(name);
        if path.is_dir() {
            visit(&path, 0, python, script)?;
        }
    }
    Ok(())
}

fn dir_size(path: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| {
            let p = entry.path();
            if p.is_dir() {
                dir_size(&p)
            } else {
                fs::metadata(p).map(|m| m.len()).unwrap_or(0)
            }
        })
        .sum()
}

fn report(
    app: &tauri::AppHandle,
    job: &str,
    step: &str,
    message: &str,
    percent: u8,
    status: &str,
    extra: Value,
) {
    let mut value =
        json!({"jobId":job,"step":step,"message":message,"percent":percent,"status":status});
    if let (Some(dst), Some(src)) = (value.as_object_mut(), extra.as_object()) {
        dst.extend(src.clone());
    }
    let _ = app.emit("install:progress", value);
}

fn install_sync(
    app: &tauri::AppHandle,
    job: &str,
    request: ImportRequest,
) -> Result<Value, String> {
    let supplied_source = PathBuf::from(&request.source_path)
        .canonicalize()
        .map_err(|e| format!("Could not open dump: {e}"))?;
    let (source, _archive_cleanup) = resolve_source(app, &supplied_source, job)?;
    let source_eboot = source.join("eboot.bin");
    if !source_eboot.is_file() {
        return Err("No eboot.bin found — this does not look like a PS5 game dump.".into());
    }

    let paths = app.path();
    let library_root = paths
        .document_dir()
        .map_err(|e| e.to_string())?
        .join("NovaPS5 Library");
    let config_path = library_root.join("config.json");
    let config: Value = fs::read(&config_path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(|| json!({}));
    let games_root = config
        .get("gamesDir")
        .and_then(Value::as_str)
        .map(PathBuf::from)
        .unwrap_or_else(|| library_root.join("games"));
    fs::create_dir_all(&games_root).map_err(|e| e.to_string())?;

    let resource_dir = paths
        .resource_dir()
        .unwrap_or_else(|_| std::env::current_dir().unwrap_or_default());
    let dev_root = std::env::current_dir().unwrap_or_default();
    let tools = if dev_root.join("resources/tools/relinker.exe").is_file() {
        dev_root.join("resources/tools")
    } else {
        super::tools_directory(app)
    };
    let relinker = tools.join("relinker.exe");
    let libs = tools.join("libs");
    if !relinker.is_file() || !libs.is_dir() {
        return Err("AnyPS5 conversion runtime is missing. Runtime download/bootstrap must complete before installing games.".into());
    }
    let bundled_python = resource_dir.join("python/python.exe");
    let python = if bundled_python.is_file() {
        bundled_python
    } else {
        dev_root.join("resources/python/python.exe")
    };
    if !python.is_file() {
        return Err("Bundled Python is missing. Repair or reinstall NovaPS5.".into());
    }
    let script = if resource_dir.join("unwrap_self.py").is_file() {
        resource_dir.join("unwrap_self.py")
    } else {
        dev_root.join("scripts/unwrap_self.py")
    };
    if !script.is_file() {
        return Err("The SELF unwrapping script is missing from the application resources.".into());
    }

    let meta_path = [
        source.join("sce_sys/param.json"),
        source.join("app0/sce_sys/param.json"),
    ]
    .into_iter()
    .find(|p| p.is_file());
    let metadata: Value = meta_path
        .and_then(|p| fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(|| json!({}));
    let display_name = request
        .name
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| {
            metadata
                .get("title")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| {
                    source
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_string()
                })
        });
    let display_name: String = display_name
        .chars()
        .filter(|c| !"\\/:*?\"<>|".contains(*c))
        .take(90)
        .collect();
    let base_id = safe_slug(&display_name);
    let (library_path, mut data) = super::library_data()?;
    let current_games = data["games"].as_array().expect("games array normalized");
    let requested_title = metadata.get("titleId").and_then(Value::as_str);
    let same_title = current_games.iter().find(|game| {
        requested_title.is_some_and(|title| game["titleId"].as_str() == Some(title))
            || (game["status"] == "error" && game["name"] == display_name)
    });
    let id = if let Some(existing) = same_title {
        existing["id"].as_str().unwrap_or(&base_id).to_owned()
    } else {
        let mut candidate = base_id.clone();
        let mut suffix = 2;
        while current_games.iter().any(|game| game["id"] == candidate)
            || games_root.join(&candidate).exists()
        {
            candidate = format!("{base_id}-{suffix}");
            suffix += 1;
        }
        candidate
    };
    let previous = current_games.iter().find(|game| game["id"] == id).cloned();
    let exe_name = format!("{display_name}.exe");
    let final_dir = games_root.join(&id);
    let stage = games_root.join(format!(".staging-{id}-{}", now_ms()));
    let _cleanup = StageCleanup(stage.clone());
    report(
        app,
        job,
        "validating",
        "Validating dump and runtime…",
        3,
        "running",
        json!({}),
    );
    copy_tree(&source, &stage, 0)?;
    report(
        app,
        job,
        "copying",
        "Copied source dump into a staging install…",
        40,
        "running",
        json!({}),
    );

    let staged_eboot = stage.join("eboot.bin");
    let eboot_magic = magic(&staged_eboot)?;
    let input_elf = stage.join("input.elf");
    if eboot_magic == [0x4f, 0x15, 0x3d, 0x1d] || eboot_magic == [0x54, 0x14, 0xf5, 0xee] {
        report(
            app,
            job,
            "unwrapping-eboot",
            "Unwrapping eboot (SELF → ELF)…",
            50,
            "running",
            json!({}),
        );
        unwrap_file(&python, &script, &staged_eboot)?;
        fs::copy(&staged_eboot, &input_elf).map_err(|e| e.to_string())?;
    } else if eboot_magic == [0x7f, b'E', b'L', b'F'] {
        fs::copy(&staged_eboot, &input_elf).map_err(|e| e.to_string())?;
    } else {
        return Err("eboot.bin is not a recognized PS5 SELF or ELF executable.".into());
    }

    report(
        app,
        job,
        "preparing-modules",
        "Preparing PS5 modules…",
        60,
        "running",
        json!({}),
    );
    unwrap_modules(&stage, &python, &script)?;
    let converted_exe = stage.join(&exe_name);
    report(
        app,
        job,
        "relinking",
        "Converting executable with AnyPS5…",
        70,
        "running",
        json!({}),
    );
    run_checked(
        Command::new(&relinker)
            .arg("--windows")
            .arg("--windows-diagnostics")
            .arg(&input_elf)
            .arg(&converted_exe)
            .current_dir(&stage),
        "AnyPS5 relinker",
    )?;
    if !converted_exe.is_file() {
        return Err("AnyPS5 did not produce the Windows game executable.".into());
    }

    report(
        app,
        job,
        "building-layout",
        "Building the game runtime layout…",
        86,
        "running",
        json!({}),
    );
    let app0 = stage.join("app0");
    fs::create_dir_all(&app0).map_err(|e| e.to_string())?;
    let entries = fs::read_dir(&stage)
        .map_err(|e| e.to_string())?
        .flatten()
        .collect::<Vec<_>>();
    for entry in entries {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if [
            "app0",
            "libs",
            "sce_module",
            "sce_modules",
            "eboot.bin",
            "input.elf",
        ]
        .contains(&name.as_ref())
            || name.starts_with('.')
        {
            continue;
        }
        let to = app0.join(entry.file_name());
        if to.exists() {
            continue;
        }
        fs::rename(entry.path(), to)
            .map_err(|e| format!("Could not place game data in app0: {e}"))?;
    }
    copy_tree(&libs, &stage.join("libs"), 0)?;
    let icon = [
        app0.join("sce_sys/icon0.png"),
        app0.join("sce_sys/pic0.png"),
    ]
    .into_iter()
    .find(|p| p.is_file());
    if let Some(icon) = icon {
        let _ = fs::copy(icon, stage.join("cover.png"));
    }
    let _ = fs::remove_file(&staged_eboot);
    let _ = fs::remove_file(&input_elf);

    let games = data["games"]
        .as_array_mut()
        .expect("games array normalized");
    games.retain(|game| game["id"] != id);
    let mut game = json!({
        "id": id, "name": display_name, "titleId": metadata.get("titleId").and_then(Value::as_str),
        "sourcePath": supplied_source, "installPath": final_dir, "exePath": final_dir.join(&exe_name),
        "sizeBytes": dir_size(&stage), "cover": if stage.join("cover.png").is_file() { Some("cover.png") } else { None },
        "status": "ready", "installedAt": now_ms(),
        "graphics": {"presentMode":"fifo","gpu":null,"overlay":false,"overlayPosition":"tl","shaderCache":true,"gpuProfile":false,"drawProfile":false,"telemetry":true},
        "compatibility": {"trophyData":"package"}
    });
    if let Some(previous) = &previous {
        for key in ["graphics", "compatibility", "lastPlayedAt"] {
            if let Some(value) = previous.get(key) {
                game[key] = value.clone();
            }
        }
    }
    if final_dir.exists() {
        let backup = games_root.join(format!(".old-{id}-{}", now_ms()));
        fs::rename(&final_dir, &backup)
            .map_err(|e| format!("Could not safely replace the current install: {e}"))?;
        if let Err(error) = fs::rename(&stage, &final_dir) {
            let _ = fs::rename(&backup, &final_dir);
            return Err(format!("Could not finalize installation: {error}"));
        }
        games.push(game.clone());
        if let Err(error) = super::atomic_json(&library_path.library, &data) {
            let _ = fs::remove_dir_all(&final_dir);
            let _ = fs::rename(&backup, &final_dir);
            return Err(error);
        }
        let _ = fs::remove_dir_all(backup);
    } else {
        if let Err(error) = fs::rename(&stage, &final_dir) {
            return Err(format!("Could not finalize installation: {error}"));
        }
        games.push(game.clone());
        if let Err(error) = super::atomic_json(&library_path.library, &data) {
            let _ = fs::remove_dir_all(&final_dir);
            return Err(error);
        }
    }
    report(
        app,
        job,
        "done",
        "Game installed. Launch it from your library.",
        100,
        "done",
        json!({"gameId":id,"gameName":display_name}),
    );
    Ok(game)
}

pub fn start(app: tauri::AppHandle, request: ImportRequest) -> Result<Value, String> {
    let job = format!("{}-{}", now_ms(), std::process::id());
    let response = json!({"jobId": job});
    let job_id = job.clone();
    std::thread::spawn(move || {
        if let Err(error) = install_sync(&app, &job_id, request) {
            report(
                &app,
                &job_id,
                "done",
                &error,
                100,
                "error",
                json!({"error":error}),
            );
        }
    });
    Ok(response)
}
