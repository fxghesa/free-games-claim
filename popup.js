const statusEl = document.getElementById('status');
const buttons = [...document.querySelectorAll('button[data-store]')];

function render(s) {
  if (!s) {
    statusEl.textContent = 'Siap.';
    buttons.forEach((b) => { b.disabled = false; });
    return;
  }
  buttons.forEach((b) => { b.disabled = !!s.running; });
  statusEl.textContent = (s.lines || []).join('\n') || (s.running ? 'Jalan...' : 'Siap.');
  statusEl.scrollTop = statusEl.scrollHeight;
}

chrome.storage.local.get('fgc_status').then((r) => render(r.fgc_status));
chrome.storage.onChanged.addListener((changes) => {
  if (changes.fgc_status) render(changes.fgc_status.newValue);
});

buttons.forEach((b) => {
  b.addEventListener('click', () => {
    statusEl.textContent = 'Mulai...';
    chrome.runtime.sendMessage({ type: 'fgc-claim', store: b.dataset.store }, (res) => {
      if (res && res.ok === false) {
        statusEl.textContent = res.reason === 'busy' ? 'Masih ada proses yang jalan.' : 'Gagal mulai.';
      }
    });
  });
});
