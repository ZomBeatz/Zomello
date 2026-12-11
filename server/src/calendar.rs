//! Calendar feeds (same as the desktop app's calendar.rs): download an iCal (.ics) address, such as Google Calendar's "Secret address in iCal
//! format", so a board's Calendar view can show those events. The page can't fetch other sites itself.
//!
//! Anyone who can edit a board can type an address here, and the server fetches it from where it runs.
//! So it only goes to addresses on the internet, never to this machine or its private network (a router's
//! page, another service in the same cloud), and it only passes on what really is a calendar.
//! `ZOMELLO_LOCAL_CALENDARS=on` allows private addresses, for a calendar kept on the home network.

use bytes::Bytes;
use http_body_util::{BodyExt, Empty, Limited};
use hyper::{header, Request, Uri};
use hyper_util::rt::TokioIo;
use std::{
    net::{IpAddr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use tokio::io::{AsyncRead, AsyncWrite};

const MAX_BYTES: usize = 15 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(25);

fn tls() -> Arc<rustls::ClientConfig> {
    let mut roots = rustls::RootCertStore::empty();
    roots.extend(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    Arc::new(
        rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
            .with_safe_default_protocol_versions()
            .expect("TLS versions")
            .with_root_certificates(roots)
            .with_no_client_auth(),
    )
}

/// One GET over an already-open connection. Returns (status, Location header, body).
async fn get<S>(io: S, host: &str, path: &str) -> Result<(u16, Option<String>, Bytes), String>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let (mut sender, conn) = hyper::client::conn::http1::handshake(TokioIo::new(io)).await.map_err(|e| e.to_string())?;
    tokio::spawn(async move {
        let _ = conn.await;
    });
    let req = Request::get(path)
        .header(header::HOST, host)
        .header(header::USER_AGENT, "Zomello")
        .header(header::ACCEPT, "text/calendar, */*")
        .body(Empty::<Bytes>::new())
        .map_err(|e| e.to_string())?;
    let res = sender.send_request(req).await.map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let location = res.headers().get(header::LOCATION).and_then(|v| v.to_str().ok()).map(str::to_string);
    let body = Limited::new(res.into_body(), MAX_BYTES)
        .collect()
        .await
        .map_err(|_| "That file is too large (over 15 MB)".to_string())?
        .to_bytes();
    Ok((status, location, body))
}

/// An address anyone on the internet could reach (not this machine, a private network, or a special range).
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            let [x, y, ..] = a.octets();
            !(a.is_private()
                || a.is_loopback()
                || a.is_link_local()
                || a.is_unspecified()
                || a.is_broadcast()
                || a.is_documentation()
                || a.is_multicast()
                || x == 0
                || x >= 240
                // Shared address space (carrier-grade NAT, and many clouds' internal networks).
                || x == 100 && (64..128).contains(&y)
                || x == 198 && (y == 18 || y == 19))
        }
        IpAddr::V6(a) => {
            if let Some(v4) = a.to_ipv4_mapped() {
                return is_public(IpAddr::V4(v4));
            }
            let s = a.segments();
            // NAT64 (64:ff9b::/96) leads to the IPv4 address in its last 32 bits.
            if s[0] == 0x64 && s[1] == 0xff9b && s[2..6] == [0, 0, 0, 0] {
                return is_public(IpAddr::V4(std::net::Ipv4Addr::new((s[6] >> 8) as u8, s[6] as u8, (s[7] >> 8) as u8, s[7] as u8)));
            }
            !(a.is_loopback() || a.is_unspecified() || a.is_multicast() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 || s[0] == 0x2001 && s[1] == 0xdb8)
        }
    }
}

/// Where to connect for `host`: refused when it leads to a private address (unless they're allowed).
pub async fn address_for(host: &str, port: u16, local_ok: bool) -> Result<SocketAddr, String> {
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    let found: Vec<SocketAddr> = tokio::net::lookup_host((bare, port)).await.map_err(|e| format!("Couldn't find {host}: {e}"))?.collect();
    if !local_ok && found.iter().any(|a| !is_public(a.ip())) {
        return Err(format!("{host} is on a private network, so this server won't fetch it. Use the calendar's internet address."));
    }
    found.into_iter().next().ok_or_else(|| format!("Couldn't find {host}"))
}

/// Does this look like an iCal file? (Anything else isn't passed on.)
pub fn is_calendar(body: &[u8]) -> bool {
    let start = String::from_utf8_lossy(&body[..body.len().min(512)]);
    start.trim_start_matches('\u{feff}').trim_start().get(..15).is_some_and(|s| s.eq_ignore_ascii_case("BEGIN:VCALENDAR"))
}

/// Download a calendar address (https, http or webcal), following a few redirects.
pub async fn fetch_text(address: &str) -> Result<String, String> {
    let local_ok = crate::env("ZOMELLO_LOCAL_CALENDARS").is_some_and(|v| matches!(v.to_lowercase().as_str(), "on" | "1" | "true" | "yes"));
    let mut url = address.trim().to_string();
    if let Some(rest) = url.strip_prefix("webcal://") {
        url = format!("https://{rest}");
    }
    for _ in 0..5 {
        let uri: Uri = url.parse().map_err(|_| "That isn't a web address".to_string())?;
        let https = match uri.scheme_str() {
            Some("https") => true,
            Some("http") => false,
            _ => return Err("Calendar addresses start with https://, http:// or webcal://".into()),
        };
        let host = uri.host().ok_or("That address has no host")?.to_string();
        let port = uri.port_u16().unwrap_or(if https { 443 } else { 80 });
        let path = uri.path_and_query().map(|p| p.as_str().to_string()).unwrap_or_else(|| "/".into());
        let host_header = if uri.port_u16().is_some() { format!("{host}:{port}") } else { host.clone() };

        let attempt = async {
            // Connect to the address that was checked (a second lookup could give a different one).
            let to = address_for(&host, port, local_ok).await?;
            let tcp = tokio::net::TcpStream::connect(to).await.map_err(|e| format!("Couldn't reach {host}: {e}"))?;
            if https {
                let name = rustls::pki_types::ServerName::try_from(host.trim_start_matches('[').trim_end_matches(']').to_string()).map_err(|e| e.to_string())?;
                let stream = tokio_rustls::TlsConnector::from(tls()).connect(name, tcp).await.map_err(|e| format!("Secure connection to {host} failed: {e}"))?;
                get(stream, &host_header, &path).await
            } else {
                get(tcp, &host_header, &path).await
            }
        };
        let (status, location, body) = tokio::time::timeout(TIMEOUT, attempt).await.map_err(|_| "The calendar took too long to answer".to_string())??;
        match status {
            200..=299 if is_calendar(&body) => return Ok(String::from_utf8_lossy(&body).into_owned()),
            200..=299 => return Err("That address isn't a calendar (.ics). Check you copied the iCal address.".into()),
            301 | 302 | 303 | 307 | 308 => {
                let loc = location.ok_or("The calendar address redirected nowhere")?;
                url = if loc.starts_with("http") { loc } else { format!("{}://{}{}", if https { "https" } else { "http" }, host_header, loc) };
            }
            404 => return Err("Calendar not found (404). Check the address.".into()),
            401 | 403 => return Err("The calendar refused access. For Google, use the \"Secret address in iCal format\".".into()),
            s => return Err(format!("The calendar answered with an error ({s})")),
        }
    }
    Err("Too many redirects".into())
}

/// Is this a Trello board's short id (the part after trello.com/b/)?
pub fn trello_id_ok(id: &str) -> bool {
    (6..=24).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// A public Trello board as JSON, for Import > From a link. Only ever from trello.com, so it can't be used to
/// fetch anything else; the app reads it like an exported board file.
pub async fn fetch_trello(id: &str) -> Result<String, String> {
    if !trello_id_ok(id) {
        return Err("That isn't a Trello board link".into());
    }
    let mut path = format!("/b/{id}.json");
    for _ in 0..4 {
        let attempt = async {
            let to = address_for("trello.com", 443, false).await?;
            let tcp = tokio::net::TcpStream::connect(to).await.map_err(|e| format!("Couldn't reach Trello: {e}"))?;
            let name = rustls::pki_types::ServerName::try_from("trello.com".to_string()).map_err(|e| e.to_string())?;
            let stream = tokio_rustls::TlsConnector::from(tls()).connect(name, tcp).await.map_err(|e| format!("Secure connection to Trello failed: {e}"))?;
            get(stream, "trello.com", &path).await
        };
        let (status, location, body) = tokio::time::timeout(TIMEOUT, attempt).await.map_err(|_| "Trello took too long to answer".to_string())??;
        match status {
            200..=299 if body.first() == Some(&b'{') => return Ok(String::from_utf8_lossy(&body).into_owned()),
            301 | 302 | 303 | 307 | 308 => {
                let loc = location.ok_or("Trello redirected nowhere")?;
                path = match loc.strip_prefix("https://trello.com") {
                    Some(p) if p.starts_with('/') => p.to_string(),
                    _ if loc.starts_with('/') && !loc.starts_with("//") => loc,
                    _ => return Err("Trello sent the board somewhere else".into()),
                };
            }
            200..=299 | 401 | 403 | 404 => {
                return Err("Trello didn't share that board. It has to be public (in Trello: Share > Visibility > Public), or export it as JSON in Trello and choose that file above.".into())
            }
            s => return Err(format!("Trello answered with an error ({s})")),
        }
    }
    Err("Too many redirects".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_internet_addresses_are_fetched() {
        for ok in ["8.8.8.8", "142.250.80.46", "2607:f8b0:4004:800::200e"] {
            assert!(is_public(ok.parse().unwrap()), "{ok}");
        }
        for no in [
            "127.0.0.1", "10.0.0.5", "192.168.1.1", "172.16.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "255.255.255.255", "::1", "fe80::1",
            "fd00::1", "::ffff:127.0.0.1", "::ffff:192.168.0.1", "64:ff9b::a00:1",
        ] {
            assert!(!is_public(no.parse().unwrap()), "{no}");
        }
    }

    #[test]
    fn only_calendars_are_passed_on() {
        assert!(is_calendar(b"BEGIN:VCALENDAR\r\nVERSION:2.0"));
        assert!(is_calendar("\u{feff}\r\n begin:vcalendar".as_bytes()));
        assert!(!is_calendar(b"<html>router admin</html>"));
        assert!(!is_calendar(b""));
    }
}
