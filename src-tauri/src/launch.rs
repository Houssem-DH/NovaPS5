//! Starting converted games, watching them, and explaining why one did not start.

use serde_json::{json, Value};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Child, ExitStatus},
    sync::{Mutex, MutexGuard, OnceLock},
    time::{Duration, Instant},
};
use tauri::{Emitter, Manager};

use crate::{activity, chrono_millis, command, library, saves, system};

/// A non-zero exit this soon after launch means the game never really started.
const STARTUP_WINDOW: Duration = Duration::from_secs(20);
/// How long the post-install test watches a game before calling it working.
const PROBE_TIME: Duration = Duration::from_secs(10);
/// How long a game may take to close by itself before it is ended.
const CLOSE_TIME: Duration = Duration::from_secs(6);

fn sessions() -> MutexGuard<'static, HashMap<String, Value>> {
    static SESSIONS: OnceLock<Mutex<HashMap<String, Value>>> = OnceLock::new();
    SESSIONS
        .get_or_init(Default::default)
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

static CLAIMED: Mutex<Vec<String>> = Mutex::new(Vec::new());

fn claimed() -> MutexGuard<'static, Vec<String>> {
    CLAIMED
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Exclusive use of an installed game: held while it runs, is moved, replaced or removed.
pub struct Claim(String);

impl Drop for Claim {
    fn drop(&mut self) {
        claimed().retain(|id| *id != self.0);
    }
}

pub fn claim(game: &Value) -> Result<Claim, String> {
    let id = game["id"].as_str().ok_or("Game entry has no id")?;
    let name = game["name"].as_str().unwrap_or(id);
    let mut all = claimed();
    if all.iter().any(|other| other == id) || exe_in_use(game) {
        return Err(format!("{name} is running. Close it first."));
    }
    all.push(id.to_owned());
    Ok(Claim(id.to_owned()))
}

/// A game can outlive NovaPS5. Windows does not let the file of a running program be written.
fn exe_in_use(game: &Value) -> bool {
    const SHARING_VIOLATION: i32 = 32;
    fs::OpenOptions::new()
        .write(true)
        .open(game["exePath"].as_str().unwrap_or(""))
        .is_err_and(|error| error.raw_os_error() == Some(SHARING_VIOLATION))
}

pub fn is_running(game: &Value) -> bool {
    claimed().iter().any(|id| game["id"] == id.as_str()) || exe_in_use(game)
}

/// AnyPS5 refuses to start on a value it does not know, so every setting is checked here.
fn environment(graphics: &Value) -> Vec<(&'static str, String)> {
    let one_of = |key: &str, allowed: &[&str]| -> Option<String> {
        graphics[key]
            .as_str()
            .filter(|value| allowed.contains(value))
            .map(str::to_owned)
    };
    let on = |key: &str| graphics[key] == true;
    let mut env = vec![(
        "ANYPS5_PRESENT_MODE",
        one_of(
            "presentMode",
            &["fifo", "fifo_latest_ready", "mailbox", "immediate"],
        )
        .unwrap_or_else(|| "fifo".into()),
    )];
    if let Some(gpu) = graphics["gpu"]
        .as_str()
        .map(str::trim)
        .filter(|gpu| !gpu.is_empty())
    {
        env.push(("ANYPS5_GPU", gpu.into()));
    }
    if graphics["upscaler"] == "fsr" {
        let sharpness = graphics["fsrSharpness"]
            .as_f64()
            .unwrap_or(0.2)
            .clamp(0.0, 2.0);
        env.push(("ANYPS5_UPSCALE", "fsr".into()));
        env.push(("ANYPS5_FSR_SHARPNESS", format!("{sharpness:.2}")));
    }
    match graphics["windowMode"].as_str() {
        Some("fullscreen") => env.push(("ANYPS5_FULLSCREEN", "1".into())),
        Some("borderless") => env.push(("ANYPS5_WINDOW_MODE", "borderless".into())),
        _ => {}
    }
    if let Some(limit) = graphics["fpsLimit"].as_u64().filter(|limit| *limit > 0) {
        env.push(("ANYPS5_FPS_LIMIT", limit.min(1000).to_string()));
    }
    if let Some(language) = graphics["language"]
        .as_u64()
        .filter(|language| *language <= 30)
    {
        env.push(("ANYPS5_LANGUAGE", language.to_string()));
    }
    if on("muteInBackground") {
        env.push(("ANYPS5_MUTE_ON_FOCUS_LOSS", "1".into()));
    }
    if graphics["aspect"] == "stretch" {
        env.push(("ANYPS5_ASPECT", "stretch".into()));
    }
    match graphics["outputResolution"].as_str() {
        Some("1080p") => env.push(("APS5_OUTPUT_RESOLUTION", "1920x1080".into())),
        Some("2160p") => env.push(("APS5_OUTPUT_RESOLUTION", "3840x2160".into())),
        _ => {}
    }
    // 100 is the runtime's own default for both, so only a lower value is worth sending.
    for (key, name) in [("volume", "ANYPS5_VOLUME"), ("rumble", "ANYPS5_RUMBLE")] {
        if let Some(percent) = graphics[key].as_u64().filter(|percent| *percent < 100) {
            env.push((name, percent.to_string()));
        }
    }
    if on("padStatus") {
        env.push(("ANYPS5_PAD_STATUS", "1".into()));
    }
    if on("overlay") {
        let page = if on("overlayDetailed") { "2" } else { "1" };
        env.push(("ANYPS5_OVERLAY", page.into()));
        env.push((
            "ANYPS5_OVERLAY_POS",
            one_of("overlayPosition", &["tl", "tr", "bl", "br"]).unwrap_or_else(|| "tl".into()),
        ));
    }
    if graphics["shaderCache"] == false {
        env.push(("ANYPS5_NO_SHADER_CACHE", "1".into()));
    }
    if on("gpuProfile") {
        env.push(("APS5_PROFILE_GPU", "1".into()));
    }
    if on("drawProfile") {
        env.push(("APS5_PROFILE_DRAW", "1".into()));
    }
    env
}

/// Written by the runtime next to the game when a run ends.
const REPORT: &str = "anyps5-report.json";
/// How much of the end of a log the app shows.
const LOG_TAIL: u64 = 64 * 1024;

struct Running {
    _claim: Claim,
    child: Child,
    started: Instant,
    log: Option<PathBuf>,
    telemetry: Option<PathBuf>,
}

fn log_path(app: &tauri::AppHandle, id: &str) -> Option<PathBuf> {
    let dir = app.path().app_data_dir().ok()?.join("logs");
    Some(dir.join(format!("{id}.log")))
}

fn create_log(app: &tauri::AppHandle, id: &str) -> Option<(PathBuf, fs::File)> {
    let path = log_path(app, id)?;
    fs::create_dir_all(path.parent()?).ok()?;
    let file = fs::File::create(&path).ok()?;
    Some((path, file))
}

/// One telemetry folder per launch; only the newest is ever read.
fn telemetry_dir(app: &tauri::AppHandle, id: &str) -> Option<PathBuf> {
    let root = app.path().app_data_dir().ok()?.join("telemetry").join(id);
    let _ = fs::remove_dir_all(&root);
    let dir = root.join(chrono_millis().to_string());
    fs::create_dir_all(&dir).ok()?;
    Some(dir)
}

fn start(app: &tauri::AppHandle, game: &Value) -> Result<Running, String> {
    let id = game["id"].as_str().ok_or("Game entry has no id")?;
    let claim = claim(game)?;
    let exe = Path::new(game["exePath"].as_str().unwrap_or(""));
    if !exe.is_file() {
        return Err(
            "The game executable is missing from its install folder. Reinstall the game.".into(),
        );
    }
    let dir = library::folder(game)?;
    // Files may have been replaced since the mode was chosen; the saved mode is what counts.
    set_trophy_mode(&dir, game["compatibility"]["trophyData"] == "placeholders")?;

    // A run that crashes writes no report, and the one before it must not be taken for it.
    let _ = fs::remove_file(dir.join(REPORT));

    let graphics = &game["graphics"];
    let mut child = command(exe);
    child.current_dir(&dir).envs(environment(graphics));
    let mut telemetry = None;
    if graphics["telemetry"] != false {
        if let Some(dir) = telemetry_dir(app, id) {
            child.env("APS5_VIDEOOUT_TELEMETRY_DIR", &dir);
            telemetry = Some(dir.join("videoout.jsonl"));
        }
    }
    // The game's own output is the only record of why it refused to start.
    let mut log = None;
    if let Some((path, file)) = create_log(app, id) {
        if let Ok(copy) = file.try_clone() {
            child.stdout(copy).stderr(file);
            log = Some(path);
        }
    }
    let child = child
        .spawn()
        .map_err(|e| format!("Could not launch the game: {e}"))?;
    Ok(Running {
        _claim: claim,
        child,
        started: Instant::now(),
        log,
        telemetry,
    })
}

/// Publish the session and follow the process until it ends.
fn track(app: &tauri::AppHandle, game: &Value, mut running: Running) {
    let id = game["id"].as_str().unwrap_or("");
    let started_at = chrono_millis() as u64;
    sessions().insert(
        id.to_owned(),
        json!({
            "active": true, "pid": running.child.id(), "startedAt": started_at, "endedAt": null,
            "telemetry": running.telemetry.is_some(), "telemetryPath": running.telemetry,
            "samples": [], "dropped": 0, "lastSampleAt": null
        }),
    );
    let _ = library::update_game(id, |game| game["lastPlayedAt"] = json!(started_at));
    let _ = app.emit("library:changed", ());
    let (app, id, game) = (app.clone(), id.to_owned(), game.clone());
    std::thread::spawn(move || {
        let mut saved = 0;
        let mut saved_next = 60;
        let mut save_time = |played: Duration| {
            let _ = library::update_game(&id, |game| {
                let total = game["playTimeSeconds"].as_u64().unwrap_or(0);
                game["playTimeSeconds"] = json!(total + played.as_secs() - saved);
            });
            saved = played.as_secs();
            let name = game["name"].as_str().unwrap_or(&id);
            let _ = activity::record(&id, name, started_at, saved);
        };
        let stopping = || sessions().get(&id).is_some_and(|session| session["stopping"] == true);
        let mut asked: Option<Instant> = None;
        let status = loop {
            match running.child.try_wait() {
                Ok(None) => std::thread::sleep(Duration::from_millis(500)),
                Ok(Some(status)) => break Some(status),
                Err(_) => break None,
            }
            match asked {
                None if stopping() => {
                    asked = Some(Instant::now());
                    // Closing its window lets the runtime finish writing and save its report.
                    if !system::close_windows(running.child.id()) {
                        let _ = running.child.kill();
                    }
                }
                Some(since) if since.elapsed() > CLOSE_TIME => {
                    let _ = running.child.kill();
                }
                _ => {}
            }
            // Saved as it goes: NovaPS5 may be closed before the game is.
            if running.started.elapsed().as_secs() >= saved_next {
                saved_next += 60;
                save_time(running.started.elapsed());
            }
        };
        let played = running.started.elapsed();
        save_time(played);
        let log = running.log.take();
        // Before the claim is released, so nothing is writing the saves.
        let backup = saves::back_up(&game, true);
        drop(running);
        if let Some(session) = sessions().get_mut(&id) {
            session["active"] = json!(false);
            session["endedAt"] = json!(chrono_millis() as u64);
        }
        let _ = app.emit("library:changed", ());
        if let Err(error) = backup {
            let _ = app.emit("game:failed", error);
        }
        if let Some(status) = status {
            if asked.is_none() && !status.success() && played < STARTUP_WINDOW {
                let reason = explain_exit(status, log.as_deref());
                let log = log
                    .map(|path| format!(" Log: {}", path.display()))
                    .unwrap_or_default();
                let _ = app.emit(
                    "game:failed",
                    format!("The game closed while starting: {reason}.{log}"),
                );
            }
        }
    });
}

pub fn launch(app: &tauri::AppHandle, id: &str) -> Result<(), String> {
    let game = library::find(id)?;
    let running = start(app, &game)?;
    track(app, &game, running);
    Ok(())
}

/// Ask a running game to close. The thread following it does the work.
pub fn stop(id: &str) -> Result<(), String> {
    let mut all = sessions();
    match all.get_mut(id).filter(|session| session["active"] == true) {
        Some(session) => session["stopping"] = json!(true),
        None => {
            return Err(
                "NovaPS5 did not start this game since it was opened. Close it from the game's own window.".into(),
            )
        }
    }
    Ok(())
}

pub enum Probe {
    /// Still running, and left running for the user.
    Works,
    Failed {
        reason: String,
        trophy_abort: bool,
    },
}

/// Start a freshly installed game and see whether it stays up.
pub fn probe(app: &tauri::AppHandle, game: &Value) -> Probe {
    let failed = |reason: String| Probe::Failed {
        reason,
        trophy_abort: false,
    };
    let mut running = match start(app, game) {
        Ok(running) => running,
        Err(error) => return failed(error),
    };
    while running.started.elapsed() < PROBE_TIME {
        match running.child.try_wait() {
            Ok(None) => std::thread::sleep(Duration::from_millis(200)),
            Ok(Some(status)) => {
                let output = read_log(running.log.as_deref());
                return Probe::Failed {
                    reason: explain_exit(status, running.log.as_deref()),
                    trophy_abort: trophy_abort(&output).is_some(),
                };
            }
            Err(error) => return failed(error.to_string()),
        }
    }
    track(app, game, running);
    Probe::Works
}

fn read_log(log: Option<&Path>) -> String {
    log.and_then(|path| fs::read(path).ok())
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default()
}

/// Some games look up trophies until one is missing; the runtime aborts on that lookup.
fn trophy_abort(output: &str) -> Option<&str> {
    output.lines().find(|line| {
        line.contains("sceNpTrophy2GetTrophyInfo: trophy") && line.contains("is not in")
    })
}

fn explain_exit(status: ExitStatus, log: Option<&Path>) -> String {
    explain(status.code().unwrap_or(-1), &read_log(log))
}

fn explain(code: i32, output: &str) -> String {
    let after = |marker: &str| -> Option<String> {
        let line = output.lines().find(|line| line.contains(marker))?;
        let rest = line
            .split_once(marker)?
            .1
            .trim()
            .trim_matches('"')
            .to_owned();
        (!rest.is_empty()).then_some(rest)
    };
    let file = |path: &str| path.rsplit(['\\', '/']).next().unwrap_or(path).to_owned();

    if let Some(missing) = output
        .lines()
        .filter(|line| line.contains("host CPU"))
        .find_map(|line| line.split_once("lacks "))
        .map(|(_, rest)| rest.trim())
        .filter(|rest| !rest.is_empty() && !rest.to_lowercase().starts_with("none"))
    {
        return format!("this PC's processor lacks {missing}, which the game needs");
    }
    let unresolved = output.matches("FAIL: unresolved ELF import").count();
    if unresolved > 0 {
        return format!(
            "it needs {unresolved} system functions that its AnyPS5 runtime does not have. \
             Reinstalling converts it with the newest runtime"
        );
    }
    if let Some(path) = after("FAIL: dependency module not found:") {
        return format!(
            "{} is missing from the install. Reinstall the game",
            file(&path)
        );
    }
    if trophy_abort(output).is_some() {
        return "it asked for a trophy its own data does not define. \
                Turn on placeholder trophies under Compatibility"
            .into();
    }
    if let Some(line) = after("FAIL:") {
        return line;
    }
    let code = code as u32;
    let name = match code {
        0xC0000005 => " (access violation)",
        0xC000001D => " (illegal instruction)",
        0xC0000135 => " (a required library is missing)",
        0xC0000139 => " (a required function is missing)",
        0xC0000142 => " (a library failed to start)",
        0xC0000409 => " (the runtime aborted)",
        _ => "",
    };
    format!("exit code 0x{code:X}{name}")
}

/// Hide the trophy packages (the runtime then answers with placeholders) or bring them back.
/// Returns whether anything changed.
pub fn set_trophy_mode(install: &Path, placeholders: bool) -> Result<bool, String> {
    let mut changed = false;
    for entry in fs::read_dir(install.join("app0/sce_sys/trophy2"))
        .into_iter()
        .flatten()
        .flatten()
    {
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        if !lower.starts_with("trophy") {
            continue;
        }
        let target = if placeholders && lower.ends_with(".ucp") {
            format!("{name}.disabled")
        } else if !placeholders && lower.ends_with(".ucp.disabled") {
            name[..name.len() - ".disabled".len()].to_owned()
        } else {
            continue;
        };
        fs::rename(entry.path(), entry.path().with_file_name(target))
            .map_err(|e| format!("Could not change the trophy data: {e}"))?;
        changed = true;
    }
    Ok(changed)
}

/// What the last run left behind: the runtime's report and the end of the game's output.
pub fn diagnostics(app: &tauri::AppHandle, game: &Value) -> Result<Value, String> {
    let report = crate::read_json(&library::folder(game)?.join(REPORT), Value::Null);
    let log = log_path(app, game["id"].as_str().unwrap_or("")).filter(|path| path.is_file());
    let (text, truncated) = log.as_deref().map(log_tail).unwrap_or_default();
    Ok(json!({
        "report": if report["format"] == "anyps5-report" && report["version"] == 1 { report } else { Value::Null },
        "log": text, "logTruncated": truncated, "logPath": log,
    }))
}

/// The last lines of a log, and whether earlier ones were left out. Logs can reach gigabytes.
fn log_tail(path: &Path) -> (String, bool) {
    use std::io::{Read, Seek, SeekFrom};
    let read = || -> std::io::Result<(Vec<u8>, bool)> {
        let mut file = fs::File::open(path)?;
        let skipped = file.metadata()?.len().saturating_sub(LOG_TAIL);
        file.seek(SeekFrom::Start(skipped))?;
        let mut bytes = Vec::new();
        file.take(LOG_TAIL).read_to_end(&mut bytes)?;
        if skipped > 0 {
            let line = bytes.iter().position(|&b| b == b'\n').map_or(0, |end| end + 1);
            bytes.drain(..line);
        }
        Ok((bytes, skipped > 0))
    };
    read()
        .map(|(bytes, cut)| (String::from_utf8_lossy(&bytes).into_owned(), cut))
        .unwrap_or_default()
}

/// Current or most recent run of a game, with its newest FPS samples.
pub fn session(id: &str) -> Value {
    let idle = json!({"active": false, "telemetry": false, "samples": [], "dropped": 0});
    let mut all = sessions();
    let Some(session) = all.get_mut(id) else {
        return idle;
    };
    // The log grows for the whole run, so only the lines added since the last poll are read.
    // The lock is held across the read so two polls never consume the same lines twice.
    let read_from = session["telemetryRead"].as_u64().unwrap_or(0);
    if let Some((added, read_to)) = session["telemetryPath"]
        .as_str()
        .and_then(|path| read_new_lines(Path::new(path), read_from))
    {
        let mut samples = session["samples"].take().as_array_mut().map(std::mem::take).unwrap_or_default();
        let mut dropped = session["dropped"].as_u64().unwrap_or(0);
        let mut sampled = false;
        for event in added
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        {
            if event["ev"] == "present" {
                if let (Some(time), Some(fps)) = (event["t_ns"].as_u64(), event["fps"].as_f64()) {
                    samples.push(json!({"t": time / 1_000_000, "fps": fps.max(0.0)}));
                    sampled = true;
                }
            } else if event["ev"] == "drops" {
                dropped = dropped.max(event["dropped"].as_u64().unwrap_or(0));
            }
        }
        let samples = samples.split_off(samples.len().saturating_sub(SESSION_SAMPLES));
        if sampled {
            session["lastSampleAt"] = json!(chrono_millis() as u64);
        }
        session["samples"] = json!(samples);
        session["dropped"] = json!(dropped);
        session["telemetryRead"] = json!(read_to);
    }
    let mut result = session.clone();
    if let Some(entry) = result.as_object_mut() {
        entry.remove("telemetryPath");
        entry.remove("telemetryRead");
    }
    result
}

/// FPS samples a session keeps for its graph and stats.
const SESSION_SAMPLES: usize = 240;

/// The complete lines written after byte `from`, and the offset just past them.
/// A line still being written stays unread until its newline arrives.
fn read_new_lines(path: &Path, from: u64) -> Option<(String, u64)> {
    use std::io::{Read, Seek, SeekFrom};
    let mut file = fs::File::open(path).ok()?;
    file.seek(SeekFrom::Start(from)).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    let complete = bytes.iter().rposition(|&b| b == b'\n').map_or(0, |end| end + 1);
    bytes.truncate(complete);
    Some((String::from_utf8_lossy(&bytes).into_owned(), from + complete as u64))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(graphics: Value, key: &str) -> Option<String> {
        environment(&graphics)
            .into_iter()
            .find(|(name, _)| *name == key)
            .map(|(_, value)| value)
    }

    #[test]
    fn fsr_is_sent_only_when_chosen_and_stays_in_range() {
        assert_eq!(get(json!({}), "ANYPS5_UPSCALE"), None);
        assert_eq!(
            get(json!({"fsrSharpness": 1}), "ANYPS5_FSR_SHARPNESS"),
            None
        );
        let fsr = json!({"upscaler": "fsr", "fsrSharpness": 9});
        assert_eq!(get(fsr.clone(), "ANYPS5_UPSCALE").as_deref(), Some("fsr"));
        assert_eq!(get(fsr, "ANYPS5_FSR_SHARPNESS").as_deref(), Some("2.00"));
        assert_eq!(get(json!({"upscaler": "dlss"}), "ANYPS5_UPSCALE"), None);
    }

    #[test]
    fn damaged_settings_never_reach_the_runtime() {
        let bad = json!({"presentMode": "turbo", "overlay": true, "overlayPosition": "middle",
            "windowMode": "cinema", "fpsLimit": -5, "language": 99});
        let env = environment(&bad);
        assert_eq!(
            env,
            [
                ("ANYPS5_PRESENT_MODE", "fifo".to_string()),
                ("ANYPS5_OVERLAY", "1".into()),
                ("ANYPS5_OVERLAY_POS", "tl".into()),
            ]
        );
        assert_eq!(
            get(json!({"windowMode": "fullscreen"}), "ANYPS5_FULLSCREEN").as_deref(),
            Some("1")
        );
        assert_eq!(
            get(json!({"fpsLimit": 30}), "ANYPS5_FPS_LIMIT").as_deref(),
            Some("30")
        );
    }

    #[test]
    fn only_changed_picture_and_sound_settings_are_sent() {
        let defaults = json!({"aspect": "keep", "outputResolution": "auto", "volume": 100,
            "rumble": 100, "padStatus": false, "overlay": false, "overlayDetailed": true});
        assert_eq!(environment(&defaults).len(), 1);
        let changed = json!({"aspect": "stretch", "outputResolution": "1080p", "volume": 0,
            "rumble": 40, "padStatus": true, "overlay": true, "overlayDetailed": true});
        for (name, value) in [
            ("ANYPS5_ASPECT", "stretch"),
            ("APS5_OUTPUT_RESOLUTION", "1920x1080"),
            ("ANYPS5_VOLUME", "0"),
            ("ANYPS5_RUMBLE", "40"),
            ("ANYPS5_PAD_STATUS", "1"),
            ("ANYPS5_OVERLAY", "2"),
        ] {
            assert_eq!(get(changed.clone(), name).as_deref(), Some(value), "{name}");
        }
        let bad = json!({"aspect": "wide", "outputResolution": "8k", "volume": -1, "rumble": "x"});
        assert_eq!(environment(&bad).len(), 1);
    }

    #[test]
    fn long_logs_are_cut_at_a_line() {
        let path = std::env::temp_dir().join(format!("novaps5-tail-{}.log", std::process::id()));
        fs::write(&path, "short\n").unwrap();
        assert_eq!(log_tail(&path), ("short\n".to_string(), false));
        fs::write(&path, "0123456789\n".repeat(10_000)).unwrap();
        let (text, cut) = log_tail(&path);
        let _ = fs::remove_file(&path);
        assert!(cut && text.len() as u64 <= LOG_TAIL);
        assert!(text.starts_with("0123456789\n") && text.ends_with("0123456789\n"));
    }

    #[test]
    fn explains_why_a_game_stopped() {
        assert!(explain(
            1,
            "FAIL: unresolved ELF import a from x\nFAIL: unresolved ELF import b from x"
        )
        .contains("2 system functions"));
        assert!(explain(
            1,
            "FAIL: dependency module not found: C:\\g\\libs\\libSceUlt.prx"
        )
        .starts_with("libSceUlt.prx"));
        assert!(explain(
            1,
            "what(): sceNpTrophy2GetTrophyInfo: trophy 35 is not in /app0/x"
        )
        .contains("trophy"));
        assert!(
            explain(1, "[x] host CPU Old: has SSE; lacks AVX2, FMA").contains("lacks AVX2, FMA")
        );
        assert!(explain(0xC0000005u32 as i32, "").contains("access violation"));
    }
}
