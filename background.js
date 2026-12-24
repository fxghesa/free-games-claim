const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const STATUS_KEY = 'fgc_status';

let job = { running: false, lines: [] };

function snapshot() {
  return { running: job.running, lines: job.lines.slice(-100) };
}

function save() {
  chrome.storage.local.set({ [STATUS_KEY]: snapshot() });
}

function log(line) {
  job.lines.push(line);
  job.lines = job.lines.slice(-100);
  save();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'fgc-claim') {
    if (job.running) {
      sendResponse({ ok: false, reason: 'busy' });
      return;
    }
    runJob(msg.store).catch((e) => log('Fatal: ' + (e && e.message ? e.message : e)));
    sendResponse({ ok: true });
  }
  return false;
});

async function runJob(store) {
  job = { running: true, lines: [], store };
  save();
  log('Starting: ' + store);
  try {
    const targets = store === 'all' ? ['epic', 'gog', 'steam', 'indiegala'] : [store];
    for (const t of targets) {
      try {
        if (t === 'epic') await claimEpicStore();
        else if (t === 'gog') await claimGogStore();
        else if (t === 'steam') await claimSteamStore();
        else if (t === 'indiegala') await claimIndiegalaStore();
      } catch (e) {
        log(t + ': error ' + (e && e.message ? e.message : e));
      }
    }
  } finally {
    job.running = false;
    save();
    log('Done.');
    try {
      const results = [];
      for (const line of job.lines) {
        const m = /^(Epic|Steam|GOG|IndieGala): ([\s\S]+?) -> ([A-Za-z0-9:_-]+)\s*$/.exec(line);
        if (m) {
          results.push({
            store: m[1].toLowerCase(),
            title: m[2].replace(/\s+/g, ' ').trim(),
            status: m[3],
          });
        }
      }
      chrome.storage.local.set({ fgc_result: { finishedAt: Date.now(), store: job.store, results } });
    } catch (e) { /* ignore */ }
  }
}

// ---------- helpers ----------

async function waitTabComplete(tabId, timeout = 45000) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve(val);
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish(true);
    };
    const timer = setTimeout(() => finish(false), timeout);
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId).then((tab) => {
      if (tab && tab.status === 'complete') finish(true);
    }).catch(() => {});
  });
}

async function sendToTab(tabId, msg, tries = 24) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await chrome.tabs.sendMessage(tabId, msg);
      if (res) return res;
    } catch (e) { /* content script not ready yet */ }
    await sleep(500);
  }
  return null;
}

async function withTab(url, fn) {
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitTabComplete(tab.id, 45000);
    await sleep(1500);
    return await fn(tab.id);
  } finally {
    try { await chrome.tabs.remove(tab.id); } catch (e) {}
  }
}

function pickEpicSlug(e) {
  let s = e.productSlug;
  if (Array.isArray(s)) s = s[0];
  if (typeof s === 'string' && s && s !== '[]') return s;
  const maps = ((e.catalogNs || {}).mappings) || [];
  const withSlug = maps.find((m) => m && m.pageSlug);
  if (withSlug) return withSlug.pageSlug;
  if (e.urlSlug) return e.urlSlug;
  return null;
}

// ---------- Epic ----------

async function claimEpicStore() {
  log('Epic: fetching free games...');
  const res = await fetch(
    'https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions?locale=en-US&country=ID&allowCountries=ID&_=' + Date.now(),
    { cache: 'no-store' }
  );
  const j = await res.json();
  const els = (((j.data || {}).Catalog || {}).searchStore || {}).elements || [];
  const free = els.filter((e) => ((e.promotions || {}).promotionalOffers || []).length > 0);
  if (!free.length) {
    log('Epic: no active free games.');
    return;
  }
  for (const e of free) {
    const slug = pickEpicSlug(e);
    if (!slug) {
      log('Epic: skipping ' + (e.title || '?') + ' (empty slug)');
      continue;
    }
    const url = 'https://store.epicgames.com/en-US/p/' + slug;
    const out = await withTab(url, async (tabId) => {
      for (let round = 0; round < 3; round += 1) {
        const r = await sendToTab(tabId, { type: 'fgc', store: 'epic' });
        if (r && r.status === 'login-continue') {
          log('Epic: picking the saved account on the sign-in page...');
          await sleep(8000);
          try {
            const t = await chrome.tabs.get(tabId);
            chrome.storage.local.set({ fgc_debug: { epicAfterPick: { url: (t.url || '').slice(0, 200), status: t.status } } });
          } catch (e) { /* ignore */ }
          continue;
        }
        if (r) return r;
        try {
          const t = await chrome.tabs.get(tabId);
          chrome.storage.local.set({
            fgc_debug: {
              epicNoResponse: {
                url: (t.url || '').slice(0, 200),
                pendingUrl: (t.pendingUrl || '').slice(0, 200),
                title: (t.title || '').slice(0, 120),
                status: t.status,
              },
            },
          });
          if (/\/id\/login/i.test(t.url || '')) {
            try {
              const [res] = await chrome.scripting.executeScript({
                target: { tabId },
                func: () => ({
                  url: location.href.slice(0, 200),
                  tiles: document.querySelectorAll('[id^="account-"]').length,
                  hasFgc: !!(window.__fgc),
                  text: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').slice(0, 400),
                }),
              });
              chrome.storage.local.set({ fgc_debug: { authPage2: res && res.result } });
            } catch (e) {
              chrome.storage.local.set({ fgc_debug: { authPage2err: String(e) } });
            }
            return { status: 'need-login' };
          }
        } catch (e) { /* ignore */ }
        return null;
      }
      return { status: 'need-login' };
    });
    log('Epic: ' + (e.title || slug) + ' -> ' + ((out && out.status) || 'no-response'));
    if (out && out.status === 'need-login') {
      log('WARNING: Epic: not logged in. Sign in in this browser, then run again.');
      return;
    }
  }
}

// ---------- Steam ----------

function parseSteamResults(html) {
  const out = [];
  const rowRe = /<a[^>]*data-ds-appid="(\d+)"[^>]*>([\s\S]*?)<\/a>/g;
  let m;
  while ((m = rowRe.exec(html))) {
    const id = m[1];
    const inner = m[2];
    const disc = /class="discount_pct"[^>]*>\s*(-?\d+)\s*%/.exec(inner);
    if (!disc || disc[1] !== '-100') continue;
    const t = /class="title"[^>]*>([^<]+)</.exec(inner);
    out.push({ id, title: t ? t[1] : id });
  }
  return out;
}

async function claimSteamStore() {
  log('Steam: looking for free-to-keep (-100%)...');
  const res = await fetch(
    'https://store.steampowered.com/search/results/?query&start=0&count=50&maxprice=free&specials=1&infinite=1&cc=ID&l=indonesian&_=' + Date.now(),
    { cache: 'no-store' }
  );
  const j = await res.json();
  const items = parseSteamResults(j.results_html || '');
  if (!items.length) {
    log('Steam: no active free-to-keep.');
    return;
  }
  for (const it of items) {
    const url = 'https://store.steampowered.com/app/' + it.id + '/';
    const out = await withTab(url, async (tabId) => {
      const r = await sendToTab(tabId, { type: 'fgc', store: 'steam' });
      if (r && (r.status === 'submitted' || r.status === 'clicked')) {
        await sleep(1200);
        await reloadAndWait(tabId, 25000);
        await sleep(1200);
        const r2 = await sendToTab(tabId, { type: 'fgc', store: 'steam' });
        if (r2 && r2.status === 'already') return { status: 'claimed' };
        return r2 || r;
      }
      return r;
    });
    log('Steam: ' + it.title + ' -> ' + ((out && out.status) || 'no-response'));
    if (out && out.status === 'needs-base') {
      log('Steam: ' + it.title + ' requires its base game (not owned); skipped.');
    }
    if (out && out.status === 'need-login') {
      log('WARNING: Steam: not logged in. Sign in in this browser, then run again.');
      return;
    }
  }
}

async function reloadAndWait(tabId, timeout = 25000) {
  // Wait until the tab goes to loading (new doc) and back to complete.
  const started = Date.now();
  try {
    await chrome.tabs.reload(tabId);
  } catch (e) {
    return false;
  }
  let sawLoading = false;
  while (Date.now() - started < timeout) {
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch (e) {
      return false;
    }
    if (tab.status === 'loading') sawLoading = true;
    if (tab.status === 'complete' && sawLoading) return true;
    await sleep(300);
  }
  return false;
}

// ---------- GOG ----------

async function gogGiveaways() {
  const out = [];
  let page = 1;
  while (page <= 12) {
    const qs = new URLSearchParams({
      limit: '48',
      price: 'between:0,0',
      order: 'desc:trending',
      productType: 'in:game',
      page: String(page),
      countryCode: 'ID',
      locale: 'en-US',
      currencyCode: 'USD',
    });
    const r = await fetch('https://catalog.gog.com/v1/catalog?' + qs.toString() + '&_=' + Date.now(), { cache: 'no-store' });
    const j = await r.json();
    for (const p of j.products || []) {
      const pr = p.price || {};
      const base = parseFloat(((pr.baseMoney || {}).amount) || pr.base || '0') || 0;
      const final = parseFloat(((pr.finalMoney || {}).amount) || pr.final || '0') || 0;
      const title = String(p.title || '').toLowerCase();
      if (title.includes('demo')) continue;
      if (base > 0 && final === 0) out.push({ slug: p.slug, title: p.title });
    }
    if (page >= (j.pages || 1)) break;
    page += 1;
  }
  return out;
}

async function claimGogStore() {
  log('GOG: checking giveaways (100% off)...');
  const items = await gogGiveaways();
  if (!items.length) {
    log('GOG: no active giveaways (permanent free catalog is not mass-claimed).');
    return;
  }
  for (const it of items) {
    const out = await withTab('https://www.gog.com/en/game/' + it.slug, async (tabId) => {
      return await sendToTab(tabId, { type: 'fgc', store: 'gog' });
    });
    log('GOG: ' + it.title + ' -> ' + ((out && out.status) || 'no-response'));
    if (out && out.status === 'need-login') {
      log('WARNING: GOG: not logged in. Sign in in this browser, then run again.');
      return;
    }
  }
}

// ---------- IndieGala ----------

const IG_FREEBIES_URL = 'https://freebies.indiegala.com/';

function parseIndiegalaList(html) {
  const out = [];
  const parts = String(html || '').split('products-col-inner');
  const uuidRe = /products\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//;
  for (let i = 1; i < parts.length; i += 1) {
    const blk = parts[i].slice(0, 3000);
    const hrefM = blk.match(/href="(https:\/\/freebies\.indiegala\.com\/[^"#?]+)"/);
    const idM = blk.match(uuidRe);
    if (!hrefM || !idM) continue;
    const url = hrefM[1].replace(/\/$/, '');
    const slug = url.split('/').pop();
    const titleM = blk.match(/class="left product-title"[^>]*>([^<]+)</);
    out.push({ id: idM[1], slug, title: (titleM ? titleM[1] : slug).trim(), url });
  }
  const seen = new Set();
  return out.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}

async function indiegalaItems() {
  const r = await fetch(IG_FREEBIES_URL + '?_=' + Date.now(), { credentials: 'include', cache: 'no-store' });
  const html = await r.text();
  return parseIndiegalaList(html);
}

async function claimIndiegalaStore() {
  log('IndieGala: fetching freebies...');
  const items = await indiegalaItems();
  if (!items.length) {
    log('IndieGala: no active freebies.');
    return;
  }
  for (const it of items) {
    const out = await withTab(it.url, async (tabId) => {
      return await sendToTab(tabId, { type: 'fgc', store: 'indiegala' });
    });
    log('IndieGala: ' + it.title + ' -> ' + ((out && out.status) || 'no-response'));
    if (out && out.status === 'need-login') {
      log('WARNING: IndieGala: not logged in. Sign in in this browser, then run again.');
      return;
    }
  }
}
