//! Title metadata from a dump: `sce_sys/param.json` (PS5) or `param.sfo` (PS4-style dumps).

use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
};

#[derive(Default, Debug, PartialEq)]
pub struct Metadata {
    pub title: Option<String>,
    pub title_id: Option<String>,
}

fn text(value: &Value) -> Option<String> {
    let value = value.as_str()?.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

fn from_json(root: &Value) -> Metadata {
    let names = &root["localizedParameters"];
    let language = names["defaultLanguage"]
        .as_str()
        .or_else(|| root["defaultLanguage"].as_str())
        .unwrap_or("en-US");
    let title = text(&names[language]["titleName"])
        .or_else(|| text(&names["en-US"]["titleName"]))
        .or_else(|| {
            names
                .as_object()?
                .values()
                .find_map(|v| text(&v["titleName"]))
        })
        .or_else(|| text(&root["title"]));
    Metadata {
        title,
        title_id: text(&root["titleId"]),
    }
}

fn from_sfo(data: &[u8]) -> Option<Metadata> {
    let u32_at = |at: usize| -> Option<usize> {
        Some(u32::from_le_bytes(data.get(at..at + 4)?.try_into().ok()?) as usize)
    };
    if data.get(..4)? != b"\0PSF" {
        return None;
    }
    let (keys, values, count) = (u32_at(8)?, u32_at(12)?, u32_at(16)?);
    let mut meta = Metadata::default();
    for index in 0..count.min(1024) {
        let entry = 20 + index * 16;
        let key_at =
            keys + u16::from_le_bytes(data.get(entry..entry + 2)?.try_into().ok()?) as usize;
        let key = data.get(key_at..)?.split(|b| *b == 0).next()?;
        let at = values.checked_add(u32_at(entry + 12)?)?;
        let raw = data.get(at..at.checked_add(u32_at(entry + 4)?)?)?;
        let value = String::from_utf8_lossy(raw.split(|b| *b == 0).next()?)
            .trim()
            .to_owned();
        if value.is_empty() {
            continue;
        }
        match key {
            b"TITLE" => meta.title = Some(value),
            b"TITLE_ID" => meta.title_id = Some(value),
            _ => {}
        }
    }
    Some(meta)
}

/// Some dumps keep their metadata under `app0`.
pub fn system_dir(root: &Path) -> PathBuf {
    [root.join("sce_sys"), root.join("app0/sce_sys")]
        .into_iter()
        .find(|dir| dir.join("param.json").is_file() || dir.join("param.sfo").is_file())
        .unwrap_or_else(|| root.join("sce_sys"))
}

/// Wide art of an installed game, relative to its folder.
pub fn hero(install: &Path) -> Option<String> {
    ["pic0.png", "pic1.png"]
        .iter()
        .map(|art| format!("app0/sce_sys/{art}"))
        .find(|art| install.join(art).is_file())
}

/// Read the title metadata of a dump.
pub fn read(root: &Path) -> Metadata {
    let sys = system_dir(root);
    let json = fs::read(sys.join("param.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<Value>(&bytes).ok())
        .map(|root| from_json(&root))
        .unwrap_or_default();
    if json.title.is_some() && json.title_id.is_some() {
        return json;
    }
    let sfo = fs::read(sys.join("param.sfo"))
        .ok()
        .and_then(|bytes| from_sfo(&bytes))
        .unwrap_or_default();
    Metadata {
        title: json.title.or(sfo.title),
        title_id: json.title_id.or(sfo.title_id),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn title_comes_from_the_default_language() {
        let meta = from_json(&json!({"titleId": "PPSA00001", "localizedParameters": {
            "defaultLanguage": "ja-JP", "en-US": {"titleName": "English"}, "ja-JP": {"titleName": "Nihongo"}
        }}));
        assert_eq!(meta.title.as_deref(), Some("Nihongo"));
        assert_eq!(meta.title_id.as_deref(), Some("PPSA00001"));
    }

    #[test]
    fn reads_sfo_and_survives_truncation() {
        let mut sfo = b"\0PSF\x01\x01\0\0".to_vec();
        for value in [36u32, 42, 1] {
            sfo.extend(value.to_le_bytes());
        }
        sfo.extend([0, 0, 4, 2]); // key offset, format
        for value in [5u32, 8, 0] {
            sfo.extend(value.to_le_bytes());
        }
        sfo.extend(b"TITLE\0Game\0\0\0\0");
        assert_eq!(from_sfo(&sfo).unwrap().title.as_deref(), Some("Game"));
        for len in 0..sfo.len() {
            let _ = from_sfo(&sfo[..len]);
        }
    }
}
