//! A game's own trophy list and what the player has earned.
//!
//! The list is `app0/sce_sys/trophy2/trophyNN.ucp`, an archive of JSON and icons. AnyPS5 writes
//! `_trophy/<user>_<NN>.txt` with one `<trophy id> <unlock tick>` per line, and progress in
//! `_trophy/<user>_<NN>.stats.txt` as `<stat id> <value>`.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, path::Path};

const MAX_FILES: usize = 4096;
/// Microseconds from year 1, where PS5 ticks start, to 1970.
const UNIX_EPOCH_TICK: u64 = 62_135_596_800_000_000;
/// Names of the PS5's numbered system languages.
const LANGUAGES: [&str; 31] = [
    "ja-JP", "en-US", "fr-FR", "es-ES", "de-DE", "it-IT", "nl-NL", "pt-PT", "ru-RU", "ko-KR",
    "zh-Hant", "zh-Hans", "fi-FI", "sv-SE", "da-DK", "no-NO", "pl-PL", "pt-BR", "en-GB", "tr-TR",
    "es-419", "ar-AE", "fr-CA", "cs-CZ", "hu-HU", "el-GR", "ro-RO", "th-TH", "vi-VN", "id-ID",
    "uk-UA",
];

/// The files inside a trophy archive. `None` when it is damaged.
fn unpack(data: &[u8]) -> Option<HashMap<String, &[u8]>> {
    let number = |at: usize, size: usize| -> Option<usize> {
        let bytes = data.get(at..at.checked_add(size)?)?;
        usize::try_from(bytes.iter().fold(0u64, |n, b| n << 8 | u64::from(*b))).ok()
    };
    if number(0, 4)? != 0xB228_C60A || number(4, 4)? != 1 {
        return None;
    }
    let (count, table) = (number(0x10, 4)?, number(0x14, 4)?);
    if count > MAX_FILES {
        return None;
    }
    let mut files = HashMap::new();
    for index in 0..count {
        let entry = table.checked_add(0x20 + index * 0x40)?;
        let name = data.get(entry..entry + 0x20)?.split(|b| *b == 0).next()?;
        let (at, size) = (number(entry + 0x20, 8)?, number(entry + 0x28, 8)?);
        let content = data.get(at..at.checked_add(size)?)?;
        files.insert(String::from_utf8_lossy(name).into_owned(), content);
    }
    Some(files)
}

/// Ids are written as text ("0007") or as numbers.
fn id_of(value: &Value) -> Option<u64> {
    value.as_u64().or_else(|| value.as_str()?.parse().ok())
}

/// `<id> <value>` lines of every user's record for one trophy set. The first user to have an id wins.
fn record(dir: &Path, suffix: &str) -> HashMap<u64, u64> {
    let mut values = HashMap::new();
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let user = name.strip_suffix(suffix).unwrap_or("");
        if user.is_empty() || !user.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        for line in fs::read_to_string(entry.path()).unwrap_or_default().lines() {
            if let Some((Ok(id), Ok(value))) =
                line.split_once(' ').map(|(id, value)| (id.parse(), value.trim().parse()))
            {
                values.entry(id).or_insert(value);
            }
        }
    }
    values
}

fn parse(
    data: &[u8],
    language: Option<&str>,
    unlocked: &HashMap<u64, u64>,
    stats: &HashMap<u64, u64>,
) -> Option<Vec<Value>> {
    let files = unpack(data)?;
    let read = |name: &str| -> Option<Value> { serde_json::from_slice(files.get(name)?).ok() };
    let conf = read("tropconf.json")?;
    let texts = [language, Some("en-US"), conf["defaultLanguage"].as_str()]
        .into_iter()
        .flatten()
        .find_map(|language| read(&format!("tropmeta_{language}.json")))?;
    let texts: HashMap<u64, &Value> = texts["metadata"]["trophyMetadata"]
        .as_array()?
        .iter()
        .filter_map(|text| Some((id_of(&text["id"])?, text)))
        .collect();
    let list = conf["trophies"].as_array()?.iter().filter_map(|trophy| {
        let id = id_of(&trophy["id"])?;
        let grade = match trophy["grade"].as_str()? {
            "P" => "platinum",
            "G" => "gold",
            "S" => "silver",
            _ => "bronze",
        };
        let earned = unlocked
            .get(&id)
            .map(|tick| tick.saturating_sub(UNIX_EPOCH_TICK) / 1000);
        let condition = &trophy["unlockCondition"];
        let target = id_of(&condition["targetValue"])
            .filter(|target| *target > 1 && condition["comparator"] == "ge");
        let progress = target.and_then(|target| {
            let value = stats.get(&id_of(&condition["udsStatId"])?).copied().unwrap_or(0);
            Some(json!({"value": value.min(target), "target": target}))
        });
        let icon = files
            .get(&format!("trop{id:04}.png"))
            .map(|png| format!("data:image/png;base64,{}", STANDARD.encode(png)));
        let text = texts.get(&id);
        let word = |key: &str| text.and_then(|text| text[key].as_str()).unwrap_or("");
        Some(json!({
            "id": id, "name": word("name"), "detail": word("detail"), "grade": grade,
            "hidden": trophy["hidden"] == true, "unlockedAt": earned, "progress": progress,
            "icon": icon,
        }))
    });
    Some(list.collect())
}

/// Every trophy of an installed game, in the game's own order. Empty when it has none.
pub fn read(game: &Value) -> Result<Vec<Value>, String> {
    let dir = crate::library::folder(game)?;
    let language = game["graphics"]["language"]
        .as_u64()
        .and_then(|number| LANGUAGES.get(number as usize).copied());
    let mut sets: Vec<_> = fs::read_dir(dir.join("app0/sce_sys/trophy2"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            // Hidden from the runtime by the placeholder mode, but still the game's list.
            let name = name.strip_suffix(".disabled").unwrap_or(&name);
            let set: u32 = name.strip_prefix("trophy")?.strip_suffix(".ucp")?.parse().ok()?;
            Some((set, entry.path()))
        })
        .collect();
    sets.sort();
    let mut all = Vec::new();
    for (set, path) in sets {
        let data = fs::read(&path).map_err(|e| format!("Could not read the trophies: {e}"))?;
        let earned = dir.join("_trophy");
        let list = parse(
            &data,
            language,
            &record(&earned, &format!("_{set}.txt")),
            &record(&earned, &format!("_{set}.stats.txt")),
        )
        .ok_or("This game's trophy file is damaged or of an unknown kind.")?;
        all.extend(list.into_iter().map(|mut trophy| {
            trophy["set"] = json!(set);
            trophy
        }));
    }
    Ok(all)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn archive(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut head = vec![0u8; 0x40 + 0x20 + files.len() * 0x40];
        let mut body = Vec::new();
        head[..4].copy_from_slice(&0xB228_C60Au32.to_be_bytes());
        head[4..8].copy_from_slice(&1u32.to_be_bytes());
        head[0x10..0x14].copy_from_slice(&(files.len() as u32).to_be_bytes());
        head[0x14..0x18].copy_from_slice(&0x40u32.to_be_bytes());
        for (index, (name, content)) in files.iter().enumerate() {
            let entry = 0x60 + index * 0x40;
            let at = (head.len() + body.len()) as u64;
            head[entry..entry + name.len()].copy_from_slice(name.as_bytes());
            head[entry + 0x20..entry + 0x28].copy_from_slice(&at.to_be_bytes());
            head[entry + 0x28..entry + 0x30]
                .copy_from_slice(&(content.len() as u64).to_be_bytes());
            body.extend_from_slice(content);
        }
        [head, body].concat()
    }

    #[test]
    fn reads_trophies_and_what_was_earned() {
        let conf = br#"{"defaultLanguage":"de-DE","trophies":[
            {"id":"0000","grade":"P","hidden":false},
            {"id":"0001","grade":"B","hidden":true,"unlockCondition":
                {"udsStatId":"19","comparator":"ge","targetValue":"10"}}]}"#;
        let text = br#"{"metadata":{"trophyMetadata":[
            {"id":"0000","name":"All","detail":"Everything"},{"id":"0001","name":"Ten","detail":"Ten times"}]}}"#;
        let data = archive(&[
            ("tropconf.json", conf),
            ("tropmeta_de-DE.json", text),
            ("trop0001.png", b"png"),
        ]);
        let unlocked = HashMap::from([(0, UNIX_EPOCH_TICK + 5_000_000)]);
        let list = parse(&data, Some("fr-FR"), &unlocked, &HashMap::from([(19, 4)])).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!((&list[0]["grade"], &list[0]["unlockedAt"]), (&json!("platinum"), &json!(5000)));
        assert_eq!(list[1]["progress"], json!({"value": 4, "target": 10}));
        assert_eq!((&list[1]["name"], &list[1]["hidden"]), (&json!("Ten"), &json!(true)));
        assert!(list[1]["icon"].is_string() && list[0]["icon"].is_null());
        for len in 0..data.len() {
            let _ = parse(&data[..len], None, &unlocked, &unlocked);
        }
    }
}
