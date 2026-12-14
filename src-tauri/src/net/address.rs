//! Which network addresses the app may fetch from, and the resolver that enforces it.
//!
//! A link's host name is resolved by [`PublicResolver`], which hands the connection only the
//! addresses it has judged, so a name cannot point at the person's own network, not even by
//! answering differently the second time it is asked.

use super::{private_address, unreachable};
use crate::storage::Result;
use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

/// Whether an address is on the public internet: not loopback, private, link-local, shared,
/// multicast, broadcast, documentation, the old 6to4 relay range (`192.88.99.0/24`) or otherwise
/// reserved.
///
/// An IPv4 address written as IPv6 (`::ffff:a.b.c.d`, the NAT64 prefix or 6to4) is judged as the
/// IPv4 address it carries.
pub fn is_public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_public_v4(v4),
            None => is_public_v6(v6),
        },
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    let reserved = a == 0 // "this network"
        || a == 10
        || a == 127
        || (a == 100 && (64..128).contains(&b)) // shared by carriers' address translation
        || (a == 169 && b == 254)
        || (a == 172 && (16..32).contains(&b))
        || (a == 192 && b == 0 && (c == 0 || c == 2)) // protocol assignments, documentation
        || (a == 192 && b == 88 && c == 99) // the old 6to4 relay anycast range
        || (a == 192 && b == 168)
        || (a == 198 && (b == 18 || b == 19)) // benchmarking
        || (a == 198 && b == 51 && c == 100) // documentation
        || (a == 203 && b == 0 && c == 113) // documentation
        || a >= 224; // multicast, reserved and broadcast
    !reserved
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let s = ip.segments();
    let carried = |high: u16, low: u16| Ipv4Addr::from((u32::from(high) << 16) | u32::from(low));
    if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
        // The NAT64 prefix reaches the IPv4 address in its last 32 bits.
        return is_public_v4(carried(s[6], s[7]));
    }
    if s[0] == 0x2002 {
        // 6to4 reaches the IPv4 address in the 32 bits after the prefix.
        return is_public_v4(carried(s[1], s[2]));
    }
    // Only global unicast (2000::/3) is public. That leaves out the unspecified and loopback
    // addresses, unique local (fc00::/7), link-local (fe80::/10) and multicast (ff00::/8).
    let global = s[0] & 0xe000 == 0x2000;
    let protocol_assignments = s[0] == 0x2001 && s[1] < 0x0200; // 2001::/23, Teredo among them
    let documentation = (s[0] == 0x2001 && s[1] == 0x0db8) || (s[0] == 0x3fff && s[1] < 0x1000);
    global && !protocol_assignments && !documentation
}

/// Resolves a host name the way the system does and keeps its addresses only when every one of
/// them is public; otherwise fails with the private-address refusal.
pub(super) async fn resolve_public(host: &str) -> Result<Vec<SocketAddr>> {
    let addresses: Vec<SocketAddr> = tokio::net::lookup_host((host, 0))
        .await
        .map_err(|_| unreachable())?
        .collect();
    only_public(addresses)
}

/// Judges a resolver's answer as a whole: it is kept only when every address in it is public. One
/// address that is not public refuses the whole answer with the private-address refusal, so a
/// name cannot slip a private address in among public ones; an answer with no address is a site
/// that cannot be reached.
fn only_public(addresses: Vec<SocketAddr>) -> Result<Vec<SocketAddr>> {
    if addresses.is_empty() {
        return Err(unreachable());
    }
    if !addresses.iter().all(|address| is_public(address.ip())) {
        return Err(private_address());
    }
    Ok(addresses)
}

/// The resolver the app's clients use: [`resolve_public`] for every host name.
///
/// A host written as an address is never resolved; [`super::NetConfig::check_url`] judges it
/// instead. The automation origin is such an address, so it never reaches this resolver.
pub(super) struct PublicResolver;

impl Resolve for PublicResolver {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let addresses = resolve_public(name.as_str()).await?;
            Ok(Box::new(addresses.into_iter()) as Addrs)
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::ErrorCode;

    #[test]
    fn is_public_refuses_private_loopback_and_link_local() {
        for ip in [
            "127.0.0.1",
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.255",
            "192.168.1.1",
            "169.254.1.1",
            "0.0.0.0",
            "100.64.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "fc00::1",
            "fe80::1",
            "::ffff:127.0.0.1",
            "::ffff:192.168.1.1",
            "ff02::1",
            // The old 6to4 relay range.
            "192.88.99.1",
            "192.88.99.255",
        ] {
            assert!(!is_public(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "93.184.216.34",
            "8.8.8.8",
            "172.32.0.1",
            "2606:4700::1111",
            "192.88.98.1",
            "192.88.100.1",
        ] {
            assert!(is_public(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn a_resolver_answer_is_kept_only_when_every_address_is_public() {
        let address = |text: &str| SocketAddr::new(text.parse().unwrap(), 0);
        let public = vec![address("93.184.216.34"), address("2606:4700::1111")];
        assert_eq!(only_public(public.clone()).unwrap(), public);
        // One private address among public ones refuses the whole answer.
        let mixed = vec![
            address("93.184.216.34"),
            address("10.0.0.1"),
            address("8.8.8.8"),
        ];
        let error = only_public(mixed).unwrap_err();
        assert_eq!(error.code, ErrorCode::Refused);
        assert_eq!(
            error.message,
            "This link points to a private network address, which the app does not fetch."
        );
        // An answer with no address is refused as a site that cannot be reached.
        let error = only_public(Vec::new()).unwrap_err();
        assert_eq!(error.code, ErrorCode::Network);
        assert_eq!(
            error.message,
            "The site could not be reached. Check the link and your connection."
        );
    }
}
