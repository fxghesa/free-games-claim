const statusEl = document.getElementById('status');
const buttons = [...document.querySelectorAll('button[data-store]')];

const autoParam = new URLSearchParams(location.search).get('auto');
const autoMode = !!(autoParam && ['epic', 'gog', 'steam', 'indiegala', 'all'].includes(autoParam));
let armed = false;

function closeThisTab() {
  chrome.storage.local.set({ fgc_last_closed: Date.now() });
  try {
    chrome.tabs.getCurrent((tab) => {
      if (tab && tab.id != null) chrome.tabs.remove(tab.id);
      else window.close();
    });
  } catch (e) {
    window.close();
  }
}

function render(s) {
  if (!s) {
    statusEl.textContent = 'Siap.';
    buttons.forEach((b) => { b.disabled = false; });
    return;
  }
  buttons.forEach((b) => { b.disabled = !!s.running; });
  statusEl.textContent = (s.lines || []).join('\n') || (s.running ? 'Jalan...' : 'Siap.');
  statusEl.scrollTop = statusEl.scrollHeight;

  // Mode auto: setelah job kelar (Selesai.), tutup tab popup ini sendiri.
  if (autoMode && armed && !s.running && (s.lines || []).includes('Selesai.')) {
    armed = false;
    setTimeout(closeThisTab, 600);
  }
}

chrome.storage.local.get('fgc_status').then((r) => render(r.fgc_status));
chrome.storage.onChanged.addListener((changes) => {
  if (changes.fgc_status) render(changes.fgc_status.newValue);
});

function start(store) {
  statusEl.textContent = 'Mulai...';
  chrome.runtime.sendMessage({ type: 'fgc-claim', store }, (res) => {
    if (autoMode && res && res.ok) armed = true;
    if (res && res.ok === false) {
      statusEl.textContent = res.reason === 'busy' ? 'Masih ada proses yang jalan.' : 'Gagal mulai.';
    }
  });
}

buttons.forEach((b) => {
  b.addEventListener('click', () => start(b.dataset.store));
});

// Dipakai untuk memicu dari luar tanpa klik: buka popup.html?auto=epic|gog|steam|indiegala|all
if (autoMode) {
  setTimeout(() => start(autoParam), 300);
}

// ?closepopups=1 -> tutup semua tab popup.html (bersih-bersih tab lama)
if (new URLSearchParams(location.search).get('closepopups') === '1') {
  chrome.tabs.query({}, (list) => {
    const mine = chrome.runtime.getURL('popup.html');
    for (const t of list) {
      if (t.id != null && (t.url || '').startsWith(mine)) chrome.tabs.remove(t.id);
    }
  });
}

// ?reload=1 -> reload ekstensi (perlu setelah manifest/background berubah)
if (new URLSearchParams(location.search).get('reload') === '1') {
  setTimeout(() => chrome.runtime.reload(), 100);
}
