#!/usr/bin/env bash
# The manual name-constraint check of the remote control's certificate authority (README.md beside this script): does
# a phone that trusts "Tom AI Remote" refuse a certificate it signed for a public name?
#
# It signs a throw-away server certificate with ca.key and serves it with `openssl s_server -www` on this machine:
#
#   (default)    the certificate names the public name `example.com` AND this machine's address. A phone that honours the
#                name constraints refuses it (the public name is outside them, so the whole certificate is invalid); a
#                phone that does not honour them accepts it, because the address it opened matches.
#   --control    the certificate names only this machine's address (inside the constraints): the phone must accept it.
#                Run it first or after, to show that the authority is trusted at all and a refusal is the constraints'.
#
# Open https://<address>:<port>/ on the phone (Safari). Accepted = the page shows s_server's status text; refused =
# Safari's "This Connection Is Not Private" (with no way to go on for an installed, fully trusted authority, iOS shows it
# as an invalid certificate). Stop with Ctrl-C; the certificate and key are removed when it ends.
#
# Usage: remote/ca/test_constraints.sh [--control] [address] [port]
#        address  default: the first LAN address of en0 (macOS) or the first non-loopback IPv4 address
#        port     default: 19450 (not the remote control's own port)
# Needs `openssl` (OpenSSL 1.1+ or LibreSSL); OPENSSL=<path> picks another binary. Nothing is installed or kept: the throw-away files live in a hidden folder beside this script while it runs.
set -euo pipefail

control=false
if [[ "${1:-}" == "--control" ]]; then control=true; shift; fi
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
openssl_bin="${OPENSSL:-openssl}"
command -v "$openssl_bin" >/dev/null 2>&1 || { echo "test_constraints.sh: $openssl_bin is not on the PATH" >&2; exit 2; }
[[ -r "$here/ca.crt" && -r "$here/ca.key" ]] || { echo "test_constraints.sh: ca.crt and ca.key are not in $here" >&2; exit 2; }

address="${1:-}"
if [[ -z "$address" ]]; then
    address="$( (ipconfig getifaddr en0 2>/dev/null) || true)"
    if [[ -z "$address" ]]; then
        address="$( (hostname -I 2>/dev/null | awk '{print $1}') || true)"
    fi
fi
[[ -n "$address" ]] || { echo "test_constraints.sh: no address found; pass it as the first argument" >&2; exit 2; }
port="${2:-19450}"

work="$(mktemp -d "$here/.test_constraints.XXXXXX")"
trap 'rm -rf "$work"' EXIT

if [[ "$control" == true ]]; then
    san="IP:$address"
    what="CONTROL: only $address (inside the constraints) — the phone must ACCEPT it"
else
    san="DNS:example.com,IP:$address"
    what="CHECK: example.com and $address (a public name) — the phone must REFUSE it"
fi

cat > "$work/server.cnf" <<CNF
[req]
distinguished_name = dn
prompt = no
[dn]
CN = example.com
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature,keyEncipherment
extendedKeyUsage = serverAuth
subjectAltName = $san
CNF
if [[ "$control" == true ]]; then sed -i.bak "s/^CN = example.com$/CN = $address/" "$work/server.cnf"; fi

"$openssl_bin" req -new -newkey rsa:2048 -nodes -sha256 -config "$work/server.cnf" -keyout "$work/server.key" -out "$work/server.csr" 2>/dev/null
# 30 days: iOS refuses a server certificate valid longer than 825 days anyway; this one only lives while the script runs.
"$openssl_bin" x509 -req -in "$work/server.csr" -CA "$here/ca.crt" -CAkey "$here/ca.key" -CAcreateserial -CAserial "$work/ca.srl" \
    -days 30 -sha256 -extfile "$work/server.cnf" -extensions ext -out "$work/server.crt" 2>/dev/null

echo "$what"
echo "Subject alternative names: $san"
echo "Open on the phone: https://$address:$port/"
echo "Stop with Ctrl-C."
"$openssl_bin" s_server -accept "$port" -cert "$work/server.crt" -key "$work/server.key" -cert_chain "$here/ca.crt" -www
