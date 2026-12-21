(() => {
  if (window.__fgc) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function visible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  }

  function findButton(re) {
    const nodes = document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]');
    for (const el of nodes) {
      if (!visible(el)) continue;
      const label = norm(el.innerText || el.value || el.getAttribute('aria-label') || '');
      if (label && re.test(label)) return el;
    }
    return null;
  }

  // True when the page shows a visible "sign in / log in" control (i.e. we are logged out).
  function pageNeedsLogin() {
    const nodes = document.querySelectorAll('a, button, [role="button"], input[type="submit"]');
    for (const el of nodes) {
      if (!visible(el)) continue;
      const label = norm(el.innerText || el.value || el.getAttribute('aria-label') || '');
      if (/^(sign in|sign-in|log in|login|masuk|masuk ke akun)$/i.test(label)) return true;
    }
    return false;
  }

  // ---------- Epic ----------
  async function epicClaim() {
    const body = document.body ? document.body.innerText || '' : '';
    if (/in your library|in library|dimiliki|di pustaka/i.test(body)) return { status: 'already' };
    if (pageNeedsLogin()) return { status: 'need-login' };

    const cta = findButton(/^(get|get for free|dapatkan|ambil|klaim|add to library)$/i);
    if (!cta) return { status: 'no-button' };
    cta.click();

    for (let i = 0; i < 20; i += 1) {
      await sleep(400);
      const confirm = findButton(/^(place order|place your order|pesan sekarang|pesan|konfirmasi|confirm|checkout)$/i);
      if (confirm) {
        confirm.click();
        await sleep(800);
        return { status: 'confirmed' };
      }
    }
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
    try {
      // NB: form.action is shadowed by <input name="action"> on Steam pages;
      // read the attribute directly and resolve it.
      const actionAttr = form.getAttribute('action') || '';
      const actionUrl = new URL(actionAttr, location.href).toString();
      const res = await fetch(actionUrl, {
        method: 'POST',
        body: params,
        credentials: 'include',
        redirect: 'follow',
      });
      if (!res.ok) return { status: 'http-' + res.status };
      if (/\/login\b/i.test(res.url || '')) return { status: 'need-login' };
      await sleep(1200);
      const after = await steamOwned(appid, subid);
      if (after && (after.app || after.pkg)) return { status: 'claimed' };
      return { status: 'submitted' };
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
