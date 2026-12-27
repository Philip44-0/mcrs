# pwa

Makes MCRS an installable app whose files stay on the device (spec 13.8). Client only.

## What it does

- **Install:** adds the web manifest (`/pwa/manifest.webmanifest`), icons and the theme colour to the
  page. Phones offer "Add to home screen"; where the browser allows it, the settings section has an
  **Install as app** button.
- **App files:** registers the Angular service worker (`ngsw-worker.js`). It keeps the app's scripts,
  styles and page on the device, so the app starts fast and also when the connection is weak. Requests
  to `/api` always go to the server; nothing of the data is cached.
- **Settings section "App"** (every user, this device): the status, **Check for updates**, and
  **reload** when a new version is ready.
- **Capability `service-worker@1`** (in `module.json`, no contract): tells the server that the
  client registers a service worker, so the handshake answers `serviceWorker: true`. Another module
  that registers a worker can declare it instead; only one module can.

| Status        | Meaning                                                              |
| ------------- | -------------------------------------------------------------------- |
| Ready         | A service worker is active for this page.                            |
| Getting ready | Registered a moment ago, or the browser refused it.                  |
| Not active    | A development build (`ng serve`): no service worker.                 |
| Not available | Plain HTTP (only HTTPS and `localhost` allow it), or an old browser. |

## Needs HTTPS

Browsers allow service workers and installing only on HTTPS or `localhost`. On a phone in the local
network, `http://192.168.…` shows "Not available". The HTTPS options are a guide of their own (#77).

## Files

- `public/manifest.webmanifest` and `public/icons/` (192, 512 and a maskable 512): copied by
  `tools/gen-client-modules.mjs` and served at `/pwa/`.
- The service worker's configuration is `apps/client/ngsw-config.json` (it belongs to the build):
  production builds always contain `ngsw-worker.js` and `ngsw.json`. Without this module nothing
  registers them and the page has no manifest.

## Offline queue

The feature `pwa.offlineQueue` (default on, spec 11.7) switches it off: an order without an answer then
stays on the bill with **Send again**. Orders that wait already still go out.

When an order gets no answer (no connection, server down), it waits on the phone (IndexedDB) and is
sent again by itself, with the same order id, so it is stored once:

- as soon as the phone is back online, when the app is opened again, and every few seconds (5 s,
  doubling up to once a minute);
- the top bar shows **⟳ n** (how many wait); a tap sends now;
- the bill says the order goes out by itself. When the server accepts it, the lines move to "sent";
  when it refuses (for example sold out), the lines stay and the bill says why.

This works without HTTPS. Other modules use it through `REQUEST_QUEUE` from `@mcrs/core-client`.

## Removing the module

Take `pwa` out of `mcrs.config.json`, restart and build the client again. Phones that still hold the
old service worker clean up by themselves on their next start: the handshake says no module provides
`service-worker@1`, so the core unregisters the worker, deletes its caches (`ngsw:…`) and loads the
page once more from the network. Orders still waiting in the offline queue stay in IndexedDB but are no longer sent
(without the module there is no queue); send them before removing it.
