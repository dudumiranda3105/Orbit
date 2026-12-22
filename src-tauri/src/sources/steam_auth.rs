//! Autenticação via QR Code da Steam (`IAuthenticationService`), sem pedir
//! senha nem copiar tokens manualmente no navegador.

use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const DEFAULT_BASE: &str = "https://api.steampowered.com";
const TIMEOUT: Duration = Duration::from_secs(20);

/// `EAuthTokenPlatformType::k_EAuthTokenPlatformType_SteamClient`
const PLATFORM_STEAM_CLIENT: u64 = 1;
/// `ETokenRenewalType::k_ETokenRenewalType_Allow`
const RENEWAL_ALLOW: u64 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct QrSession {
    pub client_id: String,
    pub request_id: String,
    pub challenge_url: String,
    pub interval_secs: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum QrPollResult {
    Pending {
        new_client_id: Option<String>,
        new_challenge_url: Option<String>,
        had_remote_interaction: bool,
    },
    Approved {
        account_name: String,
        refresh_token: String,
        access_token: String,
    },
}

pub struct SteamAuthClient {
    client: reqwest::Client,
    base_url: String,
}

impl Default for SteamAuthClient {
    fn default() -> Self {
        Self::new(DEFAULT_BASE)
    }
}

impl SteamAuthClient {
    pub fn new(base_url: &str) -> Self {
        let client = reqwest::Client::builder()
            .timeout(TIMEOUT)
            .build()
            .expect("cliente HTTP da Steam Auth");
        Self {
            client,
            base_url: base_url.trim_end_matches('/').to_string(),
        }
    }

    pub async fn begin_qr(&self) -> AppResult<QrSession> {
        // CAuthentication_BeginAuthSessionViaQR_Request
        let mut details = Vec::new();
        pb_string(&mut details, 1, "Orbit");
        pb_varint(&mut details, 2, PLATFORM_STEAM_CLIENT);

        let mut req = Vec::new();
        pb_string(&mut req, 1, "Orbit");
        pb_varint(&mut req, 2, PLATFORM_STEAM_CLIENT);
        pb_bytes(&mut req, 3, &details);
        pb_string(&mut req, 4, "Client");

        let resp_bytes = self
            .post_proto("/IAuthenticationService/BeginAuthSessionViaQR/v1", &req)
            .await?;

        let mut client_id: Option<u64> = None;
        let mut request_id: Vec<u8> = Vec::new();
        let mut challenge_url = String::new();
        let mut interval_secs: u64 = 5;

        for (field, val) in pb_parse(&resp_bytes)? {
            match (field, val) {
                (1, PbVal::Varint(v)) => client_id = Some(v),
                (2, PbVal::Bytes(b)) => challenge_url = String::from_utf8_lossy(b).into_owned(),
                (3, PbVal::Bytes(b)) => request_id = b.to_vec(),
                (4, PbVal::Fixed32(bits)) => {
                    let f = f32::from_bits(bits);
                    if f.is_finite() && f >= 1.0 {
                        interval_secs = f.ceil() as u64;
                    }
                }
                _ => {}
            }
        }

        let Some(client_id) = client_id else {
            return Err(AppError::Api("a Steam não retornou client_id para o QR Code".into()));
        };
        if challenge_url.is_empty() || request_id.is_empty() {
            return Err(AppError::Api("resposta inválida da Steam ao iniciar QR Code".into()));
        }

        Ok(QrSession {
            client_id: client_id.to_string(),
            request_id: b64_encode(&request_id),
            challenge_url,
            interval_secs: interval_secs.clamp(2, 10),
        })
    }

    pub async fn poll_qr(&self, client_id: &str, request_id_b64: &str) -> AppResult<QrPollResult> {
        let client_id: u64 = client_id
            .trim()
            .parse()
            .map_err(|_| AppError::Api("client_id de QR Code inválido".into()))?;
        let request_id = b64_decode(request_id_b64.trim())
            .ok_or_else(|| AppError::Api("request_id de QR Code inválido".into()))?;

        // CAuthentication_PollAuthSessionStatus_Request
        let mut req = Vec::new();
        pb_varint(&mut req, 1, client_id);
        pb_bytes(&mut req, 2, &request_id);

        let resp_bytes = self
            .post_proto("/IAuthenticationService/PollAuthSessionStatus/v1", &req)
            .await?;

        let mut new_client_id: Option<String> = None;
        let mut new_challenge_url: Option<String> = None;
        let mut refresh_token = String::new();
        let mut access_token = String::new();
        let mut had_remote_interaction = false;
        let mut account_name = String::new();

        for (field, val) in pb_parse(&resp_bytes)? {
            match (field, val) {
                (1, PbVal::Varint(v)) if v != 0 => new_client_id = Some(v.to_string()),
                (2, PbVal::Bytes(b)) if !b.is_empty() => {
                    new_challenge_url = Some(String::from_utf8_lossy(b).into_owned());
                }
                (3, PbVal::Bytes(b)) => refresh_token = String::from_utf8_lossy(b).into_owned(),
                (4, PbVal::Bytes(b)) => access_token = String::from_utf8_lossy(b).into_owned(),
                (5, PbVal::Varint(v)) => had_remote_interaction = v != 0,
                (6, PbVal::Bytes(b)) => account_name = String::from_utf8_lossy(b).into_owned(),
                _ => {}
            }
        }

        if !access_token.is_empty() && !refresh_token.is_empty() {
            return Ok(QrPollResult::Approved {
                account_name,
                refresh_token,
                access_token,
            });
        }

        Ok(QrPollResult::Pending {
            new_client_id,
            new_challenge_url,
            had_remote_interaction,
        })
    }

    pub async fn refresh_access_token(
        &self,
        refresh_token: &str,
        steam_id: &str,
    ) -> AppResult<(String, Option<String>)> {
        let steam_id: u64 = steam_id
            .trim()
            .parse()
            .map_err(|_| AppError::Api("SteamID inválido para renovar token".into()))?;

        // CAuthentication_AccessToken_GenerateForApp_Request
        let mut req = Vec::new();
        pb_string(&mut req, 1, refresh_token.trim());
        pb_fixed64(&mut req, 2, steam_id);
        pb_varint(&mut req, 3, RENEWAL_ALLOW);

        let resp_bytes = self
            .post_proto("/IAuthenticationService/GenerateAccessTokenForApp/v1", &req)
            .await?;

        let mut access_token = String::new();
        let mut new_refresh_token = None;
        for (field, val) in pb_parse(&resp_bytes)? {
            match (field, val) {
                (1, PbVal::Bytes(b)) => access_token = String::from_utf8_lossy(b).into_owned(),
                (2, PbVal::Bytes(b)) if !b.is_empty() => {
                    new_refresh_token = Some(String::from_utf8_lossy(b).into_owned());
                }
                _ => {}
            }
        }

        if access_token.is_empty() {
            return Err(AppError::Api(
                "não foi possível renovar a sessão da Steam Família".into(),
            ));
        }

        Ok((access_token, new_refresh_token))
    }

    async fn post_proto(&self, path: &str, payload: &[u8]) -> AppResult<Vec<u8>> {
        let url = format!("{}{}", self.base_url, path);
        let encoded = b64_encode(payload);
        let response = self
            .client
            .post(url)
            .header("Content-Type", "application/x-www-form-urlencoded")
            .body(format!("input_protobuf_encoded={}", url_encode(&encoded)))
            .send()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;

        let status = response.status();
        let eresult = response
            .headers()
            .get("x-eresult")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<i64>().ok());
        let bytes = response
            .bytes()
            .await
            .map_err(|e| AppError::Http(e.without_url()))?;

        if !status.is_success() {
            return Err(AppError::Api(format!(
                "Steam Auth respondeu com erro HTTP {}",
                status.as_u16()
            )));
        }
        if let Some(code) = eresult.filter(|c| *c != 1) {
            return Err(AppError::Api(format!(
                "Steam Auth recusou a operação (EResult {code})"
            )));
        }

        Ok(bytes.to_vec())
    }
}

// --- Codec Protobuf mínimo (apenas wire types 0, 2, 5, 1) ---

enum PbVal<'a> {
    Varint(u64),
    Bytes(&'a [u8]),
    Fixed32(u32),
    #[allow(dead_code)]
    Fixed64(u64),
}

fn pb_varint_raw(out: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 {
        out.push(((v as u8) & 0x7f) | 0x80);
        v >>= 7;
    }
    out.push(v as u8);
}

fn pb_varint(out: &mut Vec<u8>, field: u32, v: u64) {
    pb_varint_raw(out, u64::from(field << 3));
    pb_varint_raw(out, v);
}

fn pb_fixed64(out: &mut Vec<u8>, field: u32, v: u64) {
    pb_varint_raw(out, u64::from((field << 3) | 1));
    out.extend_from_slice(&v.to_le_bytes());
}

fn pb_bytes(out: &mut Vec<u8>, field: u32, data: &[u8]) {
    pb_varint_raw(out, u64::from((field << 3) | 2));
    pb_varint_raw(out, data.len() as u64);
    out.extend_from_slice(data);
}

fn pb_string(out: &mut Vec<u8>, field: u32, s: &str) {
    pb_bytes(out, field, s.as_bytes());
}

fn pb_read_varint(data: &[u8], pos: &mut usize) -> AppResult<u64> {
    let mut val = 0u64;
    let mut shift = 0u32;
    loop {
        if *pos >= data.len() || shift >= 70 {
            return Err(AppError::Api("resposta protobuf inválida da Steam".into()));
        }
        let b = data[*pos];
        *pos += 1;
        val |= u64::from(b & 0x7f) << shift;
        if b < 0x80 {
            return Ok(val);
        }
        shift += 7;
    }
}

fn pb_parse(data: &[u8]) -> AppResult<Vec<(u32, PbVal<'_>)>> {
    let mut pos = 0usize;
    let mut out = Vec::new();
    while pos < data.len() {
        let tag = pb_read_varint(data, &mut pos)?;
        let field = (tag >> 3) as u32;
        let wire = tag & 0x7;
        match wire {
            0 => out.push((field, PbVal::Varint(pb_read_varint(data, &mut pos)?))),
            1 => {
                if pos + 8 > data.len() {
                    return Err(AppError::Api("resposta protobuf truncada (fixed64)".into()));
                }
                let arr: [u8; 8] = data[pos..pos + 8].try_into().unwrap();
                pos += 8;
                out.push((field, PbVal::Fixed64(u64::from_le_bytes(arr))));
            }
            2 => {
                let len = pb_read_varint(data, &mut pos)? as usize;
                if pos + len > data.len() {
                    return Err(AppError::Api("resposta protobuf truncada (bytes)".into()));
                }
                out.push((field, PbVal::Bytes(&data[pos..pos + len])));
                pos += len;
            }
            5 => {
                if pos + 4 > data.len() {
                    return Err(AppError::Api("resposta protobuf truncada (fixed32)".into()));
                }
                let arr: [u8; 4] = data[pos..pos + 4].try_into().unwrap();
                pos += 4;
                out.push((field, PbVal::Fixed32(u32::from_le_bytes(arr))));
            }
            _ => {
                return Err(AppError::Api(format!(
                    "tipo protobuf não suportado: {wire}"
                )));
            }
        }
    }
    Ok(out)
}

// --- Base64 & URL encoding mínimos ---

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

fn b64_encode(input: &[u8]) -> String {
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = if chunk.len() > 1 { chunk[1] } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] } else { 0 };
        out.push(B64[(b0 >> 2) as usize] as char);
        out.push(B64[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 {
            B64[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            B64[(b2 & 0x3f) as usize] as char
        } else {
            '='
        });
    }
    out
}

fn b64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn b64_decode(input: &str) -> Option<Vec<u8>> {
    let bytes: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if bytes.is_empty() || bytes.len() % 4 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(bytes.len() / 4 * 3);
    for chunk in bytes.chunks(4) {
        let c0 = b64_val(chunk[0])?;
        let c1 = b64_val(chunk[1])?;
        out.push((c0 << 2) | (c1 >> 4));
        if chunk[2] != b'=' {
            let c2 = b64_val(chunk[2])?;
            out.push((c1 << 4) | (c2 >> 2));
            if chunk[3] != b'=' {
                let c3 = b64_val(chunk[3])?;
                out.push((c2 << 6) | c3);
            }
        }
    }
    Some(out)
}

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'+' => out.push_str("%2B"),
            b'/' => out.push_str("%2F"),
            b'=' => out.push_str("%3D"),
            _ => out.push(b as char),
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protobuf_roundtrip_handles_strings_varints_and_bytes() {
        let mut buf = Vec::new();
        pb_varint(&mut buf, 1, 9876543210);
        pb_string(&mut buf, 2, "https://s.team/q/1/2");
        pb_bytes(&mut buf, 3, &[1, 2, 3, 255]);
        pb_fixed64(&mut buf, 4, 76561198000000001);

        let fields = pb_parse(&buf).unwrap();
        assert_eq!(fields.len(), 4);
        assert!(matches!(fields[0], (1, PbVal::Varint(9876543210))));
        assert!(matches!(fields[1], (2, PbVal::Bytes(b"https://s.team/q/1/2"))));
        assert!(matches!(fields[2], (3, PbVal::Bytes(&[1, 2, 3, 255]))));
        assert!(matches!(fields[3], (4, PbVal::Fixed64(76561198000000001))));
    }

    #[test]
    fn base64_roundtrip_handles_padding() {
        for raw in [&b""[..], &b"a"[..], &b"ab"[..], &b"abc"[..], &[0, 255, 16, 128]] {
            if raw.is_empty() {
                continue;
            }
            let enc = b64_encode(raw);
            assert_eq!(b64_decode(&enc).as_deref(), Some(raw));
        }
    }
}
