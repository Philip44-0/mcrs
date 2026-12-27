# Running MCRS in the restaurant

This guide sets MCRS up on a Windows PC or laptop that stays on during service; the waiters' phones
reach it over the restaurant's wifi. A Raspberry Pi works too (see the end).

## What you need

- A Windows 10 or 11 PC or laptop, on mains power during service, in the same network as the phones.
- [Node.js](https://nodejs.org) 24 LTS (24.7 or later).
- A wifi router where you can give the PC a fixed address (most can).

## 1. Install

Install Node.js in PowerShell:

```powershell
winget install OpenJS.NodeJS.LTS
```

Then get MCRS from the [releases](https://github.com/Philip44-0/mcrs/releases): download
`mcrs-vX.Y.Z.zip` of the newest release, unpack it, and rename the folder to `C:\mcrs`. The app is
already built; only the dependencies are missing. Close and reopen PowerShell, then:

```powershell
cd C:\mcrs
npm ci --omit=dev
```

No Git and no build step are needed, and later versions come with one click (section 9).

**For development**, or to follow every change, clone the repository instead (`winget install
Git.Git`, then `git clone https://github.com/Philip44-0/mcrs.git`, `npm ci`, `npm run build`). Such a
folder is updated with Git, not with `update-mcrs.cmd`.

## 2. Configure

`mcrs.config.json` in the MCRS folder lists the modules and the basic settings:

- `port`: the port of the server (default `3000`).
- `currency`: the currency code, for example `"EUR"`.
- `modules`: remove what you do not need (for example `kitchen-display` without a kitchen screen,
  `escpos-printer` without a printer). The required ones (`storage-sqlite`, `auth`, `settings`,
  `dialogs`) have to stay; MCRS says at the start when something is missing.

After changing the modules, run `npm ci` and `npm run build` once: the app on the phones is built
from the same list (the release package contains the app for the default list). Updates notice a
changed list and build the app again by themselves.

## 3. Start

Double-click `start-mcrs.cmd` in the MCRS folder (or run `npm start`). A window shows the log; it
says `listening on http://localhost:3000`. Closing the window stops MCRS.

**Right away**, open `http://localhost:3000` on the PC and create the first administrator: as long as
there is no user, whoever opens MCRS first becomes the administrator. Then create the waiters'
accounts on the admin page "Users".

## 4. Find the address for the phones

Phones need the PC's address in the network:

```powershell
ipconfig
```

Look for "IPv4 Address" under the wifi or ethernet adapter, for example `192.168.1.10`. The phones
open `http://192.168.1.10:3000`.

So that the address never changes, give the PC a fixed address in the router: in its device list,
find the PC and choose "always assign the same IP address" (also called "DHCP reservation"; on a
FRITZ!Box: Home Network › Network › the PC › "Always assign this network device the same IPv4
address").

For HTTPS (needed to install the app on the phones and to encrypt passwords on the wifi), see
[docs/https.md](https.md).

## 5. Let the phones in: the firewall

The first time MCRS starts, Windows asks whether Node.js may communicate on networks: allow **private
networks** only.

The restaurant's wifi has to be a _private_ network on the PC: Settings › Network & internet › Wi-Fi
› (the network) › Network profile type › **Private**. On a public network, Windows blocks the phones.

If you missed the question, add the rule in PowerShell **as administrator**:

```powershell
New-NetFirewallRule -DisplayName "MCRS" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
```

## 6. Wifi client isolation

Many routers keep wifi devices apart from each other ("client isolation", "AP isolation", always on in
**guest networks**). Then the PC can open `http://localhost:3000`, but the phones only wait and time
out.

- Put the PC and the staff phones in the normal (not guest) wifi, or switch off client isolation for
  the staff network in the router.
- Quick test from a phone: open `http://192.168.1.10:3000/api/_core/health`. It answers with
  `{"status":"ok",…}` when the phone reaches MCRS.
- If the PC is connected by cable and the phones by wifi, some routers also isolate wifi from cable;
  the same setting applies.

## 7. Start with Windows

So that MCRS runs after every restart, without anybody remembering it:

```powershell
schtasks /Create /TN "MCRS" /TR "C:\mcrs\start-mcrs.cmd" /SC ONLOGON /RL LIMITED
```

It starts when the user logs on (set Windows to log on automatically, or log on before service).
Also keep the PC awake on mains power:

```powershell
powercfg /change standby-timeout-ac 0
```

## 8. Backups

The easiest way: **Settings → Close the till → Automatic backup daily at**. MCRS then copies the
database every day while it runs, keeps the newest of these copies (default 30), and shows a failed
one on **Close the till**. The copies are in the same `backups` folder; copy them elsewhere too (see
below). The command below does the same from outside MCRS.

Everything MCRS knows is in one file: `data\mcrs.db` (menu, tables, users, settings, bills, logs).

```powershell
cd C:\mcrs
npm run backup -- --keep 30
```

copies it into `C:\mcrs\backups\mcrs-<date>-<time>.db`, also while MCRS runs, and keeps the newest
30 copies. Every night at 23:30:

```powershell
schtasks /Create /TN "MCRS backup" /TR "cmd /c cd /d C:\mcrs && npm run backup -- --keep 30" /SC DAILY /ST 23:30
```

A backup on the same disk does not help when the disk dies: copy the `backups` folder to a USB stick
or a cloud folder from time to time (or let `--to` write straight into a synced folder, for example
`npm run backup -- --to "%USERPROFILE%\OneDrive\MCRS backups" --keep 30`).

The only other thing in `data` is `secretsuth-session.key`, the key that signs the logins. Without
it (on a new PC) MCRS makes a new one; everybody then has to log in again, nothing else is lost.

**Restore:** stop MCRS, copy the backup over `C:\mcrs\data\mcrs.db`, delete `mcrs.db-wal` and
`mcrs.db-shm` in `data` if they are there, start MCRS.

The export on the admin page "Import and export" (`.mcrs` file) is a different thing: it moves the
setup (menu, tables, settings, optionally the users) to another installation, without bills.

## 9. Updates

Update outside of service hours:

1. Close the MCRS window.
2. Double-click `update-mcrs.cmd` in the MCRS folder. It
   - looks for the newest release on GitHub (`update-mcrs.cmd --check` only tells you whether there
     is one),
   - backs up the database into `backups`,
   - downloads the release package and checks it against the published SHA-256 checksum,
   - installs it over the old files, keeping `mcrs.config.json`, `data`, `backups`, `certs` and
     `apps\server\.env`, and removes files the new release no longer has,
   - installs the dependencies (and builds the app again if you changed the list of modules),
   - and starts MCRS again.
3. Database changes happen by themselves at the first start of the new version.
4. Phones: reload the page. With the `pwa` module the settings section "App" offers the new version.
   A phone that still runs the old app sees the mismatch screen until it reloads.

If MCRS is still running (its port is in use, also with HTTPS), the update stops and says so;
nothing is changed. The same happens when the release's list of files names a file outside the
MCRS folder.

**Going back** to an older version: `update-mcrs.cmd --version v1.0.0`. This is safe as long as the
newer version did not change the database. If it did (the release notes say so), also restore the
backup the update made (section 8, "Restore").

**Without internet** on the PC: download `mcrs-vX.Y.Z.tar.gz` and `SHA256SUMS` of the release on
another machine, put both into one folder on the PC, and run
`update-mcrs.cmd --from C:\path\to\mcrs-vX.Y.Z.tar.gz`.

**A folder installed with Git** (MCRS 1.0.0 was installed that way) is not touched by the updater.
Update it with `git fetch --tags`, `git checkout vX.Y.Z`, `npm ci`, `npm run build`; or move to the
release package once: install it into a new folder as in section 1, copy `mcrs.config.json`, `data`
and `apps\server\.env` (if there is one) over from the old folder, start it, then remove the old
folder.

## Raspberry Pi (optional)

A Raspberry Pi 4 or 5 with Raspberry Pi OS (64-bit) works the same way:

```sh
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
mkdir ~/mcrs && cd ~/mcrs
curl -fsSL https://github.com/Philip44-0/mcrs/releases/download/vX.Y.Z/mcrs-vX.Y.Z.tar.gz | tar -xz --strip-components=1
npm ci --omit=dev
```

(Replace `X.Y.Z` with the newest version.) Updates: `sudo systemctl stop mcrs`, `./update-mcrs.sh`,
`sudo systemctl start mcrs`.

Run it as a service, `/etc/systemd/system/mcrs.service`:

```ini
[Unit]
Description=MCRS
After=network-online.target

[Service]
User=pi
WorkingDirectory=/home/pi/mcrs
ExecStart=/home/pi/mcrs/start-mcrs.sh
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

```sh
sudo systemctl enable --now mcrs
journalctl -u mcrs -f   # the log
```

The address: `hostname -I`. Nightly backup with `crontab -e`:
`30 23 * * * cd /home/pi/mcrs && npm run backup -- --keep 30`.
