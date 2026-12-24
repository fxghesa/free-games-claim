(() => {
  if (window.__fgc) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const w = (el.ownerDocument && el.ownerDocument.defaultView) || window;
    const st = w.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  }

  // Every same-origin document we can reach: the page itself plus same-origin iframes.
  function allDocs() {
    const docs = [document];
    const seen = new Set(docs);
    for (let i = 0; i < docs.length; i += 1) {
      let frames;
      try {
        frames = docs[i].querySelectorAll('iframe');
      } catch (e) {
        continue;
      }
      for (const f of frames) {
        let d = null;
        try {
          d = f.contentDocument;
        } catch (e) {
          d = null;
        }
        if (d && !seen.has(d)) {
          seen.add(d);
          docs.push(d);
        }
      }
    }
    return docs;
  }

  function findButtonIn(root, re) {
    const nodes = root.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]');
    for (const el of nodes) {
      if (!visible(el)) continue;
      const label = norm(el.innerText || el.value || el.getAttribute('aria-label') || '');
      if (label && re.test(label)) return el;
    }
    return null;
  }

  function findButton(re) {
    return findButtonIn(document, re);
  }

  function findButtonDeep(re) {
    for (const d of allDocs()) {
      const el = findButtonIn(d, re);
      if (el) return el;
    }
    return null;
  }

  function textDeep() {
    return allDocs().map((d) => (d.body ? d.body.innerText || '' : '')).join('\n');
  }

  // True when the page shows a visible "sign in / log in" control (i.e. we are logged out).
  function pageNeedsLogin() {
    const nodes = document.querySelectorAll('a, button, [role="button"], input[type="submit"]');
    for (const el of nodes) {
      if (!visible(el)) continue;
      const label = norm(el.innerText || el.value || el.getAttribute('aria-label') || '');
      if (/^(sign in|sign-in|log in|login|masuk|masuk ke akun)$/i.test(label)) {
        try {
          chrome.storage.local.set({
            fgc_debug: {
              loginMatch: {
                url: location.href.slice(0, 200),
                label: label.slice(0, 60),
                text: norm(document.body ? document.body.innerText : '').slice(0, 300),
              },
            },
          });
        } catch (e) { /* ignore */ }
        return true;
      }
    }
    return false;
  }

  // ---------- Epic ----------
  async function epicClaim() {
    // Epic's "continue as" account picker after a half-finished sign-in:
    // GET -> store redirects to /id/login/switch-account with one tile per saved account.
    // Click the tile only when there is exactly one (never guess between accounts).
    if (/\/id\/login\//i.test(location.pathname)) {
      let n = 0;
      for (let i = 0; i < 20; i += 1) {
        const tiles = [...document.querySelectorAll('[id^="account-"]')].filter(visible);
        n = tiles.length;
        if (n === 1) {
          tiles[0].click();
          try {
            chrome.storage.local.set({ fgc_debug: { epicTileClick: { n, href: location.href.slice(0, 160), at: Date.now() } } });
          } catch (e) { /* ignore */ }
          return { status: 'login-continue' };
        }
        if (n > 1) break;
        await sleep(500);
      }
      try {
        chrome.storage.local.set({
          fgc_debug: {
            authPage: {
              url: location.href.slice(0, 200),
              tiles: n,
              text: norm(document.body ? document.body.innerText : '').slice(0, 400),
            },
          },
        });
      } catch (e) { /* ignore */ }
      return { status: 'need-login' };
    }

    const doneRe = /thanks for your order|it['’]s all yours|has been added to your library|terima kasih atas pesanan/i;
    const body = textDeep();
    if (doneRe.test(body)) return { status: 'claimed' };
    if (/in your library|in library|dimiliki|di pustaka/i.test(body)) return { status: 'already' };
    if (pageNeedsLogin()) return { status: 'need-login' };

    const cta = findButton(/^(get|get for free|dapatkan|ambil|klaim|add to library)$/i);
    if (!cta) return { status: 'no-button' };
    cta.click();

    // Epic renders the checkout in a same-origin iframe (src contains /purchase or /checkout),
    // so look for buttons across the top document and its same-origin frames.
    const clicked = new Set();
    for (let i = 0; i < 50; i += 1) {
      await sleep(500);
      if (doneRe.test(textDeep())) return { status: 'claimed' };

      // After the confirmation, the main CTA turns into "In Library".
      if (findButtonDeep(/^(in library|in your library)$/i)) return { status: 'claimed' };

      // "Device not supported" modal -> Continue (safe to re-click whenever it shows)
      const cont = findButtonDeep(/^continue$/i);
      if (cont) {
        cont.click();
        await sleep(700);
        continue;
      }

      // Confirmation / consent labels. Click each label at most once: Epic keeps the
      // button in the DOM during the modal transition, and re-clicking can cancel the flow.
      const confirm = findButtonDeep(
        /^(place order|place your order|add to library|add to my library|i accept|i agree|confirm|konfirmasi)$/i
      );
      if (confirm) {
        const label = norm(confirm.innerText || confirm.value || '').toLowerCase();
        if (!clicked.has(label)) {
          clicked.add(label);
          confirm.click();
          await sleep(1200);
        }
      }
    }

    // Debug snapshot: visible buttons/text across all same-origin docs.
    try {
      const btns = [];
      for (const d of allDocs()) {
        for (const el of d.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]')) {
          if (!visible(el)) continue;
          const t = norm(el.innerText || el.value || el.getAttribute('aria-label') || '');
          if (t) btns.push(t.slice(0, 60));
        }
      }
      const dlg = document.querySelector('[role="dialog"], [aria-modal="true"]');
      chrome.storage.local.set({
        fgc_debug: {
          url: location.href.slice(0, 200),
          docs: allDocs().length,
          btns: [...new Set(btns)].slice(0, 50),
          dialog: dlg ? norm(dlg.innerText).slice(0, 400) : null,
          text: textDeep().replace(/\s+/g, ' ').slice(0, 500),
        },
      });
    } catch (e) { /* ignore */ }

    return { status: 'clicked' };
  }

  // ---------- Steam ----------
  async function steamOwned(appid, subid) {
    try {
      const url = 'https://store.steampowered.com/dynamicstore/userdata/?_=' + Date.now();
      const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) return null;
      const j = await res.json();
      const apps = (j.rgOwnedApps || []).map(String);
      const packs = (j.rgOwnedPackages || []).map(String);
      return {
        app: !!(appid && apps.includes(String(appid))),
        pkg: !!(subid && packs.includes(String(subid))),
      };
    } catch (e) {
      return null;
    }
  }

  async function steamClaim() {
    const m = location.pathname.match(/\/app\/(\d+)/);
    const appid = m ? m[1] : null;

    const forms = [...document.querySelectorAll('form')].filter((f) =>
      /freelicense\/addfreelicense/i.test(f.getAttribute('action') || '')
    );
    const form = forms[0] || null;
    let subid = null;
    if (form) {
      const fd = new FormData(form);
      subid = fd.get('subid');
    }

    const before = await steamOwned(appid, subid);
    if (before && (before.app || before.pkg)) return { status: 'already' };

    const body = document.body ? document.body.innerText || '' : '';
    if (/in your library|already in your library|sudah ada di pustaka|anda sudah memiliki/i.test(body)) {
      return { status: 'already' };
    }

    if (pageNeedsLogin()) return { status: 'need-login' };

    if (!form) {
      const add = findButton(/^(add to account|tambahkan ke akun)$/i);
      if (add) {
        add.click();
        return { status: 'clicked' };
      }
      return { status: 'no-form' };
    }

    const params = new URLSearchParams();
    for (const [k, v] of new FormData(form).entries()) params.append(k, v);
    const sessionId = params.get('sessionid') || '';
    try {
      // Steam's own "Add to Account" AJAX endpoint. Response JSON carries
      // purchasersultdetail: 9 = already owned, 24 = base game required,
      // and 401 when not logged in.
      const ajaxUrl = 'https://store.steampowered.com/freelicense/addfreelicense/' + encodeURIComponent(subid);
      const res = await fetch(ajaxUrl, {
        method: 'POST',
        credentials: 'include',
        headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ ajax: 'true', sessionid: sessionId }),
      });
      const txt = await res.text();
      let detail = null;
      try {
        const j = JSON.parse(txt);
        detail = j.purchaseresultdetail != null ? j.purchaseresultdetail : (j.purchasersultdetail != null ? j.purchasersultdetail : null);
      } catch (e) { detail = null; }
      if (detail === 9) return { status: 'already' };
      if (detail === 24) return { status: 'needs-base' };
      if (res.status === 401) return { status: 'need-login' };
      if (res.ok) {
        await sleep(1200);
        const after = await steamOwned(appid, subid);
        if (after && (after.app || after.pkg)) return { status: 'claimed' };
        return { status: 'submitted' };
      }
      try {
        chrome.storage.local.set({
          fgc_debug: { steam: true, appid, subid, status: res.status, body: txt.slice(0, 500) },
        });
      } catch (e) { /* ignore */ }
      return { status: 'http-' + res.status + (detail != null ? ':' + detail : '') };
    } catch (e) {
      return { status: 'error', error: String(e) };
    }
  }

  // ---------- GOG ----------
  async function gogClaim() {
    const body = document.body ? document.body.innerText || '' : '';

    // Checkout / payment page
    const pay = findButton(/^(pay for your order now|place order|place your order|confirm|konfirmasi|order now)$/i);
    if (pay) {
      pay.click();
      await sleep(1000);
      return { status: 'order-clicked' };
    }

    // Cart / review page
    const checkout = findButton(/^(go to checkout|checkout|check out now|proceed to checkout|lanjut ke pembayaran)$/i);
    if (checkout) {
      checkout.click();
      await sleep(800);
      return { status: 'to-checkout' };
    }

    // Product page
    if (/in your library|owned|in library/i.test(body)) return { status: 'already' };
    if (pageNeedsLogin()) return { status: 'need-login' };
    const add = findButton(/^(add to cart|add to library|claim|klaim|get it free|tambahkan ke keranjang)$/i);
    if (!add) return { status: 'no-button' };
    add.click();
    await sleep(1200);
    const go = findButton(/^(go to checkout|go to cart|lihat keranjang)$/i);
    if (go) {
      go.click();
      return { status: 'to-checkout' };
    }
    return { status: 'added-to-cart' };
  }

  // ---------- IndieGala ----------
  async function indiegalaClaim() {
    const htmlText = document.documentElement ? document.documentElement.innerHTML : '';
    const idM = htmlText.match(/dataToSend\.(?:gala_page_)?id\s*=\s*'([^']+)'/);
    const csrfM = htmlText.match(/<input name="csrfmiddlewaretoken"[^>]*value="([^"]+)"/);
    const slug = location.pathname.replace(/\//g, '');
    if (!idM || !csrfM || !slug) return { status: 'no-id' };

    try {
      const url = location.origin + '/developers/ajax/add-to-library/'
        + encodeURIComponent(idM[1]) + '/' + encodeURIComponent(slug) + '/freebies';
      const res = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'content-type': 'application/json',
          'X-CSRFToken': csrfM[1],
          'X-CSRF-Token': csrfM[1],
        },
      });
      if (res.ok) {
        let j = null;
        try { j = await res.json(); } catch (e) { j = null; }
        const st = j && j.status;
        if (st === 'ok') return { status: 'claimed' };
        if (st === 'added') return { status: 'already' };
        if (st === 'login' || st === 'auth') return { status: 'need-login' };
        if (st) return { status: 'status:' + st };
      }
    } catch (e) { /* fall through to click fallback */ }

    if (/loginRedirect/i.test(htmlText)) return { status: 'need-login' };
    const btn = findButton(/^add to library$/i);
    if (btn) {
      btn.click();
      await sleep(1500);
      return { status: 'clicked' };
    }
    return { status: 'failed' };
  }

  window.__fgc = { epicClaim, steamClaim, gogClaim, indiegalaClaim };

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || msg.type !== 'fgc') return;
      const fn = msg.store === 'epic' ? epicClaim
        : msg.store === 'steam' ? steamClaim
        : msg.store === 'gog' ? gogClaim
        : msg.store === 'indiegala' ? indiegalaClaim
        : null;
      if (!fn) {
        sendResponse({ status: 'unknown-store' });
        return;
      }
      fn().then(sendResponse).catch((e) => sendResponse({ status: 'error', error: String(e) }));
      return true;
    });
  }
})();
