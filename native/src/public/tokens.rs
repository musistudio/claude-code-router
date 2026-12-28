//! Local estimate matching MIWU's Messages count_tokens endpoint.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};

pub fn estimate(body: &Value) -> usize {
    ["messages", "system", "tools"]
        .iter()
        .map(|k| count(&body[k]))
        .sum()
}

fn count(v: &Value) -> usize {
    match v {
        Value::Null => 0,
        Value::String(s) => text(s),
        Value::Bool(_) | Value::Number(_) => 1,
        Value::Array(a) => a.iter().map(count).sum(),
        Value::Object(map) => {
            let inline = v.get("inlineData").or(v.get("inline_data"));
            let data = match v["type"].as_str() {
                Some("image") if v["source"]["url"].is_string() => return 1000,
                Some("image") => v["source"]["data"].as_str(),
                Some("image_url" | "input_image") => {
                    let url = v["image_url"].as_str().or(v["image_url"]["url"].as_str());
                    if url.is_some_and(|s| !s.starts_with("data:image/")) {
                        return 1000;
                    }
                    url.and_then(|s| s.split_once(',')).map(|(_, s)| s)
                }
                _ => inline.and_then(|x| x["data"].as_str()),
            };
            if let Some(data) = data {
                let mut buf: Vec<_> = data
                    .bytes()
                    .take(5464)
                    .filter(|c| !c.is_ascii_whitespace())
                    .collect();
                buf.truncate(buf.len() / 4 * 4);
                if let Some((w, h)) = STANDARD
                    .decode(buf)
                    .ok()
                    .and_then(|b| dimensions(&b))
                    .filter(|(w, h)| *w > 0 && *h > 0)
                {
                    let scale = (1568.0 / w.max(h) as f64).min(1.0);
                    let dim = |n: u32| (n as f64 * scale).round().max(1.0) as usize;
                    return (dim(w) * dim(h)).div_ceil(750).clamp(85, 1600);
                }
                return 1000;
            }
            map.iter().map(|(k, v)| text(k) + count(v)).sum()
        }
    }
}
fn text(s: &str) -> usize {
    let mut n = 0;
    let mut word = false;
    for c in s.chars() {
        let ascii = c.is_ascii_alphanumeric() || c == '_';
        if ascii {
            if !word {
                n += 1;
            }
        } else if !c.is_whitespace() {
            n += c.len_utf16() + usize::from(('\u{3400}'..='\u{9fff}').contains(&c));
        }
        word = ascii;
    }
    (n * 115).div_ceil(100).max(1)
}

fn dimensions(b: &[u8]) -> Option<(u32, u32)> {
    let le = |i: usize| u16::from_le_bytes([b[i], b[i + 1]]) as u32;
    let be = |i: usize| u16::from_be_bytes([b[i], b[i + 1]]) as u32;
    if b.len() >= 24 && b.starts_with(b"\x89PNG") {
        return Some((be(16) << 16 | be(18), be(20) << 16 | be(22)));
    }
    if b.len() >= 10 && b.starts_with(b"GIF") {
        return Some((le(6), le(8)));
    }
    if b.len() >= 30 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP" {
        return match &b[12..16] {
            b"VP8X" => Some((
                1 + (le(24) | (b[26] as u32) << 16),
                1 + (le(27) | (b[29] as u32) << 16),
            )),
            b"VP8L" if b[20] == 47 => Some((
                1 + (le(21) & 0x3fff),
                1 + ((le(21) >> 14 | le(23) << 2) & 0x3fff),
            )),
            b"VP8 " if b[23..26] == [157, 1, 42] => Some((le(26) & 0x3fff, le(28) & 0x3fff)),
            _ => None,
        };
    }
    if b.starts_with(&[255, 216]) {
        let mut p = 2;
        while p + 8 < b.len() {
            if b[p] != 255 || b[p + 1] == 255 {
                p += 1;
                continue;
            }
            match b[p + 1] {
                0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf => {
                    return Some((be(p + 7), be(p + 5)));
                }
                0xd8 | 0xd9 => p += 2,
                _ => p += 2 + be(p + 2) as usize,
            }
        }
    }
    None
}
