# Free Games Claim

Ekstensi Chrome/Chromium (MV3) untuk mengklaim game gratis di Epic Games Store, GOG, Steam, dan IndieGala dengan sekali klik. Popup punya 5 tombol: **Epic Games**, **GOG**, **Steam**, **IndieGala**, dan **Claim All**.

Semua aksi jalan di browser kamu sendiri pakai sesi login yang sudah ada. Ekstensi tidak menyimpan password, cookie, atau token, dan tidak menghubungi server lain selain domain toko dan API publiknya.

## Isi folder

- `manifest.json` — MV3. Permissions: `tabs`, `scripting`, `storage`. Host permissions dibatasi ke `store.epicgames.com`, `store-site-backend-static.ak.epicgames.com`, `www.gog.com`, `catalog.gog.com`, `store.steampowered.com`, `freebies.indiegala.com`, `www.indiegala.com`.
- `popup.html` + `popup.js` — 5 tombol dan area log status. Log diambil dari `chrome.storage.local` (`fgc_status`), jadi tetap kebaca walaupun popup ditutup lalu dibuka lagi.
- `background.js` — service worker. Ambil daftar kandidat dari API publik, buka tab tersembunyi per game, terus kirim perintah ke content script. Gagal di satu game tidak menghentikan yang lain.
- `claim-page.js` — content script yang dipasang di halaman toko. Berisi logika klik per toko dan diekspos ke `window.__fgc` supaya bisa dites di fixture.
- `test/fixture-*.html` — tiruan DOM untuk tiap toko buat ngetes logika `claim-page.js` tanpa jaringan.

## Cara kerja per toko

- **Epic**: ambil `freeGamesPromotions` API (`store-site-backend-static.ak.epicgames.com`), saring yang `promotionalOffers`-nya aktif. Tiap game dibuka di tab background di `store.epicgames.com/en-US/p/<slug>`, content script cari tombol `Get` lalu tombol konfirmasi `Place Order` di dialog. Kalau halaman sudah menunjukkan `In your library`, dianggap sudah punya.
- **Steam**: ambil hasil `search/results/?maxprice=free&specials=1&infinite=1`, saring diskon `-100%`. Tiap app dibuka di `store.steampowered.com/app/<id>/`, lalu form `freelicense/addfreelicense` di-submit pakai `fetch` dengan `credentials: 'include'`. Status dicek balik lewat `dynamicstore/userdata`: `already` kalau sudah punya, `claimed` kalau berhasil, `need-login` kalau POST dilempar ke halaman login, `submitted` cuma kalau kepemilikan belum bisa dipastikan. Background me-reload tab sekali lalu cek ulang.
- **GOG**: pakai `catalog.gog.com` untuk nyari giveaway aktif (harga normal > 0 dan final 0). Katalog free permanen (128 item non-demo) sengaja tidak diklaim massal. Alur `Add to cart` → `Go to checkout` → tombol bayar/konfirmasi diklik bertahap dengan heuristik teks.
- **IndieGala**: ambil daftar freebie dari `freebies.indiegala.com`, tiap game dibuka di tab, content script ambil `gala_page_id` + CSRF token dari halaman, lalu POST ke `/developers/ajax/add-to-library/<id>/<slug>/freebies` (same-origin, jadi cookie sesi ikut). Balasan `status: ok` jadi `claimed`, `added` jadi `already`, `login`/`auth` jadi `need-login`. Fallback: klik tombol `ADD TO LIBRARY`.
- **Claim All**: jalan berurutan Epic, GOG, Steam, IndieGala dalam satu job. Kalau masih ada job jalan, klik ditolak dengan pesan "Masih ada proses yang jalan."

## Pasang

1. Buka `chrome://extensions`.
2. Nyalakan **Developer mode**.
3. Klik **Load unpacked**, pilih folder hasil clone repo ini (`free-games-claim`).
4. Pastikan sudah login di toko yang mau dipakai di Chrome tersebut.
5. Klik ikon ekstensi, pilih **Epic Games**, **GOG**, **Steam**, **IndieGala**, atau **Claim All**.
6. Tab akan terbuka dan tertutup sendiri saat memproses. Buka popup lagi buat lihat log terakhir.
7. Setiap habis ubah file, klik tombol reload di kartu ekstensi di `chrome://extensions`.

## Batasan yang perlu diketahui

- Ini otomasi berbasis teks tombol di halaman toko. Kalau Epic/GOG/Steam mengubah DOM atau label, selector di `claim-page.js` bisa perlu disesuaikan. Logika baru dites terhadap fixture, belum terhadap sesi login sungguhan.
- Proses checkout GOG (cart → checkout → konfirmasi) adalah heuristik paling rapuh. Kalau berhenti di tengah, log bakal nunjukin status terakhir.
- CAPTCHA, verifikasi 2FA, atau halaman login yang muncul di tengah jalan tidak bisa dilewati otomatis; log akan menunjukkan `no-button` atau `no-form`.
- Tab diproses non-aktif satu per satu, jadi Claim All dengan banyak kandidat bisa butuh waktu.
- Tidak ada jadwal otomatis di ekstensi ini. Penjadwalan tetap dari cron di Pi yang sudah jalan.

## Trigger dari luar (tanpa klik)

- Buka `popup.html?auto=epic|gog|steam|indiegala|all` di tab Chrome, misalnya:
  `chromium --profile-directory="Profile 1" "chrome-extension://<id>/popup.html?auto=all"`
  Job langsung jalan tanpa klik.
- Setelah job selesai, tab itu menutup sendiri. Penandanya `fgc_last_closed` di `chrome.storage.local`.
- `popup.html?reload=1` reload ekstensi (habis ubah manifest/background), `popup.html?closepopups=1` menutup tab-tab popup yang nyangkut.
- `popup.html?auto=...` cuma dipakai untuk trigger otomatis; popup dari ikon tetap normal.
