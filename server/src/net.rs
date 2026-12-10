//! Talking to other servers for notifications: browsers' push services and the push relay (push.rs), and in
//! relay mode Google's and Apple's (relay.rs). Calendar feeds have their own, stricter fetching (calendar.rs).

use bytes::Bytes;
use http_body_util::{BodyExt, Full, Limited};
use hyper::{header, Method, Request, Uri};
use hyper_util::rt::{TokioExecutor, TokioIo};
use std::{
    sync::{Arc, OnceLock},
    time::Duration,
};

const TIMEOUT: Duration = Duration::from_secs(20);
/// Answers are short (a status, an error); anything longer is cut.
const MAX_REPLY: usize = 256 * 1024;

pub struct Reply {
    pub status: u16,
    pub body: Bytes,
}

impl Reply {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }
}

/// Where a request may go: only to the internet (an address someone gave us), or anywhere (set by the admin).
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Reach {
    Public,
    Any,
}

fn tls(h2: bool) -> Arc<rustls::ClientConfig> {
    static H1: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    static H2: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    let make = |alpn: &[u8]| {
        let mut roots = rustls::RootCertStore::empty();
        roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
        let mut c = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .expect("TLS versions")
            .with_root_certificates(roots)
            .with_no_client_auth();
        c.alpn_protocols = vec![alpn.to_vec()];
        Arc::new(c)
    };
    if h2 {
        H2.get_or_init(|| make(b"h2")).clone()
    } else {
        H1.get_or_init(|| make(b"http/1.1")).clone()
    }
}

struct Target {
    https: bool,
    host: String,
    port: u16,
    path: String,
}

fn target(url: &str) -> Result<Target, String> {
    let uri: Uri = url.parse().map_err(|_| "That isn't a web address".to_string())?;
    let https = match uri.scheme_str() {
        Some("https") => true,
        Some("http") => false,
        _ => return Err("Addresses start with https:// or http://".into()),
    };
    let host = uri.host().ok_or("That address has no host")?.to_string();
    let port = uri.port_u16().unwrap_or(if https { 443 } else { 80 });
    let path = uri.path_and_query().map(|p| p.as_str().to_string()).unwrap_or_else(|| "/".into());
    Ok(Target { https, host, port, path })
}

trait Io: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static {}
impl<T: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin + Send + 'static> Io for T {}

async fn connect(t: &Target, reach: Reach, h2: bool) -> Result<Box<dyn Io>, String> {
    let to = crate::calendar::address_for(&t.host, t.port, reach == Reach::Any).await?;
    let tcp = tokio::net::TcpStream::connect(to).await.map_err(|e| format!("Couldn't reach {}: {e}", t.host))?;
    if !t.https {
        return Ok(Box::new(tcp));
    }
    let name = rustls::pki_types::ServerName::try_from(t.host.trim_start_matches('[').trim_end_matches(']').to_string()).map_err(|e| e.to_string())?;
    let stream = tokio_rustls::TlsConnector::from(tls(h2)).connect(name, tcp).await.map_err(|e| format!("Secure connection to {} failed: {e}", t.host))?;
    Ok(Box::new(stream))
}

async fn read(res: hyper::Response<hyper::body::Incoming>) -> Result<Reply, String> {
    let status = res.status().as_u16();
    let body = Limited::new(res.into_body(), MAX_REPLY).collect().await.map(|b| b.to_bytes()).unwrap_or_default();
    Ok(Reply { status, body })
}

/// One request (HTTP/1.1) and its answer.
pub async fn send(method: Method, url: &str, headers: &[(&str, String)], body: Vec<u8>, reach: Reach) -> Result<Reply, String> {
    let t = target(url)?;
    let attempt = async {
        let io = connect(&t, reach, false).await?;
        let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(io)).await.map_err(|e| e.to_string())?;
        tokio::spawn(async move {
            let _ = conn.await;
        });
        let default_port = if t.https { 443 } else { 80 };
        let host = if t.port == default_port { t.host.clone() } else { format!("{}:{}", t.host, t.port) };
        let mut req = Request::builder().method(method).uri(t.path.as_str()).header(header::HOST, host).header(header::USER_AGENT, "Zomello Server");
        for (k, v) in headers {
            req = req.header(*k, v.as_str());
        }
        let req = req.header(header::CONTENT_LENGTH, body.len()).body(Full::new(Bytes::from(body))).map_err(|e| e.to_string())?;
        read(sender.send_request(req).await.map_err(|e| e.to_string())?).await
    };
    tokio::time::timeout(TIMEOUT, attempt).await.map_err(|_| format!("{} took too long to answer", t.host))?
}

/// An HTTP/2 connection for several requests to one server (Apple's push service only speaks HTTP/2).
#[derive(Clone)]
pub struct H2 {
    sender: hyper::client::conn::http2::SendRequest<Full<Bytes>>,
    base: String,
}

impl H2 {
    /// Connect to `base`, e.g. "https://api.push.apple.com".
    pub async fn connect(base: &str) -> Result<H2, String> {
        let t = target(base)?;
        let attempt = async {
            let io = connect(&t, Reach::Any, true).await?;
            let (sender, conn) = hyper::client::conn::http2::handshake(TokioExecutor::new(), TokioIo::new(io)).await.map_err(|e| e.to_string())?;
            tokio::spawn(async move {
                let _ = conn.await;
            });
            Ok::<_, String>(sender)
        };
        let sender = tokio::time::timeout(TIMEOUT, attempt).await.map_err(|_| format!("{} took too long to answer", t.host))??;
        Ok(H2 { sender, base: base.trim_end_matches('/').to_string() })
    }

    pub async fn send(&mut self, method: Method, path: &str, headers: &[(&str, String)], body: Vec<u8>) -> Result<Reply, String> {
        let mut req = Request::builder().method(method).uri(format!("{}{path}", self.base));
        for (k, v) in headers {
            req = req.header(*k, v.as_str());
        }
        let req = req.body(Full::new(Bytes::from(body))).map_err(|e| e.to_string())?;
        let attempt = async {
            self.sender.ready().await.map_err(|e| e.to_string())?;
            read(self.sender.send_request(req).await.map_err(|e| e.to_string())?).await
        };
        tokio::time::timeout(TIMEOUT, attempt).await.map_err(|_| "No answer in time".to_string())?
    }
}

// ---- Small helpers for keys and tokens ----

const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/// Base64 (padded), as in JSON payloads.
pub fn b64(data: &[u8]) -> String {
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let n = (chunk[0] as u32) << 16 | (*chunk.get(1).unwrap_or(&0) as u32) << 8 | *chunk.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(B64[(n >> (18 - 6 * i)) as usize & 63] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Base64url without padding, as in tokens and browser keys.
pub fn b64url(data: &[u8]) -> String {
    b64(data).trim_end_matches('=').replace('+', "-").replace('/', "_")
}

/// Either kind of base64, padded or not; spaces and line breaks are skipped (as in PEM files).
pub fn unb64(s: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b' ' | b'\n' | b'\r' | b'\t' => continue,
            _ => return None,
        };
        acc = acc << 6 | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

/// The key inside a PEM file ("-----BEGIN PRIVATE KEY----- …").
pub fn pem(text: &str) -> Option<Vec<u8>> {
    let body: String = text.lines().filter(|l| !l.starts_with("-----")).collect();
    unb64(&body).filter(|d| !d.is_empty())
}

/// A signed token (JWT): header and claims, signed by `sign`.
pub fn jwt(header: &serde_json::Value, claims: &serde_json::Value, sign: impl FnOnce(&[u8]) -> Option<Vec<u8>>) -> Option<String> {
    let unsigned = format!("{}.{}", b64url(header.to_string().as_bytes()), b64url(claims.to_string().as_bytes()));
    let sig = sign(unsigned.as_bytes())?;
    Some(format!("{unsigned}.{}", b64url(&sig)))
}

pub fn unix_now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_both_ways() {
        for data in [&b""[..], b"f", b"fo", b"foo", b"foob", b"fooba", b"foobar", &[0xfb, 0xff, 0xbf]] {
            assert_eq!(unb64(&b64(data)).unwrap(), data);
            assert_eq!(unb64(&b64url(data)).unwrap(), data);
        }
        assert_eq!(b64(b"foobar"), "Zm9vYmFy");
        assert_eq!(b64(b"fo"), "Zm8=");
        assert_eq!(b64url(&[0xfb, 0xff, 0xbf]), "-_-_");
        assert!(unb64("not*base64").is_none());
    }
}
