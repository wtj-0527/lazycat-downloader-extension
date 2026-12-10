const { chromium } = require('playwright-core');
const fs = require('fs');
const path = require('path');
const EXT = path.resolve(__dirname, '..');
const TMP = process.env.E2E_TMP || '/tmp/lazycat-dl-e2e';
const LOG = `${TMP}/mock.jsonl`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = () => (fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : []);
const results = [];
const check = (name, cond, extra = '') => { results.push(`${cond ? 'PASS' : 'FAIL'} ${name} ${extra}`); };

(async () => {
  fs.rmSync(LOG, { force: true });
  fs.rmSync(`${TMP}/profile`, { recursive: true, force: true });
  fs.mkdirSync(`${TMP}/dl`, { recursive: true });
  const ctx = await chromium.launchPersistentContext(`${TMP}/profile`, {
    executablePath: process.env.CHROME_PATH,
    headless: true, acceptDownloads: true, downloadsPath: `${TMP}/dl`,
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`, '--headless=new',
      '--host-resolver-rules=MAP downloader.demo.heiyu.space:443 127.0.0.1:18443', '--ignore-certificate-errors', '--autoplay-policy=no-user-gesture-required'],
  });
  await ctx.addCookies([{ name: 'HC-Auth-Token', value: 'test', domain: '.demo.heiyu.space', path: '/', secure: false, httpOnly: true }]);
  let sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const extId = sw.url().split('/')[2];
  const pages = () => ctx.pages();
  await sleep(1500);
  for (const p of pages()) if (p.url().includes('options.html')) { await p.screenshot({ path: `${TMP}/options.png`, fullPage: true }); }

  // A. health through options page "test connection"
  const opt = pages().find(p => p.url().includes('options.html')) || await ctx.newPage();
  if (!opt.url().includes('options.html')) await opt.goto(`chrome-extension://${extId}/pages/options.html`);
  const unset = await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'health' }));
  check('0 box name required first', !unset.ok && unset.code === 'box_unset', unset.detail);
  await opt.fill('#boxName', 'demo');
  await opt.click('#test'); await sleep(1500);
  const testRes = await opt.textContent('#testRes');
  check('A health/test connection', testRes.includes('已连接'), testRes);
  const h = logs().find(l => l.p === '/api/health');
  check('A cookie sent, origin removed', h && h.auth && !h.origin, JSON.stringify(h));

  // B. send link via message (same path as context menu / popup)
  const r = await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'send', items: [{ url: 'https://example.com/a.iso#frag', kind: 'file', filename: '我的.iso' }] }));
  const post = logs().filter(l => l.m === 'POST' && l.p === '/api/tasks').pop();
  check('B POST /api/tasks no origin, fragment stripped, filename', r.ok && r.data.ok.length === 1 && !post.origin && JSON.parse(post.body).url === 'https://example.com/a.iso' && JSON.parse(post.body).filename === '我的.iso', post && post.body);

  // C. video kind
  await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'send', items: [{ url: 'https://vimeo.com/123', kind: 'video' }] }));
  const vpost = logs().filter(l => l.m === 'POST' && l.p === '/api/tasks').pop();
  check('C video task type/format', JSON.parse(vpost.body).type === 'video' && JSON.parse(vpost.body).format === 'best', vpost.body);

  // D. intercept auto mode
  await opt.evaluate(() => chrome.storage.sync.set({ interceptMode: 'auto' }));
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:18080/');
  await sleep(2500);
  await page.click('#zip'); await sleep(3000);
  const zpost = logs().filter(l => l.m === 'POST' && l.p === '/api/tasks').pop();
  check('D auto intercept zip -> NAS', zpost && JSON.parse(zpost.body).url.endsWith('/files/app.zip'), zpost && zpost.body);
  const localZip = await opt.evaluate(() => chrome.downloads.search({ filenameRegex: 'app' }));
  check('D local download removed', localZip.length === 0, JSON.stringify(localZip.map(d => d.state)));

  // E. txt not in ext list -> not intercepted
  const before = logs().length;
  await page.click('#txt'); await sleep(2000);
  check('E non-listed type not intercepted', !logs().slice(before).some(l => l.m === 'POST'), '');

  // F. ask mode -> confirm window -> NAS with edited name
  await opt.evaluate(() => chrome.storage.sync.set({ interceptMode: 'ask' }));
  const popupP = ctx.waitForEvent('page', { timeout: 8000 });
  await page.click('#pdf');
  const confirmPage = await popupP; await confirmPage.waitForLoadState(); await sleep(800);
  const nameVal = await confirmPage.inputValue('#name');
  await confirmPage.screenshot({ path: `${TMP}/confirm.png` });
  await confirmPage.fill('#name', 'renamed.pdf');
  await confirmPage.click('#nas'); await sleep(2000);
  const ppost = logs().filter(l => l.m === 'POST' && l.p === '/api/tasks').pop();
  check('F confirm dialog -> NAS with filename', nameVal === 'doc.pdf' && JSON.parse(ppost.body).filename === 'renamed.pdf', `name=${nameVal} body=${ppost.body}`);

  // G. ask mode -> local
  const popup2 = ctx.waitForEvent('page', { timeout: 8000 });
  const dlP = page.waitForEvent('download', { timeout: 15000 }).catch(() => null);
  await page.click('#zip');
  const c2 = await popup2; await c2.waitForLoadState(); await sleep(500);
  const before2 = logs().length;
  await c2.click('#local');
  await sleep(3000);
  const items = await opt.evaluate(() => chrome.downloads.search({ orderBy: ['-startTime'], limit: 1 }));
  check('G confirm -> local download completes', items[0] && /app/.test(items[0].filename + items[0].url) && ['complete', 'in_progress'].includes(items[0].state) && !logs().slice(before2).some(l => l.m === 'POST'), JSON.stringify(items.map(i => [i.url, i.state, i.error])));

  // H. sniffed media
  const media = await opt.evaluate(async () => {
    const [t] = await chrome.tabs.query({ url: 'http://127.0.0.1:18080/*' });
    return chrome.runtime.sendMessage({ type: 'getMedia', tabId: t.id });
  });
  check('H media sniffed', media.ok && media.data.media.some(m => m.url.endsWith('/media/movie.mp4')), JSON.stringify(media.data?.media?.map(m => m.url)));

  // I. floating button screenshot
  await page.bringToFront();
  await page.hover('#v'); await sleep(600);
  await page.screenshot({ path: `${TMP}/floating.png` });

  // J. popup page: tasks list + pause
  const pop = await ctx.newPage();
  await pop.goto(`chrome-extension://${extId}/pages/popup.html`);
  await pop.click('nav button[data-tab=tasks]'); await sleep(1500);
  await pop.screenshot({ path: `${TMP}/popup-tasks.png` });
  const pauseBtn = pop.locator('#taskList button', { hasText: '暂停' }).first();
  await pauseBtn.click(); await sleep(1500);
  check('J pause action', logs().some(l => l.m === 'POST' && /\/api\/tasks\/t\d+\/pause/.test(l.p) && !l.origin), '');
  await pop.click('nav button[data-tab=page]'); await sleep(500);
  await pop.screenshot({ path: `${TMP}/popup-page.png` });

  // K. links page
  const n0 = logs().filter(l => l.m === 'POST' && l.p === '/api/tasks').length;
  const lp = ctx.waitForEvent('page');
  await opt.evaluate(async () => {
    const [t] = await chrome.tabs.query({ url: 'http://127.0.0.1:18080/*' });
    const r = await chrome.runtime.sendMessage({ type: 'collectLinks', tabId: t.id });
    await chrome.storage.session.set({ allLinks: { from: 'test', links: r.data } });
    chrome.tabs.create({ url: 'pages/links.html' });
  });
  const links = await lp; await links.waitForLoadState(); await sleep(800);
  await links.check('#all'); await links.screenshot({ path: `${TMP}/links.png`, fullPage: true });
  await links.click('#go'); await sleep(2500);
  const st = await links.textContent('#status');
  const n1 = logs().filter(l => l.m === 'POST' && l.p === '/api/tasks').length;
  check('K batch links', n1 - n0 >= 4, `${st} (+${n1 - n0})`);

  // M. 下载到网盘和本地: explicit flag, setting default, confirm dialog, error text
  const extPosts = () => logs().filter(l => l.m === 'POST' && /^\/api\/extension\/(\w+\/)?tasks$/.test(l.p));
  const m1 = await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'send', items: [{ url: 'https://example.com/b.iso', kind: 'file', filename: 'x.iso' }], toDevice: true }));
  const mp = extPosts().pop();
  check('M1 toDevice -> /api/extension/tasks download_to_device', m1.ok && m1.data.toDevice && mp && !mp.origin && JSON.parse(mp.body).download_to_device === true && JSON.parse(mp.body).url === 'https://example.com/b.iso', mp && mp.body);
  await opt.reload(); await sleep(500);
  await opt.check('input[name=target][value=cloudAndLocal]'); await opt.click('#save'); await sleep(300);
  check('M2 options saves saveTarget', (await opt.evaluate(() => chrome.storage.sync.get('saveTarget'))).saveTarget === 'cloudAndLocal');
  const n2 = extPosts().length;
  await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'send', items: [{ url: 'https://vimeo.com/456', kind: 'video' }] }));
  const vp = extPosts().pop();
  check('M3 setting default applies to video', extPosts().length === n2 + 1 && JSON.parse(vp.body).download_to_device === true && !('format' in JSON.parse(vp.body)), vp && vp.body);
  const n3 = extPosts().length, t0 = logs().filter(l => l.p === '/api/tasks' && l.m === 'POST').length;
  await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'send', items: [{ url: 'https://example.com/c.iso', kind: 'file' }], toDevice: false }));
  check('M4 explicit cloud overrides setting', extPosts().length === n3 && logs().filter(l => l.p === '/api/tasks' && l.m === 'POST').length === t0 + 1);
  const md = await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'send', items: [{ url: 'https://example.com/device-unknown.iso', kind: 'file' }] }));
  check('M5 device_required friendly error', md.ok && md.data.failed[0]?.code === 'device_required' && md.data.failed[0].detail.includes('同步到本地'), md.data?.failed?.[0]?.detail);
  const pop2 = await ctx.newPage();
  await pop2.goto(`chrome-extension://${extId}/pages/popup.html`); await sleep(800);
  check('M6 popup shows saved target', await pop2.isChecked('input[name=target][value=cloudAndLocal]'));
  await pop2.screenshot({ path: `${TMP}/popup-target.png` });
  await pop2.check('input[name=target][value=cloud]'); await sleep(300);
  check('M7 popup toggle persists', (await opt.evaluate(() => chrome.storage.sync.get('saveTarget'))).saveTarget === 'cloud');
  await pop2.close();
  await opt.evaluate(() => chrome.storage.sync.set({ interceptMode: 'ask', saveTarget: 'cloud' }));
  await page.bringToFront();
  const popup3 = ctx.waitForEvent('page', { timeout: 8000 });
  await page.click('#pdf');
  const c3 = await popup3; await c3.waitForLoadState(); await sleep(800);
  const defCloud = await c3.isChecked('input[name=target][value=cloud]');
  await c3.check('input[name=target][value=cloudAndLocal]');
  await c3.screenshot({ path: `${TMP}/confirm-target.png` });
  await c3.click('#nas'); await sleep(2000);
  const cp = extPosts().pop();
  check('M8 confirm dialog -> 网盘和本地', defCloud && cp && JSON.parse(cp.body).url.endsWith('/files/doc.pdf') && JSON.parse(cp.body).download_to_device === true, cp && cp.body);

  // L. unauthenticated -> friendly error
  await ctx.clearCookies();
  const ua = await opt.evaluate(() => chrome.runtime.sendMessage({ type: 'health' }));
  check('L not logged in message', !ua.ok && ua.code === 'auth_required', ua.detail);

  console.log(results.join('\n'));
  await ctx.close();
  process.exit(results.some(r => r.startsWith('FAIL')) ? 1 : 0);
})().catch(e => { console.log(results.join('\n')); console.error('ERR', e); process.exit(1); });

