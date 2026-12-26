//! Leitura do cache binário KeyValues da conta selecionada, sem alterar a Steam.
use super::steam_local::STEAM_ID64_BASE;
use crate::db::achievements::{SchemaAch, STEAM_ICON_BASE};
use serde_json::{Map, Value};
use std::{collections::HashMap, fs, path::Path};

fn take<'a>(data: &mut &'a [u8], n: usize) -> Option<&'a [u8]> {
    let (head, tail) = data.split_at_checked(n)?;
    *data = tail;
    Some(head)
}

fn string(data: &mut &[u8]) -> Option<String> {
    let len = data.iter().position(|&b| b == 0)?;
    Some(String::from_utf8_lossy(&take(data, len + 1)?[..len]).into_owned())
}

fn object(data: &mut &[u8], depth: usize) -> Option<Value> {
    if depth > 20 {
        return None;
    }
    let mut map = Map::new();
    loop {
        let tag = take(data, 1)?[0];
        if tag == 8 {
            return Some(Value::Object(map));
        }
        let key = string(data)?;
        let value = match tag {
            0 => object(data, depth + 1)?,
            1 => Value::String(string(data)?),
            2 => Value::from(u32::from_le_bytes(take(data, 4)?.try_into().ok()?)),
            3 | 4 | 6 => {
                take(data, 4)?;
                Value::Null
            }
            7 | 10 => {
                take(data, 8)?;
                Value::Null
            }
            _ => return None,
        };
        map.insert(key, value);
    }
}

fn read(path: &Path) -> Option<Value> {
    if fs::metadata(path).ok()?.len() > 16 * 1024 * 1024 {
        return None;
    }
    object(&mut fs::read(path).ok()?.as_slice(), 0)
}

pub(crate) fn schema_alias(dir: &Path, app: u32) -> Option<String> {
    let schema = read(&dir.join(format!("appcache/stats/UserGameStatsSchema_{app}.bin")))?;
    Some(schema[app.to_string()]["gamename"].as_str()?.to_owned())
}

// Appinfo v42: índice por AppID, tabela de chaves e blocos KeyValues.
// Só precisamos de common.name, type e clienticon. Ignorar versões desconhecidas.
fn word(data: &[u8], offset: usize) -> Option<u32> {
    Some(u32::from_le_bytes(
        data.get(offset..)?.get(..4)?.try_into().ok()?,
    ))
}

/// Lê o valor de um campo de `tag`, já sem a chave. Tipo desconhecido ou dado truncado: `None`.
fn skip(data: &mut &[u8], tag: u8, depth: usize) -> Option<()> {
    match tag {
        0 if depth < 20 => loop {
            let tag = take(data, 1)?[0];
            if tag == 8 {
                return Some(());
            }
            take(data, 4)?;
            skip(data, tag, depth + 1)?;
        },
        1 => string(data).map(drop),
        2 | 3 | 4 | 6 => take(data, 4).map(drop),
        7 | 10 => take(data, 8).map(drop),
        _ => None,
    }
}

/// Nome, tipo e hash do ícone. O que vier quebrado depois do nome e do tipo só custa o ícone.
fn common(mut block: &[u8], keys: &[&str], app: u32) -> Option<(String, String, Option<String>)> {
    let field = |data: &mut &[u8]| {
        let tag = take(data, 1)?[0];
        let key = word(take(data, 4)?, 0)? as usize;
        Some((tag, *keys.get(key)?))
    };
    take(&mut block, 20)?;
    if field(&mut block)? != (0, "appinfo")
        || field(&mut block)? != (2, "appid")
        || word(take(&mut block, 4)?, 0)? != app
        || field(&mut block)? != (0, "common")
    {
        return None;
    }
    let (mut name, mut kind, mut icon) = (String::new(), String::new(), None);
    // O fim de `common` (tag 8) não tem chave, então `field` também para ali ou no fim do bloco.
    while block.first() != Some(&8) {
        let Some((tag, key)) = field(&mut block) else { break };
        if tag != 1 {
            if skip(&mut block, tag, 0).is_none() {
                break;
            }
            continue;
        }
        let Some(value) = string(&mut block) else { break };
        match key {
            "name" if name.trim().is_empty() => name = value,
            "type" if kind.is_empty() => kind = value,
            "clienticon" if value.len() == 40 && value.bytes().all(|b| b.is_ascii_hexdigit()) => {
                icon = Some(value)
            }
            _ => {}
        }
    }
    (!name.trim().is_empty() && !kind.is_empty()).then_some((name, kind, icon))
}

pub(crate) struct CatalogApp {
    pub name: String,
    /// Hash do ícone (`common.clienticon`).
    pub icon: Option<String>,
}

fn catalog_file(data: &[u8], out: &mut HashMap<u32, CatalogApp>) -> Option<()> {
    if word(data, 0)? != 0x0756442a {
        return None;
    }
    let index = word(data, 20)? as usize;
    let start = 44 + index;
    let body = start + word(data, 28)? as usize;
    let keys: Vec<_> = data
        .get(start..body)?
        .split(|&c| c == 0)
        .map(|s| std::str::from_utf8(s).unwrap_or(""))
        .collect();
    // Algumas entradas têm bytes extras. Valide o AppID no próprio bloco
    // antes de aceitar o nome, mesmo quando o índice não tem passo fixo.
    let stride = if index == word(data, 16)? as usize * 80 {
        80
    } else {
        1
    };
    for entry in data.get(44..start)?.windows(12).step_by(stride) {
        let app = word(entry, 0)?;
        let offset = body + word(entry, 4)? as usize;
        let end = offset + word(entry, 8)? as usize;
        if end > data.len() || end - offset < 44 || word(data, offset + 30) != Some(app) {
            continue;
        }
        if let Some((name, kind, icon)) = data.get(offset..end).and_then(|b| common(b, &keys, app)) {
            if kind.eq_ignore_ascii_case("game") {
                out.insert(app, CatalogApp { name, icon });
            }
        }
    }
    Some(())
}

pub(crate) fn catalog(dir: &Path) -> HashMap<u32, CatalogApp> {
    let mut out = HashMap::new();
    let root = dir.join("appcache/appinfo");
    if root.is_dir() {
        for n in 0..256 {
            let path = root.join(format!("appinfo_{n:02x}.vdf"));
            if fs::metadata(&path).is_ok_and(|m| m.len() <= 32 * 1024 * 1024) {
                if let Ok(bytes) = fs::read(path) {
                    catalog_file(&bytes, &mut out);
                }
            }
        }
    }
    out
}

pub(crate) fn player_apps(dir: &Path, user: &str) -> Vec<u32> {
    let Some(account) = user
        .trim()
        .parse::<u64>()
        .ok()
        .and_then(|n| n.checked_sub(STEAM_ID64_BASE))
        .and_then(|n| u32::try_from(n).ok())
    else {
        return vec![];
    };
    let prefix = format!("UserGameStats_{account}_");
    fs::read_dir(dir.join("appcache/stats"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            e.file_name()
                .to_str()?
                .strip_prefix(&prefix)?
                .strip_suffix(".bin")?
                .parse()
                .ok()
        })
        .collect()
}

fn localized(value: &Value) -> Option<&str> {
    value["brazilian"]
        .as_str()
        .filter(|s| !s.is_empty())
        .or_else(|| value["english"].as_str())
        .or_else(|| value.as_str())
}

pub(crate) fn load(dir: &Path, user: &str, app: u32) -> Option<Vec<(SchemaAch, Option<i64>)>> {
    let account = u32::try_from(
        user.trim()
            .parse::<u64>()
            .ok()?
            .checked_sub(STEAM_ID64_BASE)?,
    )
    .ok()?;
    let dir = dir.join("appcache/stats");
    let player = read(&dir.join(format!("UserGameStats_{account}_{app}.bin")))?;
    let schema = read(&dir.join(format!("UserGameStatsSchema_{app}.bin")))?;
    decode(&schema[app.to_string()]["stats"], &player["cache"], app)
}

fn decode(stats: &Value, cache: &Value, app: u32) -> Option<Vec<(SchemaAch, Option<i64>)>> {
    let mut rows = Vec::new();
    if cache["PendingChanges"].as_u64().unwrap_or_default() != 0 {
        return None;
    }
    for (group, stat) in stats.as_object()? {
        if stat["type"] != "ACHIEVEMENTS" {
            continue;
        }
        let mask = cache[group]["data"].as_u64().unwrap_or_default();
        for (bit, entry) in stat["bits"].as_object()? {
            let index = bit.parse::<u32>().ok()?;
            if index >= 32 {
                return None;
            }
            let key = entry["name"].as_str().filter(|s| !s.is_empty())?;
            let display = &entry["display"];
            let icon = |field: &str| {
                display[field].as_str()
                .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.'))
                .map(|file| format!("{STEAM_ICON_BASE}{app}/{file}"))
            };
            let at = cache[group]["AchievementTimes"][bit]
                .as_i64()
                .filter(|&at| at > 0 && mask & (1 << index) != 0);
            rows.push((
                SchemaAch {
                    api_name: key.into(),
                    name: localized(&display["name"]).unwrap_or(key).into(),
                    description: localized(&display["desc"]).unwrap_or_default().into(),
                    icon: icon("icon"),
                    icon_gray: icon("icon_gray"),
                },
                at,
            ));
        }
    }
    Some(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn titles_use_common_name_and_match_the_indexed_app() {
        let mut block = vec![0; 20];
        block.extend_from_slice(b"\0\0\0\0\0\x02\x01\0\0\0\x2a\0\0\0\0\x02\0\0\0\x01\x03\0\0\0Title\0\x01\x04\0\0\0Game\0");
        let keys = ["appinfo", "appid", "common", "name", "type"];
        assert_eq!(common(&block, &keys, 42), parsed("Title", "Game", None));
        assert!(common(&block, &keys, 43).is_none());
        assert!(common(&block[..32], &keys, 42).is_none());
    }
    const KEYS: [&str; 8] = ["appinfo", "appid", "common", "name", "type", "clienticon", "associations", "0"];
    const HASH: &str = "b830a7fe1880ee85614322be91d9903078708945";

    fn parsed(name: &str, kind: &str, icon: Option<&str>) -> Option<(String, String, Option<String>)> {
        Some((name.into(), kind.into(), icon.map(Into::into)))
    }
    fn field(tag: u8, key: u32, value: &[u8]) -> Vec<u8> {
        [&[tag][..], &key.to_le_bytes(), value].concat()
    }
    fn text(key: u32, value: &str) -> Vec<u8> {
        field(1, key, &[value.as_bytes(), &[0]].concat())
    }
    /// Bloco de um app 42 com os campos dados dentro de `common`.
    fn block(fields: &[Vec<u8>]) -> Vec<u8> {
        let mut block = vec![0; 20];
        block.extend(field(0, 0, &[]));
        block.extend(field(2, 1, &42u32.to_le_bytes()));
        block.extend(field(0, 2, &[]));
        block.extend(fields.concat());
        block.extend([8, 8, 8]);
        block
    }
    /// `associations { 0 { name, type } } ` com `name` e `type` que não são os do jogo.
    fn nested() -> Vec<u8> {
        [field(0, 6, &[]), field(0, 7, &[]), text(3, "Studio"), text(4, "developer"), vec![8, 8]].concat()
    }

    #[test]
    fn icon_is_read_after_nested_objects() {
        let mut many: Vec<_> = (0..20).map(|_| field(2, 7, &[0; 4])).collect();
        many.extend([text(3, "Title"), nested(), text(4, "Game"), nested(), field(7, 7, &[0; 8]), text(5, HASH)]);
        assert_eq!(common(&block(&many), &KEYS, 42), parsed("Title", "Game", Some(HASH)));
    }

    #[test]
    fn icon_before_the_name_is_kept() {
        let b = block(&[text(5, HASH), text(3, "Title"), text(4, "Game")]);
        assert_eq!(common(&b, &KEYS, 42), parsed("Title", "Game", Some(HASH)));
    }

    #[test]
    fn invalid_hash_is_ignored() {
        let not_hex = "z".repeat(40);
        let long = format!("{HASH}a");
        for bad in ["", "abc", &not_hex, &long, "../../b830a7fe1880ee85614322be91d99030787"] {
            let b = block(&[text(3, "Title"), text(4, "Game"), text(5, bad)]);
            assert_eq!(common(&b, &KEYS, 42), parsed("Title", "Game", None), "{bad}");
        }
    }

    #[test]
    fn broken_data_after_name_and_type_only_loses_the_icon() {
        let start = [text(3, "Title"), text(4, "Game")];
        let full = block(&[start[0].clone(), start[1].clone(), nested(), text(5, HASH)]);
        let kept = block(&start).len() - 3;
        for end in kept..full.len() {
            let got = common(&full[..end], &KEYS, 42).unwrap_or_else(|| panic!("corte em {end}"));
            assert_eq!((got.0.as_str(), got.1.as_str()), ("Title", "Game"));
        }
        // Tipo desconhecido, chave fora da tabela e aninhamento fundo demais.
        for bad in [field(5, 7, &[0; 4]), field(1, 99, b"x\0"), field(0, 6, &[]).repeat(5000)] {
            let b = block(&[start[0].clone(), start[1].clone(), bad, text(5, HASH)]);
            assert_eq!(common(&b, &KEYS, 42), parsed("Title", "Game", None));
        }
    }

    #[test]
    fn reads_multiple_groups_and_requires_bit_and_time() {
        let stats = json!({"1":{"type":"ACHIEVEMENTS","bits":{"31":{"name":"A"}}},
            "2":{"type":"ACHIEVEMENTS","bits":{"0":{"name":"B"},"1":{"name":"C"}}}});
        let cache = json!({"1":{"data":2147483648u32,"AchievementTimes":{"31":111}},
            "2":{"data":1,"AchievementTimes":{"0":222,"1":333}}});
        let rows = decode(&stats, &cache, 1).unwrap();
        assert_eq!(
            rows.iter().map(|r| r.1).collect::<Vec<_>>(),
            [Some(111), Some(222), None]
        );
        assert!(object(&mut &[0, 65, 0, 2, 66, 0, 1][..], 0).is_none());
    }
}
