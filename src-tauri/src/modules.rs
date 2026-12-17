//! Guest modules of a staged dump: which files the relinker should convert, and clean-up of the
//! ones that would make it abort (backups, old outputs, duplicates, stand-in system libraries).

use std::{
    collections::HashSet,
    fs,
    io::Read,
    path::{Path, PathBuf},
};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Container {
    SelfFile,
    Elf,
    Pe,
    Other,
}

pub fn container(path: &Path) -> Container {
    let mut magic = [0u8; 4];
    if fs::File::open(path)
        .and_then(|mut f| f.read_exact(&mut magic))
        .is_err()
    {
        return Container::Other;
    }
    match magic {
        [0x7f, b'E', b'L', b'F'] => Container::Elf,
        [0x4f, 0x15, 0x3d, 0x1d] | [0x54, 0x14, 0xf5, 0xee] => Container::SelfFile,
        [b'M', b'Z', ..] => Container::Pe,
        _ => Container::Other,
    }
}

#[derive(Clone, Debug)]
pub struct Module {
    /// Folder relative to the dump root, with forward slashes.
    pub dir: String,
    pub name: String,
    pub path: PathBuf,
    pub soname: Option<String>,
}

#[derive(Default)]
pub struct Prepared {
    pub modules: Vec<Module>,
    /// Module names left out because they cannot be converted.
    pub skipped: Vec<String>,
}

const STANDARD_DIRS: [&str; 3] = ["sce_module", "sce_modules", "prx"];

fn rank(dir: &str) -> usize {
    STANDARD_DIRS
        .iter()
        .position(|name| dir.eq_ignore_ascii_case(name))
        .unwrap_or(STANDARD_DIRS.len())
}

fn is_module_dir(name: &str) -> bool {
    [
        "sce_module",
        "sce_modules",
        "prx",
        "module",
        "modules",
        "plugin",
        "plugins",
    ]
    .contains(&name.to_ascii_lowercase().as_str())
}

/// `fakelib` folders hold stand-ins for system libraries. The runtime has real ones, and
/// converting the stand-ins stops the game from starting.
fn is_shim_dir(name: &str) -> bool {
    [
        "fakelib",
        "fakelibs",
        "fake_lib",
        "fake_libs",
        "fake-lib",
        "fake-libs",
    ]
    .contains(&name.to_ascii_lowercase().as_str())
}

fn has_module_extension(name: &str) -> bool {
    [".prx", ".sprx", ".so", ".elf"]
        .iter()
        .any(|ext| name.ends_with(ext))
}

/// Backups and earlier conversion outputs. The relinker picks modules by content, so these would
/// collide with the real file.
fn is_leftover(lower: &str) -> bool {
    lower.ends_with(".guest.prx")
        || lower.ends_with('~')
        || [".bak", ".backup", ".old", ".orig", ".esbak"]
            .iter()
            .any(|ext| lower.ends_with(ext) || lower.contains(&format!("{ext}.")))
}

struct Found {
    modules: Vec<Module>,
    leftovers: Vec<PathBuf>,
}

fn visit(dir: &Path, rel: &str, depth: usize, found: &mut Found) {
    if depth > 6 {
        return;
    }
    let mut entries: Vec<_> = fs::read_dir(dir).into_iter().flatten().flatten().collect();
    entries.sort_by_key(|entry| entry.file_name());
    let mut files = Vec::new();
    for entry in entries {
        let name = entry.file_name().to_string_lossy().to_string();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            if ["sce_sys", "app0", "__MACOSX"].contains(&name.as_str()) || is_shim_dir(&name) {
                continue;
            }
            let child = if rel.is_empty() {
                name
            } else {
                format!("{rel}/{name}")
            };
            visit(&entry.path(), &child, depth + 1, found);
        } else if kind.is_file() && !rel.is_empty() {
            files.push((name, entry.path()));
        }
    }
    let named = is_module_dir(rel.rsplit('/').next().unwrap_or(""));
    // Reading the first bytes of every asset would be far too slow, so only folders that look
    // like module folders, or that hold a file named like a module, are inspected.
    if !named
        && !files
            .iter()
            .any(|(name, _)| has_module_extension(&name.to_ascii_lowercase()))
    {
        return;
    }
    let is_module = |path: &Path| matches!(container(path), Container::Elf | Container::SelfFile);
    let has_modules = files
        .iter()
        .any(|(name, path)| !is_leftover(&name.to_ascii_lowercase()) && is_module(path));
    if !named && !has_modules {
        return;
    }
    for (name, path) in files {
        let lower = name.to_ascii_lowercase();
        if is_leftover(&lower) {
            if lower.ends_with(".guest.prx") || is_module(&path) {
                found.leftovers.push(path);
            }
        } else if is_module(&path) {
            found.modules.push(Module {
                dir: rel.to_owned(),
                name,
                path,
                soname: None,
            });
        }
    }
}

/// DT_SONAME of a plain 64-bit little-endian ELF.
fn soname(path: &Path) -> Option<String> {
    let data = fs::read(path).ok()?;
    let u64_at = |at: usize| -> Option<usize> {
        usize::try_from(u64::from_le_bytes(
            data.get(at..at.checked_add(8)?)?.try_into().ok()?,
        ))
        .ok()
    };
    let u16_at = |at: usize| -> Option<usize> {
        Some(u16::from_le_bytes(data.get(at..at.checked_add(2)?)?.try_into().ok()?) as usize)
    };
    if data.get(..6)? != [0x7f, b'E', b'L', b'F', 2, 1] {
        return None;
    }
    let (table, size, count) = (u64_at(32)?, u16_at(54)?, u16_at(56)?);
    let mut loads = Vec::new();
    let mut dynamic = None;
    for index in 0..count {
        let at = table.checked_add(index * size)?;
        let segment = (u64_at(at + 8)?, u64_at(at + 16)?, u64_at(at + 32)?);
        match data.get(at..at + 4)? {
            [1, 0, 0, 0] => loads.push(segment),
            [2, 0, 0, 0] => dynamic = Some(segment),
            _ => {}
        }
    }
    let (start, _, length) = dynamic?;
    let (mut strings, mut name) = (None, None);
    for at in (start..start.checked_add(length)?).step_by(16) {
        match u64_at(at)? {
            0 => break,
            5 => strings = u64_at(at + 8),
            14 => name = u64_at(at + 8),
            _ => {}
        }
    }
    let (strings, name) = (strings?, name?);
    let (offset, address, _) = loads
        .into_iter()
        .find(|(_, address, size)| strings >= *address && strings - address < *size)?;
    let at = offset.checked_add(strings - address)?.checked_add(name)?;
    let raw = data.get(at..)?.split(|b| *b == 0).next()?;
    (!raw.is_empty()).then(|| String::from_utf8_lossy(raw).to_string())
}

/// Keep the best copy for every key and delete the others from the staging folder.
fn drop_duplicates(modules: &mut Vec<Module>, key: impl Fn(&Module) -> Option<String>) {
    modules.sort_by(|a, b| {
        (rank(&a.dir), &a.dir, a.name.len(), &a.name).cmp(&(
            rank(&b.dir),
            &b.dir,
            b.name.len(),
            &b.name,
        ))
    });
    let mut seen = HashSet::new();
    modules.retain(|module| {
        let keep = key(module).is_none_or(|key| seen.insert(key.to_lowercase()));
        if !keep {
            let _ = fs::remove_file(&module.path);
        }
        keep
    });
}

/// Get a staged dump into the shape the relinker accepts.
pub fn prepare(
    stage: &Path,
    unwrap: &dyn Fn(&Path) -> Result<(), String>,
) -> Result<Prepared, String> {
    // The relinker refuses a dump with both spellings.
    let (single, plural) = (stage.join("sce_module"), stage.join("sce_modules"));
    if single.is_dir() && plural.is_dir() {
        for entry in fs::read_dir(&plural).map_err(|e| e.to_string())?.flatten() {
            let to = single.join(entry.file_name());
            if !to.exists() {
                fs::rename(entry.path(), to).map_err(|e| e.to_string())?;
            }
        }
        fs::remove_dir_all(&plural).map_err(|e| e.to_string())?;
    }

    let mut found = Found {
        modules: Vec::new(),
        leftovers: Vec::new(),
    };
    visit(stage, "", 0, &mut found);
    for path in found.leftovers {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }

    let mut prepared = Prepared {
        modules: found.modules,
        skipped: Vec::new(),
    };
    let skipped = &mut prepared.skipped;
    prepared.modules.retain_mut(|module| {
        let convertible = module
            .name
            .bytes()
            .all(|b| (0x20..0x7f).contains(&b) && b != b':' && b != b'$');
        // One bad module should not cost the user the whole install.
        let ok = convertible
            && (container(&module.path) == Container::Elf || unwrap(&module.path).is_ok());
        if ok {
            module.soname = soname(&module.path);
        } else {
            skipped.push(module.name.clone());
            let _ = fs::remove_file(&module.path);
        }
        ok
    });
    // Only now: an unusable copy must not win over a good one.
    drop_duplicates(&mut prepared.modules, |module| Some(module.name.clone()));
    let Prepared { modules, skipped } = &mut prepared;
    skipped.retain(|name| {
        !modules
            .iter()
            .any(|module| module.name.eq_ignore_ascii_case(name))
    });
    drop_duplicates(&mut prepared.modules, |module| module.soname.clone());

    if !STANDARD_DIRS.iter().any(|dir| stage.join(dir).is_dir()) {
        fs::create_dir(&single).map_err(|e| e.to_string())?;
    }
    Ok(prepared)
}

impl Prepared {
    /// Folders the relinker does not look into by itself.
    pub fn extra_dirs(&self) -> Vec<String> {
        let mut dirs: Vec<String> = self
            .modules
            .iter()
            .filter(|module| rank(&module.dir) == STANDARD_DIRS.len())
            .map(|module| module.dir.clone())
            .collect();
        dirs.sort();
        dirs.dedup();
        dirs
    }

    /// Modules a relinker failure names. Only its `FAIL:`/`Input:` lines count: normal output
    /// mentions every module.
    pub fn named_in(&self, output: &str) -> Vec<String> {
        let text = output
            .lines()
            .map(str::trim)
            .filter(|line| line.starts_with("FAIL:") || line.starts_with("Input:"))
            .collect::<Vec<_>>()
            .join("\n")
            .to_lowercase();
        self.modules
            .iter()
            .filter(|module| {
                let named = |value: &str| value.len() >= 4 && text.contains(&value.to_lowercase());
                named(&module.name) || module.soname.as_deref().is_some_and(named)
            })
            .map(|module| module.name.clone())
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Minimal ELF64 with a dynamic section that only names the module.
    fn elf(soname: &str) -> Vec<u8> {
        let mut data = vec![0u8; 64 + 2 * 56 + 48];
        data[..6].copy_from_slice(&[0x7f, b'E', b'L', b'F', 2, 1]);
        data[32..40].copy_from_slice(&64u64.to_le_bytes());
        data[54..56].copy_from_slice(&56u16.to_le_bytes());
        data[56..58].copy_from_slice(&2u16.to_le_bytes());
        let total = (data.len() + soname.len() + 2) as u64;
        for (at, kind, offset, size) in [(64, 1u32, 0u64, total), (120, 2, 176, 48)] {
            data[at..at + 4].copy_from_slice(&kind.to_le_bytes());
            data[at + 8..at + 16].copy_from_slice(&offset.to_le_bytes());
            data[at + 16..at + 24].copy_from_slice(&offset.to_le_bytes());
            data[at + 32..at + 40].copy_from_slice(&size.to_le_bytes());
        }
        for (at, tag, value) in [(176, 5u64, 224u64), (192, 14, 1)] {
            data[at..at + 8].copy_from_slice(&tag.to_le_bytes());
            data[at + 8..at + 16].copy_from_slice(&value.to_le_bytes());
        }
        data.push(0);
        data.extend(soname.as_bytes());
        data.push(0);
        data
    }

    #[test]
    fn prepares_a_messy_dump() {
        let root = std::env::temp_dir().join(format!("novaps5-modules-{}", crate::chrono_millis()));
        let write = |path: &str, data: &[u8]| {
            let path = root.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, data).unwrap();
        };
        write("sce_module/libc.prx", &elf("libc"));
        write("sce_module/libc.prx.bak", &elf("libc"));
        write("sce_module/old.guest.prx", b"MZ..");
        write("sce_module/broken.prx", &[0x4f, 0x15, 0x3d, 0x1d, 0]);
        write("Media/Modules/broken2.prx", &elf("broken2"));
        write("sce_module/broken2.prx", &[0x4f, 0x15, 0x3d, 0x1d, 0]);
        write("sce_modules/extra.prx", &elf("extra"));
        write("Media/Plugins/game.prx", &elf("game"));
        write("Media/Plugins/copy_of_libc.prx", &elf("libc"));
        write("fakelib/libkernel.prx", &elf("libkernel"));
        write("data/save.bak", b"text that is game data");

        let prepared = prepare(&root, &|_| Err("encrypted".into())).unwrap();
        let names: Vec<_> = prepared.modules.iter().map(|m| m.name.as_str()).collect();
        assert_eq!(names, ["libc.prx", "extra.prx", "broken2.prx", "game.prx"]);
        assert_eq!(prepared.skipped, ["broken.prx"]);
        assert_eq!(prepared.extra_dirs(), ["Media/Modules", "Media/Plugins"]);
        assert!(!root.join("sce_modules").exists());
        assert!(!root.join("sce_module/libc.prx.bak").exists());
        assert!(!root.join("sce_module/old.guest.prx").exists());
        assert!(root.join("fakelib/libkernel.prx").exists());
        assert!(root.join("data/save.bak").exists());
        assert_eq!(
            prepared.named_in("progress extra.prx\nFAIL: bad module game.prx"),
            ["game.prx"]
        );
        fs::remove_dir_all(root).unwrap();
    }
}
