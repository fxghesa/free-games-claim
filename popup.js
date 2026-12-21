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
    statusEl.textContent = 'Ready.';
    buttons.forEach((b) => { b.disabled = false; });
    return;
  }
  buttons.forEach((b) => { b.disabled = !!s.running; });
  statusEl.textContent = (s.lines || []).join('\n') || (s.running ? 'Running...' : 'Ready.');
  statusEl.scrollTop = statusEl.scrollHeight;

  // Auto mode: once the job is done (Done.), close this popup tab itself.
  if (autoMode && armed && !s.running && (s.lines || []).includes('Done.')) {
    armed = false;
    setTimeout(closeThisTab, 600);
  }
}

chrome.storage.local.get('fgc_status').then((r) => render(r.fgc_status));
chrome.storage.onChanged.addListener((changes) => {
  if (changes.fgc_status) render(changes.fgc_status.newValue);
});

function start(store) {
  statusEl.textContent = 'Starting...';
  chrome.runtime.sendMessage({ type: 'fgc-claim', store }, (res) => {
    if (autoMode && res && res.ok) armed = true;
    if (res && res.ok === false) {
      statusEl.textContent = res.reason === 'busy' ? 'A job is already running.' : 'Failed to start.';
    }
  });
}

buttons.forEach((b) => {
  b.addEventListener('click', () => start(b.dataset.store));
});

// Used to trigger from outside without a click: open popup.html?auto=epic|gog|steam|indiegala|all
if (autoMode) {
  setTimeout(() => start(autoParam), 300);
}

// ?closepopups=1 -> close all leftover popup.html tabs
if (new URLSearchParams(location.search).get('closepopups') === '1') {
  chrome.tabs.query({}, (list) => {
    const mine = chrome.runtime.getURL('popup.html');
    for (const t of list) {
      if (t.id != null && (t.url || '').startsWith(mine)) chrome.tabs.remove(t.id);
    }
  });
}

// ?reload=1 -> reload the extension (needed after manifest/background changes)
if (new URLSearchParams(location.search).get('reload') === '1') {
  setTimeout(() => chrome.runtime.reload(), 100);
}
