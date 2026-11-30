# HTTPS on the local network

MCRS runs on a laptop or a Raspberry Pi in the restaurant, and the waiters' phones reach it over the
wifi. This guide compares four ways to serve it, recommends one, and walks through the setup.

## Why HTTPS at all

Over plain HTTP, MCRS works, but:

- **The app cannot be installed** and its files are not kept on the phone (the `pwa` module's service
  worker needs HTTPS or `localhost`). The settings section "App" then says "Not available".
- **Passwords and session cookies cross the wifi in clear text.** Anyone on the same network can read
  them.
- The session cookie cannot be marked `Secure`.

What keeps working on plain HTTP: ordering, the offline queue (orders without an answer are sent
again; it uses IndexedDB, not the service worker), live updates, everything else.

## The options

|                                 | A: plain HTTP              | B: mkcert, MCRS's own HTTPS        | C: Caddy with its own CA           | D: a real domain                   |
| ------------------------------- | -------------------------- | ---------------------------------- | ---------------------------------- | ---------------------------------- |
| Install the app, offline files  | no                         | yes                                | yes                                | yes                                |
| Passwords encrypted on the wifi | no                         | yes                                | yes                                | yes                                |
| Something to install on phones  | nothing                    | a root certificate, once per phone | a root certificate, once per phone | nothing                            |
| Extra programs on the server    | none                       | mkcert (once)                      | Caddy (runs all the time)          | Caddy with a DNS plugin            |
| Internet needed                 | no                         | no                                 | no                                 | now and then (certificate renewal) |
| Certificate renewal             | –                          | by hand, after about 2 years       | automatic                          | automatic                          |
| Costs                           | –                          | –                                  | –                                  | a domain (around 10 € a year)      |
| Address on the phone            | `http://192.168.1.10:3000` | `https://192.168.1.10:3000`        | `https://192.168.1.10`             | `https://mcrs.example.com`         |

**Recommendation:**

- **Without a domain: B (mkcert with MCRS's own HTTPS).** The fewest moving parts: no proxy, nothing
  running besides MCRS, and it works without internet. The price is installing one root certificate
  on every phone, once.
- **With a domain (or if you are willing to buy one): D.** Nothing to install on the phones, and new
  phones simply work. It needs a DNS provider with an API (for example Cloudflare) and internet
  access every couple of months.
- C is the right choice when a Caddy is already running on the machine, or when MCRS should be
  reachable on port 443 without a port number.
- A only for trying MCRS out, or on a network where you trust every device.

## Before you start (every option)

1. **Build MCRS:** `npm run build`. The server serves the built app itself (`clientDir` in
   `mcrs.config.json`, default `apps/client/dist/client/browser`) next to the API; without a build it
   serves the API only.
2. **Give the server a fixed address in the network.** In the router, assign the laptop or Pi a fixed
   IP (often called "DHCP reservation"), for example `192.168.1.10`. Phones bookmark that address.
   Find the current address with `ipconfig` (Windows) or `hostname -I` (Linux, Raspberry Pi).
3. **Open the port in the firewall** (3000 for A and B, 443 for C and D) for the local network only.

## The `secureCookie` setting

The session cookie of the auth module has the setting `secureCookie` (in the `auth` entry of
`mcrs.config.json`, `config.secureCookie`):

| Option              | Value    | Why                                                                                |
| ------------------- | -------- | ---------------------------------------------------------------------------------- |
| A: plain HTTP       | `"auto"` | `auto` sends the cookie without `Secure` over HTTP (`true` would break the login). |
| B: MCRS's own HTTPS | `"auto"` | MCRS sees HTTPS itself, so `auto` marks the cookie `Secure`. `true` is fine too.   |
| C: Caddy            | `true`   | Caddy ends HTTPS and talks plain HTTP to MCRS, so `auto` would see HTTP.           |
| D: domain via Caddy | `true`   | Same as C.                                                                         |

```json
{ "id": "auth", "path": "modules/auth", "config": { "secureCookie": true } }
```

## A: plain HTTP

Nothing to set up: start MCRS and open `http://192.168.1.10:3000` on the phone. Leave `secureCookie`
at `"auto"` (the default). Only use this where you trust every device on the wifi.

## B: mkcert with MCRS's own HTTPS (recommended without a domain)

mkcert creates a small certificate authority of your own (a "root certificate") and, with it, a
certificate for the server's address. Phones that trust the root certificate trust the server.

> **Keep the root key secret.** mkcert's `rootCA-key.pem` can create certificates that every phone
> with your root certificate trusts, for any website. Never copy it to a phone or share it; only
> `rootCA.pem` goes to the phones. Use this on phones that serve the restaurant, not on private ones.

**On the server**

1. Install mkcert: Windows `winget install FiloSottile.mkcert`; Raspberry Pi / Debian
   `sudo apt install mkcert`; macOS `brew install mkcert`.
2. Create the authority (once): `mkcert -install`.
3. In the MCRS folder, create the certificate for the server's fixed address (and, if you like, a
   name and `localhost`):

   ```
   mkdir certs
   mkcert -cert-file certs/mcrs.pem -key-file certs/mcrs-key.pem 192.168.1.10 localhost
   ```

4. Tell MCRS to use it in `mcrs.config.json` (paths are relative to the file):

   ```json
   {
     "port": 3000,
     "https": { "cert": "certs/mcrs.pem", "key": "certs/mcrs-key.pem" },
     "modules": [ ... ]
   }
   ```

5. Start MCRS. The log says `listening on https://localhost:3000`. A wrong path stops the start with
   a message naming the file.

**On every phone (once)**

Find the root certificate with `mkcert -CAROOT`: the file is `rootCA.pem` in that folder. Get it onto
the phone (USB cable, a mail to yourself, a messenger to yourself).

- **Android:** rename it to `mcrs-root.crt`. Settings › Security (or "Security & privacy") › More
  security settings › Encryption & credentials › Install a certificate › **CA certificate** › choose
  the file. Android warns that a network may be monitored; that is expected. Chrome trusts it at once.
- **iPhone / iPad:** open the file (for example from Mail or Files) › "Profile downloaded". Settings ›
  General › VPN & Device Management › install the profile. Then Settings › General › About ›
  Certificate Trust Settings › switch on **full trust** for the mkcert certificate.

Open `https://192.168.1.10:3000`: no warning, and Settings › App says "Ready" after a moment.

**Renewal:** mkcert certificates are valid for about 27 months. Before they run out, repeat step 3
and restart MCRS; the phones keep trusting the same root certificate.

## C: Caddy with its own CA

Caddy is a web server that handles HTTPS by itself. It runs in front of MCRS on port 443 and forwards
everything to MCRS.

1. Install Caddy ([caddyserver.com/docs/install](https://caddyserver.com/docs/install)); on a Pi:
   `sudo apt install caddy`.
2. `Caddyfile` (on a Pi: `/etc/caddy/Caddyfile`):

   ```
   https://192.168.1.10 {
   	tls internal
   	reverse_proxy localhost:3000
   }
   ```

3. Set `secureCookie` to `true` in the `auth` entry (see above) and start MCRS as usual (plain HTTP on
   port 3000).
4. Start Caddy (`caddy run` in the folder of the Caddyfile, or `sudo systemctl reload caddy` on a Pi).
5. **On every phone (once)**, install Caddy's root certificate as in B. It is `root.crt` in Caddy's
   data folder: `/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt` on a Pi with the
   package, `%AppData%\Caddy\pki\authorities\local\root.crt` on Windows.
6. Close port 3000 to the network in the firewall, so phones cannot go around Caddy.

Live updates (Server-Sent Events) pass through Caddy unchanged. MCRS sees every phone with Caddy's
address; its limit for app files (1000 a minute per address) is set high enough for that.

## D: a real domain

With a domain of your own, a certificate from Let's Encrypt is trusted by every phone without
installing anything. Because the server is only reachable inside the restaurant, the certificate is
fetched with a DNS check ("DNS-01"): Caddy proves ownership of the domain through your DNS provider's
API.

1. In your DNS, add an A record `mcrs.example.com` → `192.168.1.10` (the server's local address).
   Some routers block answers that point to local addresses ("DNS rebinding protection"); allow the
   name there (on a FRITZ!Box: Home Network › Network › Network Settings › DNS rebind protection).
2. Get Caddy with the plugin for your DNS provider: on
   [caddyserver.com/download](https://caddyserver.com/download), pick for example
   `caddy-dns/cloudflare`.
3. Create an API token at the provider that may edit the zone's DNS, and put it in the environment of
   Caddy as `CF_API_TOKEN`.
4. `Caddyfile`:

   ```
   mcrs.example.com {
   	tls {
   		dns cloudflare {env.CF_API_TOKEN}
   	}
   	reverse_proxy localhost:3000
   }
   ```

5. Set `secureCookie` to `true`, start MCRS and Caddy, close port 3000 to the network.
6. Phones open `https://mcrs.example.com`.

Caddy renews the certificate by itself; it needs internet access for that every couple of months.

Without Caddy, the same works with certbot and its DNS plugin: point `https.cert` at `fullchain.pem`
and `https.key` at `privkey.pem` (option B's setting), and restart MCRS after each renewal.

## What was tested

- MCRS's own HTTPS (option B's setting) with a certificate for `localhost`: the app and the API over
  HTTPS, the session cookie with `Secure` under `"auto"`, without it over plain HTTP, a wrong
  certificate path stopping the start with a message.
- Not yet tested in this repository: the phone steps of B, and options C and D (no phone and no Caddy
  on the test machine). Please report what differs on your devices.
