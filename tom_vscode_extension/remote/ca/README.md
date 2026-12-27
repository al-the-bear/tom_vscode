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

## Checking a phone: `test_constraints.sh`

With the authority installed and fully trusted on the phone, run `remote/ca/test_constraints.sh` on a machine of the
network and open the URL it prints in the phone's browser. It serves a throw-away certificate the authority signs for
`example.com` and the machine's address: the phone must **refuse** it — Safari's *This Connection Is Not Private* (its offer to visit the site anyway, made for every untrusted certificate, is no failure). `--control` serves one for the address only,
which the phone must **accept** (the authority is trusted; a refusal of the first is the constraints'). The script
keeps nothing; stop it with Ctrl-C. It needs OpenSSL (on macOS Homebrew's, which it finds by itself): macOS's own LibreSSL serves no certificate to current clients, and the script refuses it. If the phone accepts the `example.com` certificate, remove the authority from the
phone at once: it does not honour the constraints, and the authority must not stay installed on it.

It is valid 20 years. Each machine's server certificate, signed by it, is made by the extension with `openssl`, names
the machine's current addresses, and is valid 825 days, renewed automatically.

## A new authority

Making a new authority is a developer task and a new extension build: run `make_remote_ca.sh --force` (it needs only
`openssl`, OpenSSL or LibreSSL), commit the new `ca.crt` and `ca.key`, and release the extension. **Every phone then
installs the new authority again** (its pairing stays). There is no renewal of the authority in the extension itself.
