// Mobile viewport check using headless Chrome via CDP (no extra npm packages).
// Usage: node tests/mobile-check.js [baseUrl]
// Requires local Google Chrome. Checks 390x844 and 360x740 viewports for
// horizontal overflow, off-screen elements, broken images and small touch targets.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const BASE = process.argv[2] || process.env.BASE_URL || 'http://localhost:3000';
const PORT = 9229;
const CHROME = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
].find(p => fs.existsSync(p));

if (!CHROME) {
  console.error('Chrome not found; skipping mobile viewport check.');
  process.exit(2);
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'menoza-cdp-'));
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, 'about:blank'
], { stdio: 'ignore' });

const sleep = ms => new Promise(r => setTimeout(r, ms));
const get = url => fetch(url).then(r => r.json());

async function connect() {
  for (let i = 0; i < 40; i++) {
    try {
      const targets = await get(`http://127.0.0.1:${PORT}/json/list`);
      const page = targets.find(t => t.type === 'page');
      if (!page) throw new Error('No Chrome page target');
      const socket = new WebSocket(page.webSocketDebuggerUrl);
      await new Promise((resolve, reject) => {
        socket.addEventListener('open', resolve, { once: true });
        socket.addEventListener('error', reject, { once: true });
      });
      return socket;
    } catch { await sleep(150); }
  }
  throw new Error('Chrome DevTools did not start');
}

function cdp(ws) {
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener('message', ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    } else if (m.method) events.push(m);
  });
  return (method, params = {}) => new Promise((resolve, reject) => {
    const n = ++id;
    pending.set(n, { resolve, reject });
    ws.send(JSON.stringify({ id: n, method, params }));
  });
}

async function audit(ws, send, url, width, height) {
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 2, mobile: true
  });
  await send('Page.navigate', { url });
  await sleep(1200);
  // Scroll through the page to trigger lazy-loaded images.
  for (let y = 0; y < 5000; y += 500) {
    await send('Runtime.evaluate', { expression: `window.scrollTo(0, ${y})` });
    await sleep(90);
  }
  await send('Runtime.evaluate', { expression: 'window.scrollTo(0, 0)' });
  await sleep(150);

  const script = `(() => {
    const vw = innerWidth;
    const overflowing = Array.from(document.querySelectorAll('body *'))
      .filter(el => {
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden' || s.position === 'fixed') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && (r.right > vw + 2 || r.left < -2);
      })
      .slice(0, 6)
      .map(el => el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0]);
    const smallTargets = Array.from(document.querySelectorAll('button, a, input'))
      .filter(el => {
        const s = getComputedStyle(el);
        if (s.display === 'none' || s.visibility === 'hidden') return false;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && (r.height < 32 || r.width < 32);
      })
      .slice(0, 6)
      .map(el => el.tagName.toLowerCase() + '.' + (el.className || '').toString().split(' ')[0] + '(' + Math.round(el.getBoundingClientRect().height) + 'px)');
    return {
      title: document.title,
      viewport: vw + 'x' + innerHeight,
      horizontalOverflow: document.documentElement.scrollWidth > vw + 1,
      scrollWidth: document.documentElement.scrollWidth,
      overflowing,
      smallTargets,
      images: document.images.length,
      brokenImages: Array.from(document.images).filter(i => !i.complete || i.naturalWidth === 0).map(i => i.src),
      font: getComputedStyle(document.body).fontFamily.split(',')[0]
    };
  })()`;
  const r = await send('Runtime.evaluate', { expression: script, returnByValue: true });
  return r.result.value;
}

(async () => {
  let ws;
  try {
    ws = await connect();
    const send = cdp(ws);
    await send('Page.enable');
    await send('Runtime.enable');
    const cases = [
      ['/r/safare', 390, 844],
      ['/r/safare', 360, 740],
      ['/', 390, 844],
      ['/login', 390, 844]
    ];
    let failures = 0;
    for (const [p, w, h] of cases) {
      const r = await audit(ws, send, BASE + p, w, h);
      const ok = !r.horizontalOverflow && r.brokenImages.length === 0 && r.overflowing.length === 0;
      if (!ok) failures++;
      console.log(`${ok ? '✅' : '❌'} ${p} @ ${r.viewport} — overflow=${r.horizontalOverflow}, broken=${r.brokenImages.length}, offscreen=${r.overflowing.length}, smallTargets=${r.smallTargets.length}, images=${r.images}, font=${r.font}`);
      if (!ok) console.log('   ', JSON.stringify({ overflowing: r.overflowing, brokenImages: r.brokenImages }));
      if (r.smallTargets.length) console.log('    small targets:', r.smallTargets.join(', '));
    }
    console.log(`Mobile viewport check: ${cases.length - failures}/${cases.length} passed`);
    process.exitCode = failures ? 1 : 0;
  } catch (err) {
    console.error('Mobile check error:', err.message);
    process.exitCode = 1;
  } finally {
    if (ws) ws.close();
    chrome.kill('SIGKILL');
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  }
})();
