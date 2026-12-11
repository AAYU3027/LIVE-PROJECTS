const destination = document.getElementById('open').href;
const launching = new URLSearchParams(location.search).has('launch') ||
  (location.hash !== '#install' && (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true));
if (launching && navigator.onLine) location.replace(destination);
if (!navigator.onLine) {
  const status = document.querySelector('#status');
  status.textContent = 'You’re offline. Reconnect to open downloads.';
  status.hidden = false;
  window.addEventListener('online', () => {
    status.hidden = true;
    if (launching) location.replace(destination);
  }, { once: true });
}

const installMenu = 'Open the browser menu and choose Install Aayu Screen or Install page as app, if available.';
const guides = {
  ios: ['Open this page in Safari.', 'Tap Share, then Add to Home Screen.', 'Enable Open as Web App if shown, then tap Add.'],
  android: ['Open this page in Chrome.', 'Tap the browser menu, then Add to home screen or Install app.', 'Confirm to add Aayu Screen.'],
  windows: ['Open this page in Edge or Chrome.', installMenu, 'Confirm to add Aayu Screen to your apps.'],
  mac: ['Open this page in Safari on macOS Sonoma or later.', 'Choose File, then Add to Dock. On earlier systems, use Chrome’s install menu or bookmark Downloads.', 'Select Add to finish.'],
  linux: ['Open this page in Chrome or Chromium.', installMenu, 'If installation is unavailable, bookmark the Open downloads link.'],
  chrome: ['Open this page in Chrome.', installMenu, 'Confirm to add Aayu Screen to the launcher.'],
  other: ['Open the downloads link in your web browser.', 'Bookmark that page for direct access next time.']
};
const ua = navigator.userAgent;
const device = document.querySelector('#device');
device.value = /iPad|iPhone|iPod/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1) ? 'ios' :
  /Android/.test(ua) ? 'android' : /CrOS/.test(ua) ? 'chrome' : /Windows/.test(ua) ? 'windows' :
  /Mac/.test(ua) ? 'mac' : /Linux/.test(ua) ? 'linux' : 'other';
function showGuide() {
  document.querySelector('#steps').replaceChildren(...guides[device.value].map(text => {
    const step = document.createElement('li');
    step.textContent = text;
    return step;
  }));
}
device.addEventListener('change', showGuide);
showGuide();
const button = document.querySelector('#native');
let promptEvent;
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  promptEvent = event;
  button.hidden = false;
});
button.addEventListener('click', async () => {
  const event = promptEvent;
  if (!event) return;
  promptEvent = null;
  button.hidden = true;
  await event.prompt();
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
