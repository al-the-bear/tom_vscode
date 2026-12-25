#!/usr/bin/env bash
# Make the remote control's certificate authority, "Tom AI Remote": a key pair and a self-signed authority
# certificate, valid 20 years, allowed to sign server certificates only (CA:true, pathlen 0; keyCertSign, cRLSign),
# and name-constrained to the private IPv4 ranges, the loopback addresses and `localhost`.
#
# Run once per authority, by hand; the result (ca.crt, ca.key) is committed in this folder and shipped in the VSIX.
# A new authority means every phone installs it again (README.md beside this script).
#
# Needs only `openssl` (OpenSSL or macOS's LibreSSL).
#
# Usage: remote/ca/make_remote_ca.sh [--force] [out-folder]   (default out-folder: this script's folder)
set -euo pipefail

force=false
if [[ "${1:-}" == "--force" ]]; then force=true; shift; fi
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="${1:-$here}"

command -v openssl >/dev/null 2>&1 || { echo "make_remote_ca.sh: openssl is not on the PATH" >&2; exit 2; }
mkdir -p "$out"
if [[ -e "$out/ca.crt" || -e "$out/ca.key" ]] && [[ "$force" != true ]]; then
    echo "make_remote_ca.sh: $out already holds ca.crt or ca.key; pass --force to make a new authority (every phone then installs it again)" >&2
    exit 1
fi

work="$(mktemp -d "$out/.make_remote_ca.XXXXXX")"
trap 'rm -rf "$work"' EXIT

cat > "$work/ca.cnf" <<'CNF'
[req]
distinguished_name = dn
prompt = no
x509_extensions = v3_ca

[dn]
CN = Tom AI Remote
O = Tom AI

[v3_ca]
basicConstraints = critical,CA:true,pathlen:0
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
nameConstraints = critical,@constraints

[constraints]
permitted;IP.1 = 10.0.0.0/255.0.0.0
permitted;IP.2 = 172.16.0.0/255.240.0.0
permitted;IP.3 = 192.168.0.0/255.255.0.0
permitted;IP.4 = 127.0.0.0/255.0.0.0
permitted;IP.5 = 0:0:0:0:0:0:0:1/FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF:FFFF
permitted;DNS.1 = localhost
CNF

# 20 years: 7305 days (five leap days included).
openssl req -x509 -new -newkey rsa:3072 -nodes -sha256 -days 7305 \
    -config "$work/ca.cnf" -keyout "$work/ca.key" -out "$work/ca.crt"

mv "$work/ca.key" "$out/ca.key"
mv "$work/ca.crt" "$out/ca.crt"
chmod 644 "$out/ca.crt" "$out/ca.key"

echo "Made $out/ca.crt and $out/ca.key:"
openssl x509 -in "$out/ca.crt" -noout -subject -enddate -fingerprint -sha256
