# Free Games Claim

Chrome/Chromium (MV3) extension to claim free games on Epic Games Store, GOG, Steam, and IndieGala with one click. The popup has 5 buttons: **Epic Games**, **GOG**, **Steam**, **IndieGala**, and **Claim All**.

Everything runs in your own browser using your existing login sessions. The extension stores no password, cookie, or token, and contacts no server other than the store domains and their public APIs.

## Contents

- `manifest.json` — MV3. Permissions: `tabs`, `scripting`, `storage`. Host permissions are limited to `store.epicgames.com`, `store-site-backend-static.ak.epicgames.com`, `www.gog.com`, `catalog.gog.com`, `store.steampowered.com`, `freebies.indiegala.com`, `www.indiegala.com`.
- `popup.html` + `popup.js` — 5 buttons and a status log area. The log is read from `chrome.storage.local` (`fgc_status`), so it is still there after the popup is closed and reopened.
- `background.js` — service worker. Fetches candidate lists from the public APIs, opens a hidden tab per game, then messages the content script. A failure on one game does not stop the rest.
- `claim-page.js` — content script injected into the store pages. Holds the per-store click logic and is exposed on `window.__fgc` so it can be tested against fixtures.
- `test/fixture-*.html` — DOM mocks for each store to test `claim-page.js` logic without network access.

## Per-store mechanics

- **Epic**: reads the `freeGamesPromotions` API (`store-site-backend-static.ak.epicgames.com`) and keeps entries with an active `promotionalOffers`. Each game is opened in a background tab at `store.epicgames.com/en-US/p/<slug>`; the content script looks for the `Get` button, then follows the checkout which Epic renders in a same-origin iframe: it clicks `Place Order` / `Add to Library`, answers `Continue` on the "device not supported" modal and `I accept` for EU consent dialogs (each label at most once), and treats the `In Library` CTA or a "Thanks for your order"-style message as success. If the page already shows `In your library`, the game is treated as owned.
- **Steam**: reads `search/results/?maxprice=free&specials=1&infinite=1` and keeps rows with a `-100%` discount. Each app is opened at `store.steampowered.com/app/<id>/`, then Steam's own AJAX claim endpoint is called with the page's session id: `POST /freelicense/addfreelicense/<subid>` with `ajax=true&sessionid=...`. Response `purchaseresultdetail` codes: `9` = already owned, `24` = base game required, `401` = not logged in. Statuses: `already`, `claimed`, `needs-base` (DLC whose base game you do not own; Steam refuses it), `need-login`, `submitted` only when ownership could not be confirmed. The background reloads the tab once and re-checks.
- **GOG**: uses `catalog.gog.com` to find active giveaways (base price > 0 and final 0). Permanent free catalog items (128 non-demo entries) are intentionally not mass-claimed. The `Add to cart` → `Go to checkout` → pay/confirm click path is a text-based heuristic.
- **IndieGala**: reads the freebie list from `freebies.indiegala.com`, opens each game in a tab; the content script grabs `gala_page_id` + CSRF token from the page and POSTs to `/developers/ajax/add-to-library/<id>/<slug>/freebies` (same-origin, so the session cookie is sent). Response `status: ok` maps to `claimed`, `added` to `already`, `login`/`auth` to `need-login`. Fallback: click the `ADD TO LIBRARY` button.
- **Claim All**: runs Epic, GOG, Steam, IndieGala in order within one job. While a job is running, new clicks are rejected with "A job is already running."

## Install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked** and pick the cloned repo folder (`free-games-claim`).
4. Make sure you are logged in to the stores you want to use in that Chrome profile.
5. Click the extension icon, then choose **Epic Games**, **GOG**, **Steam**, **IndieGala**, or **Claim All**.
6. Tabs open and close themselves while processing. Reopen the popup to see the latest log.
7. After editing any file, click the reload button on the extension card in `chrome://extensions`.

## Known limitations

- If a store is not logged in (the page shows a visible `Sign in` / `Log in` control), the claim stops with `need-login` and the log prints `WARNING: <Store>: not logged in. Sign in in this browser, then run again.` The remaining items for that store are skipped until you sign in.
- This is text-based automation on the store pages. If Epic/GOG/Steam change their DOM or labels, the selectors in `claim-page.js` may need adjusting.
- The GOG checkout flow (cart → checkout → confirm) is the most fragile heuristic. If it stops halfway, the log shows the last status.
- CAPTCHA, 2FA prompts, or login pages appearing mid-flow cannot be bypassed automatically; the log will show `no-button` or `no-form`.
- Tabs are processed one at a time in the background, so Claim All with many candidates can take a while.
- The extension has no built-in scheduling. An external cron can call the auto trigger URL (see below).

## External trigger (no click)

- Open `popup.html?auto=epic|gog|steam|indiegala|all` in a Chrome tab, for example:
  `chromium --profile-directory="Profile 1" "chrome-extension://<id>/popup.html?auto=all"`
  The job starts without any clicks.
- When the job finishes, that tab closes itself. The marker for this is `fgc_last_closed` in `chrome.storage.local`.
- The last job also writes a structured summary to `chrome.storage.local` key `fgc_result`: `{ finishedAt, store, results: [{ store, title, status }] }`. An external scheduler can read it and retry a store next time when a status is not `claimed`, `already`, or `needs-base`.
- `popup.html?reload=1` reloads the extension (after changing manifest/background); `popup.html?closepopups=1` closes leftover popup tabs.
- `popup.html?auto=...` is only for automated triggering; the popup opened from the toolbar icon behaves normally.
