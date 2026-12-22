//! Dump → staged copy → conversion → runtime layout → swap into the library → launch test.

use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    ffi::OsString,
    fs,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Mutex, MutexGuard, TryLockError},
};
use tauri::{Emitter, Manager};

use crate::{
    chrono_millis, command, launch, library,
    library::{copy_tree, dir_size},
    manifest_version, metadata,
    modules::{self, container, Container, Prepared},
    safe_slug, system, tools_directory,
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRequest {
    pub source_path: String,
    pub name: Option<String>,
    /// Installed game this replaces, for dumps without a title ID.
    pub game_id: Option<String>,
}

pub const ARCHIVES: [&str; 7] = ["zip", "rar", "7z", "tar", "tgz", "gz", "xz"];
/// Where the runtime saves the pictures taken with F12.
pub const SCREENSHOTS: &str = "anyps5-screenshots";
/// What a game writes next to its executable. Reinstalling must carry it over.
const PLAYER_DATA: [&str; 6] = [
    "_sd",
    "_trophy",
    "data",
    "download0",
    "anyps5-input.ini",
    SCREENSHOTS,
];

/// One install at a time: they share the disk, the converter and the choice of folder names.
static INSTALLING: Mutex<()> = Mutex::new(());

/// The turn to change installed games, or `None` while an install is using it.
pub fn try_turn() -> Option<MutexGuard<'static, ()>> {
    match INSTALLING.try_lock() {
        Ok(guard) => Some(guard),
        Err(TryLockError::Poisoned(poisoned)) => Some(poisoned.into_inner()),
        Err(TryLockError::WouldBlock) => None,
    }
}

/// Removes a working folder when the install ends, however it ends.
struct Cleanup(PathBuf);

impl Drop for Cleanup {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

pub struct Progress<'a> {
    pub step: &'static str,
    pub message: &'a str,
    pub percent: u8,
}

pub type Report<'a> = &'a dyn Fn(Progress);

fn is_archive(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ARCHIVES.contains(&ext.to_ascii_lowercase().as_str()))
}

fn find_dump_root(dir: &Path, depth: usize) -> Option<PathBuf> {
    if dir.join("eboot.bin").is_file() {
        return Some(dir.to_path_buf());
    }
    if depth >= 8 {
        return None;
    }
    let mut children: Vec<_> = fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.is_dir())
        .collect();
    children.sort();
    children
        .iter()
        .find_map(|child| find_dump_root(child, depth + 1))
}

fn run_checked(command: &mut Command, label: &str) -> Result<String, String> {
    let output = command
        .output()
        .map_err(|e| format!("Could not start {label}: {e}"))?;
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let detail = [&output.stderr, &output.stdout]
        .into_iter()
        .map(|bytes| String::from_utf8_lossy(bytes).trim().to_owned())
        .find(|text| !text.is_empty())
        .unwrap_or_else(|| output.status.to_string());
    Err(format!("{label} failed: {detail}"))
}

/// Windows ships bsdtar, which reads every archive format offered here.
fn tar() -> Command {
    let system = std::env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("System32/tar.exe"))
        .filter(|path| path.is_file());
    command(system.unwrap_or_else(|| "tar".into()))
}

fn dump_folder(source: &Path) -> Result<PathBuf, String> {
    find_dump_root(source, 0)
        .ok_or_else(|| "No eboot.bin found — this does not look like a PS5 game dump.".into())
}

/// Look at a source without changing anything.
pub fn detect(source: &Path) -> Value {
    match inspect(source) {
        Ok(value) => value,
        Err(reason) => json!({"isDump": false, "reason": reason}),
    }
}

fn check(id: &str, label: &str, status: &str, detail: impl Into<String>) -> Value {
    json!({"id": id, "label": label, "status": status, "detail": detail.into()})
}

fn inspect(source: &Path) -> Result<Value, String> {
    let stem = source
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .to_string();
    if source.is_file() {
        if !is_archive(source) {
            return Err("Select a dump folder or a ZIP, RAR, 7z or TAR archive.".into());
        }
        let listing = run_checked(tar().arg("-tf").arg(source), "Reading the archive")?;
        if !listing
            .lines()
            .any(|line| line == "eboot.bin" || line.ends_with("/eboot.bin"))
        {
            return Err(
                "No eboot.bin found in this archive — it does not look like a PS5 game dump."
                    .into(),
            );
        }
        let size = source.metadata().map(|m| m.len()).unwrap_or(0);
        return Ok(json!({
            "isDump": true, "compatible": true, "name": stem, "titleId": null, "hasCover": false,
            "sizeBytes": size,
            "checks": [check("archive", "Archive", "pass", "Contains a game dump. The title is read while installing.")],
        }));
    }
    if !source.is_dir() {
        return Err(format!(
            "{} no longer exists. Choose the dump again.",
            source.display()
        ));
    }
    let root = dump_folder(source)?;
    let meta = metadata::read(&root);
    let size = dir_size(&root);
    let mut checks = vec![match container(&root.join("eboot.bin")) {
        Container::Elf | Container::SelfFile => {
            check("eboot", "Executable", "pass", "eboot.bin can be converted.")
        }
        Container::Pe => check("eboot", "Executable", "fail",
            "eboot.bin is a Windows program. This folder was already converted — choose the original dump."),
        Container::Other => check("eboot", "Executable", "fail",
            "eboot.bin is encrypted, damaged or incomplete."),
    }];
    if meta.title_id.is_none() {
        checks.push(check(
            "metadata",
            "Game info",
            "warn",
            "No title ID found. The folder name is used instead.",
        ));
    }
    if let Some(problem) = not_enough_space(&library::games_dir()?, size)? {
        checks.push(check("space", "Disk space", "fail", problem));
    }
    let compatible = !checks.iter().any(|check| check["status"] == "fail");
    Ok(json!({
        "isDump": true, "compatible": compatible, "name": meta.title.unwrap_or(stem),
        "titleId": meta.title_id, "hasCover": metadata::system_dir(&root).join("icon0.png").is_file(),
        "sizeBytes": size, "checks": checks,
    }))
}

fn gigabytes(bytes: u64) -> String {
    format!("{:.1} GB", bytes as f64 / (1u64 << 30) as f64)
}

fn not_enough_space(dir: &Path, size: u64) -> Result<Option<String>, String> {
    fs::create_dir_all(dir).map_err(|e| format!("Could not open the games folder: {e}"))?;
    let needed = size + (1 << 30);
    Ok(system::free_space(dir)
        .filter(|free| *free < needed)
        .map(|free| {
            format!(
                "This game needs about {} but only {} is free on the games drive.",
                gigabytes(needed),
                gigabytes(free)
            )
        }))
}

struct Tools {
    relinker: PathBuf,
    libs: PathBuf,
    python: PathBuf,
    unwrap_script: PathBuf,
    version: Option<String>,
}

fn find_tools(app: &tauri::AppHandle) -> Result<Tools, String> {
    let tools = tools_directory(app);
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    let found = Tools {
        relinker: tools.join("relinker.exe"),
        libs: tools.join("libs"),
        python: resources.join("python/python.exe"),
        unwrap_script: resources.join("unwrap_self.py"),
        version: manifest_version(&tools),
    };
    if !found.relinker.is_file() || !found.libs.is_dir() {
        return Err("The AnyPS5 runtime is missing. Install it from Settings first.".into());
    }
    if !found.python.is_file() || !found.unwrap_script.is_file() {
        return Err("NovaPS5 is missing some of its own files. Reinstall the app.".into());
    }
    Ok(found)
}

impl Tools {
    fn unwrap(&self, file: &Path) -> Result<(), String> {
        let mut output = file.as_os_str().to_owned();
        output.push(".unwrapped");
        let output = PathBuf::from(output);
        let result = run_checked(
            command(&self.python)
                .arg(&self.unwrap_script)
                .arg(file)
                .arg(&output),
            "Unwrapping",
        );
        if result.is_err() || container(&output) != Container::Elf {
            let _ = fs::remove_file(&output);
            result?;
            return Err("The file did not unwrap to an ELF".into());
        }
        fs::rename(&output, file).map_err(|e| e.to_string())
    }
}

/// AMD-only instructions are common in PS5 code; other processors need them rewritten.
fn needs_intel_translation() -> bool {
    #[cfg(target_arch = "x86_64")]
    {
        // SAFETY: every x86-64 processor has CPUID leaf 0.
        #[allow(unused_unsafe)]
        let id = unsafe { std::arch::x86_64::__cpuid(0) };
        (id.ebx, id.edx, id.ecx) != (0x6874_7541, 0x6974_6e65, 0x444d_4163) // "AuthenticAMD"
    }
    #[cfg(not(target_arch = "x86_64"))]
    false
}

/// The relinker redraws `Stage | ### | 42%` lines with carriage returns.
fn relink_progress(frame: &str) -> Option<(String, u8)> {
    let (stage, rest) = frame.split_once('|')?;
    let percent = rest
        .rsplit('|')
        .next()?
        .trim()
        .split('%')
        .next()?
        .trim()
        .parse()
        .ok()?;
    let stage = stage.trim();
    (!stage.is_empty() && percent <= 100).then(|| (stage.to_lowercase(), percent))
}

fn relink(
    tools: &Tools,
    stage: &Path,
    exe: &Path,
    prepared: &Prepared,
    exclude: &[String],
    to_intel: bool,
    report: Report,
) -> Result<(), String> {
    let mut relinker = command(&tools.relinker);
    relinker
        .current_dir(stage)
        .args(["--windows", "--windows-diagnostics"]);
    if to_intel {
        relinker.arg("--to-intel");
    }
    for dir in prepared.extra_dirs() {
        relinker.arg("--module-dir").arg(dir);
    }
    for name in exclude {
        relinker.arg("--exclude-sce-module").arg(name);
    }
    relinker.arg(stage.join("input.elf")).arg(exe);
    let mut child = relinker
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Could not start the converter: {e}"))?;
    let mut errors = child.stderr.take().expect("stderr is piped");
    let errors = std::thread::spawn(move || {
        let mut text = Vec::new();
        let _ = errors.read_to_end(&mut text);
        String::from_utf8_lossy(&text).into_owned()
    });

    let mut output = String::new();
    // The stages are many and each counts to 100, so every new one moves the bar a little.
    let (mut stage_name, mut stages) = (String::new(), 0u8);
    let mut stdout = child.stdout.take().expect("stdout is piped");
    let mut buffer = [0u8; 4096];
    while let Ok(read @ 1..) = stdout.read(&mut buffer) {
        output.push_str(&String::from_utf8_lossy(&buffer[..read]));
        let shown = output.rsplit(['\r', '\n']).find_map(relink_progress);
        if let Some((name, percent)) = shown {
            if name != stage_name {
                stage_name = name;
                stages = stages.saturating_add(1).min(10);
            }
            report(Progress {
                step: "relinking",
                message: &format!("Converting: {stage_name} {percent}%"),
                percent: 65 + stages * 2,
            });
        }
    }
    let status = child.wait().map_err(|e| e.to_string())?;
    let output = format!("{}\n{output}", errors.join().unwrap_or_default());
    if status.success() && container(exe) == Container::Pe {
        return Ok(());
    }
    Err(output)
}

/// Convert, giving up as little as possible when a module or an instruction gets in the way.
/// Returns the modules that had to be left out.
fn convert(
    tools: &Tools,
    stage: &Path,
    exe: &Path,
    prepared: &Prepared,
    report: Report,
) -> Result<Vec<String>, String> {
    let all: Vec<String> = prepared
        .modules
        .iter()
        .map(|module| module.name.clone())
        .collect();
    let mut to_intel = needs_intel_translation();
    let mut excluded: Vec<String> = Vec::new();
    loop {
        let output = match relink(tools, stage, exe, prepared, &excluded, to_intel, report) {
            Ok(()) => return Ok(excluded),
            Err(output) => output,
        };
        let blamed: Vec<String> = prepared
            .named_in(&output)
            .into_iter()
            .filter(|name| !excluded.contains(name))
            .collect();
        let about_modules = output.lines().any(|line| {
            let line = line.to_lowercase();
            line.starts_with("fail:") && (line.contains("module") || line.contains("guest"))
        });
        if !blamed.is_empty() {
            excluded.extend(blamed);
        } else if to_intel {
            to_intel = false;
        } else if about_modules && excluded.len() < all.len() {
            excluded = all.clone();
        } else {
            let reason = output
                .lines()
                .map(str::trim)
                .find_map(|line| line.strip_prefix("FAIL:"))
                .or_else(|| {
                    output
                        .lines()
                        .rev()
                        .map(str::trim)
                        .find(|line| !line.is_empty())
                })
                .unwrap_or("the converter stopped without a message");
            return Err(format!(
                "This game could not be converted: {}",
                reason.trim()
            ));
        }
    }
}

/// Top-level names the dump contributed to the staging folder, without the folders and
/// intermediates that the conversion itself consumes.
fn dump_entries(stage: &Path) -> std::io::Result<Vec<OsString>> {
    const CONSUMED: [&str; 5] = ["app0", "libs", "sce_module", "sce_modules", "input.elf"];
    let mut names = Vec::new();
    for entry in fs::read_dir(stage)? {
        let name = entry?.file_name();
        let text = name.to_string_lossy();
        if !CONSUMED.contains(&text.as_ref()) && !text.starts_with('.') {
            names.push(name);
        }
    }
    Ok(names)
}

/// Move `from` to `to`, merging folders that already exist. A file already at the destination
/// was written by the relinker and wins over the dump's copy.
fn merge_move(from: &Path, to: &Path) -> std::io::Result<()> {
    if !to.exists() {
        return fs::rename(from, to);
    }
    if from.is_dir() && to.is_dir() {
        for entry in fs::read_dir(from)? {
            let entry = entry?;
            merge_move(&entry.path(), &to.join(entry.file_name()))?;
        }
        return fs::remove_dir(from);
    }
    if from.is_dir() {
        fs::remove_dir_all(from)
    } else {
        fs::remove_file(from)
    }
}

/// Share the runtime libraries with hard links: they take no extra space, and unlike a link to
/// the folder they keep working when the runtime is updated. Other drives get a copy.
fn link_tree(source: &Path, target: &Path) -> Result<(), String> {
    fs::create_dir_all(target).map_err(|e| e.to_string())?;
    for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let (from, to) = (entry.path(), target.join(entry.file_name()));
        if from.is_dir() {
            link_tree(&from, &to)?;
        } else if fs::hard_link(&from, &to).is_err() {
            fs::copy(&from, &to).map_err(|e| format!("Could not copy {}: {e}", from.display()))?;
        }
    }
    Ok(())
}

/// Put the new build in place of the installed one, keeping saves. Undone completely on failure.
fn swap_in(stage: &Path, target: &Path) -> Result<(), String> {
    if !target.exists() {
        return fs::rename(stage, target).map_err(|e| format!("Could not finish the install: {e}"));
    }
    let backup = target.with_file_name(format!(
        ".old-{}-{}",
        target.file_name().unwrap_or_default().to_string_lossy(),
        chrono_millis()
    ));
    fs::rename(target, &backup).map_err(|e| {
        format!(
            "Could not replace the installed game. Close it if it is running and try again: {e}"
        )
    })?;
    let mut carried = Vec::new();
    let result = (|| -> std::io::Result<()> {
        for name in PLAYER_DATA {
            let (from, to) = (backup.join(name), stage.join(name));
            if from.exists() && !to.exists() {
                fs::rename(&from, &to)?;
                carried.push((from, to));
            }
        }
        fs::rename(stage, target)
    })();
    if let Err(error) = result {
        for (from, to) in carried {
            let _ = fs::rename(to, from);
        }
        let _ = fs::rename(&backup, target);
        return Err(format!(
            "Could not finish the install, so the previous version was kept: {error}"
        ));
    }
    let _ = fs::remove_dir_all(backup);
    Ok(())
}

/// Remove working folders of installs that were cut off by a crash or shutdown.
pub fn sweep_leftovers() {
    let Ok(root) = library::games_dir() else {
        return;
    };
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        // `.old-*` folders are left alone: after a crash one may hold the only copy of a save.
        let name = entry.file_name();
        let idle = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|time| {
                // Another NovaPS5 window may be installing right now.
                time.elapsed()
                    .is_ok_and(|age| age > std::time::Duration::from_secs(24 * 60 * 60))
            });
        if idle && name.to_string_lossy().starts_with(".staging-") {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
}

/// Folder and executable names must be legal on Windows.
fn file_name(title: &str) -> String {
    let name: String = title
        .chars()
        .filter(|c| !c.is_control() && !"\\/:*?\"<>|".contains(*c))
        .take(90)
        .collect();
    let name = name.trim().trim_end_matches('.').to_owned();
    let reserved = ["con", "prn", "aux", "nul"].contains(&name.to_ascii_lowercase().as_str());
    if name.is_empty() || reserved {
        format!("game{name}")
    } else {
        name
    }
}

/// Install a dump and return its library entry.
pub fn install(
    app: &tauri::AppHandle,
    request: ImportRequest,
    report: Report,
) -> Result<Value, String> {
    let say = |step, message: &str, percent| {
        report(Progress {
            step,
            message,
            percent,
        })
    };
    let _turn = try_turn().unwrap_or_else(|| {
        say("validating", "Waiting for another install to finish…", 0);
        INSTALLING.lock().unwrap_or_else(|e| e.into_inner())
    });
    say("validating", "Checking the dump…", 1);
    let supplied = PathBuf::from(&request.source_path);
    let tools = find_tools(app)?;
    let games_root = library::games_dir()?;
    fs::create_dir_all(&games_root).map_err(|e| format!("Could not open the games folder: {e}"))?;

    let unpacked = games_root.join(format!(".staging-archive-{}", chrono_millis()));
    let _unpacked = Cleanup(unpacked.clone());
    let source = if supplied.is_file() && is_archive(&supplied) {
        // The unpacked size is not known yet, but it is at least this.
        let packed = supplied.metadata().map_or(0, |meta| meta.len());
        if let Some(problem) = not_enough_space(&games_root, packed)? {
            return Err(problem);
        }
        say("preparing", "Unpacking the archive…", 3);
        fs::create_dir_all(&unpacked).map_err(|e| e.to_string())?;
        run_checked(
            tar().arg("-xf").arg(&supplied).arg("-C").arg(&unpacked),
            "Unpacking the archive",
        )?;
        dump_folder(&unpacked)?
    } else if supplied.is_dir() {
        dump_folder(&supplied)?
    } else {
        return Err(format!("Could not open {}", supplied.display()));
    };
    match container(&source.join("eboot.bin")) {
        Container::Elf | Container::SelfFile => {}
        Container::Pe => {
            return Err("This folder was already converted. Choose the original dump.".into())
        }
        Container::Other => return Err("eboot.bin is encrypted, damaged or incomplete.".into()),
    }

    let meta = metadata::read(&source);
    let games = library::games()?;
    let previous = meta
        .title_id
        .as_ref()
        .and_then(|title| games.iter().find(|game| game["titleId"] == title.as_str()))
        .or_else(|| {
            let id = request.game_id.as_deref()?;
            let game = games.iter().find(|game| game["id"] == id)?;
            // Never replace a game with a dump that is known to be a different one.
            (meta.title_id.is_none() || game["titleId"].is_null()).then_some(game)
        });
    // A name the user chose outlives a reinstall.
    let chosen = request
        .name
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .or_else(|| {
            let previous = previous.filter(|game| game["customName"] == true)?;
            previous["name"].as_str().map(str::to_owned)
        });
    let custom_name = chosen.is_some();
    let stem = supplied.file_stem().unwrap_or_default().to_string_lossy();
    let name = chosen.or(meta.title).unwrap_or_else(|| stem.to_string());
    let (id, target) = match previous {
        Some(game) => (
            game["id"].as_str().unwrap_or("game").to_owned(),
            library::folder(game)?,
        ),
        None => {
            let slug = Some(safe_slug(&name))
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "game".into());
            let taken = |id: &str| {
                games.iter().any(|game| game["id"] == id) || games_root.join(id).exists()
            };
            let id = std::iter::once(slug.clone())
                .chain((2..).map(|n| format!("{slug}-{n}")))
                .find(|id| !taken(id))
                .expect("an unused id exists");
            let target = games_root.join(&id);
            (id, target)
        }
    };
    if let Some(game) = previous {
        launch::claim(game)?;
    }

    let total = dir_size(&source).max(1);
    // Next to the target, so the final swap is a rename.
    let parent = target.parent().unwrap_or(&games_root);
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let stage = parent.join(format!(".staging-{id}-{}", chrono_millis()));
    let _stage = Cleanup(stage.clone());
    // An unpacked archive is already on this drive, unless the old install is on another one.
    if !source.starts_with(&unpacked) || fs::rename(&source, &stage).is_err() {
        if let Some(problem) = not_enough_space(parent, total)? {
            return Err(problem);
        }
        let (mut done, mut shown) = (0, 0);
        copy_tree(&source, &stage, &mut |bytes| {
            done += bytes;
            let percent = 5 + (done.min(total) * 45 / total) as u8;
            if percent != shown {
                shown = percent;
                say("copying", "Copying game files…", percent);
            }
        })?;
    }

    say("unwrapping-eboot", "Preparing the game executable…", 52);
    let input = stage.join("input.elf");
    fs::copy(stage.join("eboot.bin"), &input).map_err(|e| e.to_string())?;
    if container(&input) == Container::SelfFile {
        tools.unwrap(&input)?;
    }
    say("preparing-modules", "Preparing game modules…", 58);
    let prepared = modules::prepare(&stage, &|file| tools.unwrap(file))?;

    // Only the dump's own files belong under app0. Whatever the relinker writes next to them
    // (the game exe and its side files) must stay at the root: the exe resolves app0/ and libs/
    // relative to its own folder.
    let entries = dump_entries(&stage).map_err(|e| e.to_string())?;
    let exe_name = format!("{}.exe", file_name(&name));
    say("relinking", "Converting for Windows…", 65);
    let mut skipped = convert(&tools, &stage, &stage.join(&exe_name), &prepared, report)?;
    skipped.extend(prepared.skipped);

    say("building-layout", "Setting up the game folder…", 88);
    let app0 = stage.join("app0");
    fs::create_dir_all(&app0).map_err(|e| e.to_string())?;
    for entry in entries {
        merge_move(&stage.join(&entry), &app0.join(&entry))
            .map_err(|e| format!("Could not place {} in app0: {e}", entry.to_string_lossy()))?;
    }
    for consumed in ["sce_module", "sce_modules"] {
        let _ = fs::remove_dir_all(stage.join(consumed));
    }
    let _ = fs::remove_file(&input);
    let cover = ["icon0.png", "pic0.png", "pic1.png"]
        .iter()
        .map(|art| app0.join("sce_sys").join(art))
        .find(|art| art.is_file())
        .is_some_and(|art| fs::copy(art, stage.join("cover.png")).is_ok());
    let hero = metadata::hero(&stage);
    // Measured before the shared libraries are linked in: they take no space of their own.
    let size = dir_size(&stage);
    link_tree(&tools.libs, &stage.join("libs"))?;

    say("finalizing", "Finishing…", 95);
    let claim = previous.map(launch::claim).transpose()?;
    swap_in(&stage, &target)?;
    let mut game = json!({
        "id": id, "name": name, "titleId": meta.title_id, "sourcePath": supplied,
        "installPath": target, "exePath": target.join(&exe_name), "sizeBytes": size,
        "cover": cover.then_some("cover.png"), "hero": hero, "status": "ready",
        "installedAt": chrono_millis() as u64, "runtimeVersion": tools.version, "customName": custom_name,
    });
    library::update(|games| {
        // Read again: settings may have changed while this ran.
        if let Some(index) = games.iter().position(|other| other["id"] == id.as_str()) {
            let old = games.remove(index);
            for key in [
                "graphics",
                "compatibility",
                "lastPlayedAt",
                "playTimeSeconds",
                "favorite",
                "hidden",
                "collections",
                "notes",
            ] {
                if !old[key].is_null() {
                    game[key] = old[key].clone();
                }
            }
        }
        games.push(game.clone());
        Ok(())
    })?;

    drop(claim);

    say("launch-test", "Starting the game to test it…", 97);
    let mut result = launch::probe(app, &game);
    if matches!(
        result,
        launch::Probe::Failed {
            trophy_abort: true,
            ..
        }
    ) {
        // Reversible per game in the Compatibility panel, and better than a game that cannot start.
        game["compatibility"] = json!({"trophyData": "placeholders"});
        result = launch::probe(app, &game);
    }
    let (state, detail) = match result {
        launch::Probe::Works => ("works", "The game started and kept running.".to_owned()),
        launch::Probe::Failed { reason, .. } if skipped.is_empty() => ("failed", reason),
        launch::Probe::Failed { reason, .. } => (
            "failed",
            format!(
                "{reason}. These game modules could not be converted: {}",
                skipped.join(", ")
            ),
        ),
    };
    library::update_game(&id, |entry| {
        entry["launchState"] = json!(state);
        entry["launchDetail"] = json!(detail);
        if !game["compatibility"].is_null() {
            entry["compatibility"] = game["compatibility"].clone();
        }
    })
}

/// Install in the background and stream `install:progress`.
pub fn start(app: tauri::AppHandle, request: ImportRequest) -> Value {
    let job = format!("{}-{}", chrono_millis(), std::process::id());
    let response = json!({"jobId": job});
    std::thread::spawn(move || {
        let emit = |value: Value| {
            let _ = app.emit("install:progress", value);
        };
        let result = install(&app, request, &|progress| {
            emit(
                json!({"jobId": job, "step": progress.step, "message": progress.message,
                "percent": progress.percent, "status": "running"}),
            );
        });
        emit(match result {
            Ok(game) => {
                json!({"jobId": job, "step": "done", "message": "Installed", "percent": 100,
                "status": "done", "gameId": game["id"], "gameName": game["name"],
                "launchState": game["launchState"], "launchDetail": game["launchDetail"]})
            }
            Err(error) => json!({"jobId": job, "step": "done", "message": error, "percent": 100,
                "status": "error", "error": error}),
        });
    });
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> (PathBuf, Cleanup) {
        let dir = std::env::temp_dir().join(format!("novaps5-{name}-{}", chrono_millis()));
        fs::create_dir_all(&dir).unwrap();
        (dir.clone(), Cleanup(dir))
    }

    #[test]
    fn only_dump_files_move_into_app0() {
        let (stage, _cleanup) = temp("layout");
        let app0 = stage.join("app0");
        fs::create_dir_all(stage.join("Media/Modules")).unwrap();
        for file in ["eboot.bin", "data.js", "Media/a.ogg", "Media/Modules/m.prx"] {
            fs::write(stage.join(file), "dump").unwrap();
        }
        let names = dump_entries(&stage).unwrap();

        // What the relinker writes.
        fs::create_dir_all(app0.join("Media/Modules")).unwrap();
        fs::write(stage.join("Game.exe"), "pe").unwrap();
        fs::write(app0.join("Media/Modules/m.prx"), "converted").unwrap();

        for name in names {
            merge_move(&stage.join(&name), &app0.join(&name)).unwrap();
        }
        assert!(stage.join("Game.exe").is_file());
        assert!(app0.join("data.js").is_file() && app0.join("eboot.bin").is_file());
        assert!(app0.join("Media/a.ogg").is_file());
        assert!(!stage.join("Media").exists());
        assert_eq!(
            fs::read_to_string(app0.join("Media/Modules/m.prx")).unwrap(),
            "converted"
        );
    }

    #[test]
    fn reinstalling_keeps_saves() {
        let (root, _cleanup) = temp("swap");
        let (stage, target) = (root.join(".staging-g"), root.join("g"));
        fs::create_dir_all(target.join("_sd/SAVEDATA00")).unwrap();
        fs::write(target.join("_sd/SAVEDATA00/save"), "progress").unwrap();
        fs::create_dir_all(target.join(SCREENSHOTS)).unwrap();
        fs::write(target.join(SCREENSHOTS).join("a.png"), "shot").unwrap();
        fs::write(target.join("anyps5-input.ini"), "Cross = KEY:X").unwrap();
        fs::create_dir_all(target.join("_trophy")).unwrap();
        fs::write(target.join("_trophy/1_0.txt"), "3 63").unwrap();
        fs::write(target.join("old.exe"), "old").unwrap();
        fs::create_dir_all(&stage).unwrap();
        fs::write(stage.join("new.exe"), "new").unwrap();

        swap_in(&stage, &target).unwrap();
        assert_eq!(
            fs::read_to_string(target.join("_sd/SAVEDATA00/save")).unwrap(),
            "progress"
        );
        assert!(target.join(SCREENSHOTS).join("a.png").is_file());
        assert!(target.join("anyps5-input.ini").is_file());
        assert!(target.join("_trophy/1_0.txt").is_file());
        assert!(target.join("new.exe").is_file() && !target.join("old.exe").exists());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);

        // The staging folder is gone, so this swap fails and must change nothing.
        assert!(swap_in(&stage, &target).is_err());
        assert!(target.join("new.exe").is_file() && target.join("_sd/SAVEDATA00/save").is_file());
    }

    #[test]
    fn names_are_legal_on_windows() {
        assert_eq!(file_name("Ratchet & Clank: Rift?"), "Ratchet & Clank Rift");
        assert_eq!(file_name("..."), "game");
        assert_eq!(file_name("CON"), "gameCON");
    }

    #[test]
    fn reads_converter_progress() {
        assert_eq!(
            relink_progress("PRX conversion | ####   |  42%"),
            Some(("prx conversion".into(), 42))
        );
        assert_eq!(relink_progress("[layout] app0/x"), None);
    }
}
