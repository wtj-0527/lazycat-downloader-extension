import { getSettings, ensureRules, addTask, addMany, wantsDevice, extractLinks, normalizeUrl, fileNameOf, providerOf,
  listTasks, taskAction, deleteTask, health, baseUrl, errorText } from './lib/api.js';

// =====================================================================
// Feedback (in-page toast via content script, fallback to notification)
// =====================================================================
async function toast(tabId, title, detail = '', ok = true) {
  if (typeof tabId === 'number' && tabId >= 0) {
    try { await chrome.tabs.sendMessage(tabId, { type: 'toast', title, detail, ok }, { frameId: 0 }); return; } catch { /* no content script */ }
  }
  chrome.notifications.create({ type: 'basic', iconUrl: 'icons/icon128.png', title, message: detail || ' ' }).catch(() => {});
}
const DEVICE_NOTE = '网盘下载完成后将自动下载到本地';
async function report(tabId, { ok, failed, toDevice }) {
  if (!ok.length && !failed.length) return toast(tabId, '没有可下载的链接', '', false);
  if (!failed.length) {
    const detail = [ok.length === 1 ? (ok[0]?.name || '') : '', toDevice ? DEVICE_NOTE : ''].filter(Boolean).join(' · ');
    return toast(tabId, ok.length > 1 ? `已添加 ${ok.length} 个任务到 NAS` : '已添加到 NAS 下载', detail);
  }
  return toast(tabId, ok.length ? `已添加 ${ok.length} 个，失败 ${failed.length} 个` : '添加到 NAS 失败', failed[0].detail, false);
}
async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []);
  return tab?.id;
}

// =====================================================================
// Setup
// =====================================================================
function buildMenus() {
  chrome.contextMenus.removeAll(() => {
    const add = (id, title, contexts) => chrome.contextMenus.create({ id, title, contexts });
    add('link', '下载链接到 NAS', ['link']);
    add('media', '下载此文件到 NAS', ['image', 'video', 'audio']);
    add('selection', '下载选中文本里的链接到 NAS', ['selection']);
    add('pageVideo', '下载此页面视频到 NAS', ['page', 'video']);
    add('allLinks', '下载此页全部链接…', ['page', 'link', 'selection']);
  });
}
chrome.runtime.onInstalled.addListener(({ reason }) => {
  buildMenus(); ensureRules();
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
chrome.runtime.onStartup.addListener(() => { buildMenus(); ensureRules(); });

// =====================================================================
// Media sniffing (IDM-style "download this video")
// =====================================================================
const media = new Map(); // tabId -> Map(url -> item)
const STREAM_MIME = /mpegurl|dash\+xml/i;
const MEDIA_MIME = /^(video|audio)\//i;
const MEDIA_EXT = /\.(m3u8|mpd|mp4|m4v|webm|mkv|flv|mov|mp3|m4a|aac|flac|ogg|wav)(?:$|[?#])/i;
const SEGMENT = /\.(ts|m4s|aac|vtt|webvtt|key)(?:$|[?#])|[?&](range|bytestart)=|\/seg-?\d+|\/segment|\/chunk|\/frag/i;

async function loadMedia(tabId) {
  if (!media.has(tabId)) {
    const key = `media:${tabId}`;
    const saved = (await chrome.storage.session.get(key))[key] || [];
    media.set(tabId, new Map(saved.map(i => [i.url, i])));
  }
  return media.get(tabId);
}
async function saveMedia(tabId) {
  const list = [...(media.get(tabId)?.values() || [])];
  await chrome.storage.session.set({ [`media:${tabId}`]: list.slice(-40) });
  chrome.action.setBadgeText({ tabId, text: list.length ? String(list.length) : '' }).catch(() => {});
  chrome.tabs.sendMessage(tabId, { type: 'mediaCount', count: list.length }).catch(() => {});
}
async function clearMedia(tabId) {
  media.delete(tabId);
  await chrome.storage.session.remove(`media:${tabId}`);
  chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
}
chrome.action.setBadgeBackgroundColor({ color: '#0a84ff' }).catch(() => {});

chrome.webRequest.onHeadersReceived.addListener(details => {
  if (details.tabId < 0 || details.statusCode >= 400 || !/^https?:/i.test(details.url)) return;
  const h = Object.fromEntries((details.responseHeaders || []).map(x => [x.name.toLowerCase(), x.value || '']));
  const type = (h['content-type'] || '').split(';')[0].trim();
  const size = Number(h['content-length'] || 0);
  const range = h['content-range'] || '';
  const total = Number((range.match(/\/(\d+)$/) || [])[1] || 0) || size;
  const isStream = STREAM_MIME.test(type) || /\.(m3u8|mpd)(?:$|[?#])/i.test(details.url);
  const isMedia = isStream || MEDIA_MIME.test(type) || (MEDIA_EXT.test(details.url) && details.type === 'media');
  if (!isMedia || (!isStream && SEGMENT.test(details.url))) return;
  if (!isStream && total && total < 512 * 1024) return; // previews, sounds, segments
  (async () => {
    const { sniffMedia } = await getSettings();
    if (!sniffMedia) return;
    const list = await loadMedia(details.tabId);
    // collapse range requests of the same file
    const key = details.url.replace(/([?&])(range|bytestart|byteend)=[^&]*/gi, '$1');
    if (list.has(key)) return;
    const ext = (key.match(MEDIA_EXT) || [])[1]?.toLowerCase() || (type.split('/')[1] || '').replace(/^x-/, '');
    list.set(key, { url: key, kind: isStream ? 'stream' : 'file', ext: isStream ? (/mpd|dash/i.test(key + type) ? 'mpd' : 'm3u8') : ext,
      type, size: total, name: fileNameOf(key), at: Date.now() });
    await saveMedia(details.tabId);
  })();
}, { urls: ['<all_urls>'], types: ['media', 'xmlhttprequest', 'other', 'object'] }, ['responseHeaders']);

chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === 'loading' && info.url) clearMedia(tabId); });
chrome.tabs.onRemoved.addListener(tabId => clearMedia(tabId));

// =====================================================================
// Download interception (IDM / NDM style)
// =====================================================================
const bypass = new Map();   // url -> expiry: downloads we must leave to Chrome
const handled = new Set();  // download ids already processed
const pending = new Map();  // download id -> info awaiting user choice (also in storage.session)
const bypassUrl = (url, ms = 15000) => bypass.set(url, Date.now() + ms);
function isBypassed(...urls) {
  const now = Date.now();
  for (const [u, t] of bypass) if (t < now) bypass.delete(u);
  return urls.some(u => u && bypass.has(u));
}
const extOf = name => (String(name).toLowerCase().match(/\.([a-z0-9]{1,8})$/) || [])[1] || '';

async function shouldIntercept(item, name) {
  const s = await getSettings();
  if (s.interceptMode === 'off') return null;
  const url = item.finalUrl || item.url;
  if (!/^(https?|ftp):/i.test(url)) return null;                       // blob:, data:, file: stay local
  if (item.byExtensionId === chrome.runtime.id) return null;
  if (isBypassed(item.url, item.finalUrl)) return null;
  if (item.incognito) return null;
  const exts = s.interceptExts.split(/[\s,，]+/).map(x => x.replace(/^\./, '').toLowerCase()).filter(Boolean);
  const ext = extOf(name) || extOf(fileNameOf(url));
  if (exts.length && !exts.includes(ext)) return null;
  const bytes = item.totalBytes > 0 ? item.totalBytes : item.fileSize;
  if (s.interceptMinMB > 0 && bytes > 0 && bytes < s.interceptMinMB * 1048576) return null;
  return s.interceptMode;
}

// file names announced by servers (Content-Disposition), keyed by url
const dispNames = new Map();
function dispositionName(v) {
  if (!v) return '';
  const star = v.match(/filename\*\s*=\s*(?:[\w-]+)?'[^']*'([^;]+)/i);
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* fall through */ } }
  const plain = v.match(/filename\s*=\s*("([^"]*)"|[^;]+)/i);
  return plain ? (plain[2] ?? plain[1]).trim() : '';
}
chrome.webRequest.onHeadersReceived.addListener(d => {
  const cd = (d.responseHeaders || []).find(h => h.name.toLowerCase() === 'content-disposition')?.value;
  const name = dispositionName(cd);
  if (!name) return;
  dispNames.set(d.url, name);
  if (dispNames.size > 100) dispNames.delete(dispNames.keys().next().value);
}, { urls: ['<all_urls>'], types: ['main_frame', 'sub_frame', 'xmlhttprequest', 'other'] }, ['responseHeaders']);

chrome.downloads.onCreated.addListener(item => {
  if (handled.has(item.id) || item.state !== 'in_progress') return;
  handled.add(item.id);
  (async () => {
    // quick pre-check on what we know already (url / mime) to avoid pausing unrelated downloads
    const guess = fileNameOf(item.finalUrl || item.url);
    const s = await getSettings();
    if (s.interceptMode === 'off' || !/^(https?|ftp):/i.test(item.finalUrl || item.url)) return;
    if (item.byExtensionId === chrome.runtime.id || isBypassed(item.url, item.finalUrl) || item.incognito) return;
    try { await chrome.downloads.pause(item.id); } catch { /* not pausable yet */ }
    // Chrome determines the final file name (Content-Disposition) right after creation
    let cur = item;
    for (let i = 0; i < 15 && !cur.filename; i++) {
      await new Promise(r => setTimeout(r, 100));
      [cur] = await chrome.downloads.search({ id: item.id });
      if (!cur) return;
    }
    const local = cur.filename ? cur.filename.split(/[\\/]/).pop() : '';
    const name = dispNames.get(cur.finalUrl) || dispNames.get(cur.url) || (extOf(local) ? local : '') || guess;
    const mode = await shouldIntercept(cur, name);
    if (!mode) { if (cur.paused) chrome.downloads.resume(item.id).catch(() => {}); return; }
    if (!cur.paused) chrome.downloads.pause(item.id).catch(() => {});
    const info = { id: item.id, url: cur.finalUrl || cur.url, name, size: cur.totalBytes > 0 ? cur.totalBytes : cur.fileSize,
      mime: cur.mime, referrer: cur.referrer || '' };
    if (mode === 'auto') return sendIntercepted(info, name);
    pending.set(item.id, info);
    await chrome.storage.session.set({ [`dl:${item.id}`]: info });
    const w = await chrome.windows.create({ url: `pages/confirm.html?id=${item.id}`, type: 'popup', width: 460, height: 400, focused: true });
    info.windowId = w.id;
    await chrome.storage.session.set({ [`dl:${item.id}`]: info });
  })();
});

async function getPending(id) {
  return pending.get(id) || (await chrome.storage.session.get(`dl:${id}`))[`dl:${id}`] || null;
}
async function finishPending(id) { pending.delete(id); await chrome.storage.session.remove(`dl:${id}`); }

async function keepLocal(info) {
  try { await chrome.downloads.resume(info.id); return; } catch { /* not resumable */ }
  try { await chrome.downloads.cancel(info.id); await chrome.downloads.erase({ id: info.id }); } catch { /* gone */ }
  bypassUrl(info.url);
  chrome.downloads.download({ url: info.url, ...(info.name ? { filename: info.name } : {}) }).catch(() => {});
}
async function dropLocal(info) {
  try { await chrome.downloads.cancel(info.id); } catch { /* gone */ }
  try { await chrome.downloads.erase({ id: info.id }); } catch { /* gone */ }
}
async function sendIntercepted(info, filename, toDevice) {
  const tabId = await activeTabId();
  try {
    const device = await wantsDevice(toDevice);
    const task = await addTask(info.url, { kind: 'file', filename, toDevice: device });
    await dropLocal(info);
    await toast(tabId, '已转到 NAS 下载', [task?.name || filename, device ? DEVICE_NOTE : ''].filter(Boolean).join(' · '));
    return { ok: true };
  } catch (e) {
    await keepLocal(info);
    await toast(tabId, '发送到 NAS 失败，已改为本机下载', e.detail || String(e), false);
    return { ok: false, detail: e.detail || String(e) };
  }
}

chrome.windows.onRemoved.addListener(async windowId => {
  // confirm window closed without a choice -> let Chrome finish the download locally
  const all = await chrome.storage.session.get(null);
  for (const [k, info] of Object.entries(all)) {
    if (k.startsWith('dl:') && info.windowId === windowId) { await finishPending(info.id); await keepLocal(info); }
  }
});

// =====================================================================
// Context menus
// =====================================================================
async function collectLinks(tabId) {
  const results = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: () => {
    const out = [];
    for (const a of document.querySelectorAll('a[href]')) out.push({ url: a.href, text: (a.textContent || a.title || '').trim().slice(0, 120) });
    for (const m of document.querySelectorAll('video[src],audio[src],source[src],img[src]')) out.push({ url: m.src, text: m.alt || m.title || m.tagName.toLowerCase() });
    const txt = document.body?.innerText || '';
    for (const m of txt.match(/magnet:\?[^\s"'<>]+|ed2k:\/\/[^\s"'<>]+/gi) || []) out.push({ url: m, text: '' });
    return out;
  } }).catch(() => []);
  const seen = new Set(), links = [];
  for (const r of results) for (const l of r.result || []) {
    let url; try { url = normalizeUrl(l.url); } catch { continue; }
    if (seen.has(url)) continue; seen.add(url);
    links.push({ url, text: l.text, name: fileNameOf(url), ext: extOf(fileNameOf(url)) });
  }
  return links;
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const tabId = tab?.id;
  switch (info.menuItemId) {
    case 'link': return report(tabId, await addMany([{ url: info.linkUrl, kind: 'file' }]));
    case 'media': {
      if (/^(blob|data):/i.test(info.srcUrl || '')) return report(tabId, await addMany([{ url: info.pageUrl, kind: 'video' }]));
      return report(tabId, await addMany([{ url: info.srcUrl, kind: 'file' }]));
    }
    case 'selection': return report(tabId, await addMany(extractLinks(info.selectionText).map(url => ({ url, kind: 'file' }))));
    case 'pageVideo': return report(tabId, await addMany([{ url: info.frameUrl && info.frameUrl !== info.pageUrl && providerOf(info.frameUrl) ? info.frameUrl : info.pageUrl, kind: 'video' }]));
    case 'allLinks': {
      const links = await collectLinks(tabId);
      await chrome.storage.session.set({ allLinks: { from: tab?.title || tab?.url || '', links } });
      return chrome.tabs.create({ url: 'pages/links.html', index: (tab?.index ?? 0) + 1 });
    }
  }
});

// =====================================================================
// Messages from content script / pages
// =====================================================================
const handlers = {
  async altClick({ url }) { if (url) bypassUrl(url, 5000); },
  async getMedia({ tabId }, sender) {
    const id = tabId ?? sender.tab?.id;
    const list = [...(await loadMedia(id)).values()].sort((a, b) => b.at - a.at);
    const pageUrl = sender.tab?.url || (id != null ? (await chrome.tabs.get(id).catch(() => null))?.url : '') || '';
    return { media: list, pageUrl, provider: providerOf(pageUrl) };
  },
  async send({ items, tabId, toDevice }, sender) {
    const r = await addMany(items, { toDevice });
    await report(tabId ?? sender.tab?.id, r);
    return r;
  },
  async collectLinks({ tabId }) { return collectLinks(tabId); },
  async confirmInfo({ id }) { return getPending(id); },
  async confirmChoice({ id, choice, filename, remember, toDevice }) {
    const info = await getPending(id);
    if (!info) return { ok: false, detail: '下载已结束' };
    await finishPending(id);
    if (remember) await chrome.storage.sync.set({ interceptMode: 'auto', ...(typeof toDevice === 'boolean' ? { saveTarget: toDevice ? 'cloudAndLocal' : 'cloud' } : {}) });
    if (choice === 'nas') return sendIntercepted(info, filename || info.name, toDevice);
    if (choice === 'local') { await keepLocal(info); return { ok: true }; }
    await dropLocal(info); return { ok: true };
  },
  async tasks() { return listTasks(); },
  async taskAction({ id, action }) { return action === 'delete' ? deleteTask(id) : taskAction(id, action); },
  async health() { await health(); return { base: await baseUrl() }; },
  async base() { return baseUrl(); },
};
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const fn = handlers[msg?.type];
  if (!fn) return false;
  fn(msg, sender).then(data => reply({ ok: true, data }), e => reply({ ok: false, code: e.code, detail: e.detail || errorText(e.code, String(e?.message || e)) }));
  return true;
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.boxName) ensureRules();
});
