# The remote control's certificate authority

`ca.crt` and `ca.key` are the certificate authority **Tom AI Remote** that the remote control's server signs its
machine certificates with. They ship in the extension, so one install of `ca.crt` on a phone serves every machine of
the fleet. `make_remote_ca.sh` made them.

## The key is no secret

The authority's key is committed and shipped on purpose; every `vsce package` of the extension passes
`--allow-package-secrets privatekey` so vsce's secret scan lets it into the VSIX. Anyone who has the VSIX or this
repository can sign certificates with it, so the authority is limited to what such a certificate may name:

- it signs server certificates only: `basicConstraints=critical,CA:true,pathlen:0`, `keyUsage=critical,keyCertSign,cRLSign`;
- it is name-constrained (`nameConstraints=critical`) to the private and loopback addresses and `localhost`:
  `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `127.0.0.0/8`, `::1/128` and `DNS:localhost`.

A phone that honours name constraints refuses a certificate it signed for any public name or address. Whether a
phone honours them is checked by hand before the remote control is offered on it.

It is valid 20 years. Each machine's server certificate, signed by it, is made by the extension with `openssl`, names
the machine's current addresses, and is valid 825 days, renewed automatically.

## A new authority

Making a new authority is a developer task and a new extension build: run `make_remote_ca.sh --force` (it needs only
`openssl`, OpenSSL or LibreSSL), commit the new `ca.crt` and `ca.key`, and release the extension. **Every phone then
installs the new authority again** (its pairing stays). There is no renewal of the authority in the extension itself.
