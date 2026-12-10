// LazyCat downloader API client.
// The downloader rejects cross-site writes and only whitelists the official
// extension ids. Requests from an extension with host permission carry
// Sec-Fetch-Site: none; we drop our own Origin header (DNR rule limited to
// requests initiated by this extension) so the downloader treats them like
// first-party requests authenticated by the user's LazyCat login cookie.

export const DEFAULTS = {
  boxName: '',                    // your LazyCat box name, e.g. https://downloader.<boxName>.heiyu.space
  interceptMode: 'ask',            // ask | auto | off
  interceptExts: 'zip rar 7z gz bz2 xz tar tgz zst iso img dmg pkg exe msi apk ipa deb rpm appimage bin torrent mp4 mkv avi mov wmv flv webm m4v ts mp3 flac wav ape aac m4a ogg pdf epub mobi azw3 docx xlsx pptx',
  interceptMinMB: 0,
  sniffMedia: true,
  floatingButton: true,
  videoFormat: 'best',             // best | 1080p | 720p | audio
  saveTarget: 'cloud',             // cloud (网盘) | cloudAndLocal (网盘 + 自动同步到本机)
};
export const SAVE_TARGETS = { cloud: '下载到网盘', cloudAndLocal: '下载到网盘和本地' };

export async function getSettings() {
  return { ...DEFAULTS, ...(await chrome.storage.sync.get(Object.keys(DEFAULTS))) };
}

export async function baseUrl() {
  const box = String((await getSettings()).boxName || '').trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(box)) throw new ApiError('box_unset');
  return `https://downloader.${box}.heiyu.space`;
}

const RULE_ID = 1;
let rulesReady = null;
export function ensureRules() {
  rulesReady ??= chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [RULE_ID],
    addRules: [{
      id: RULE_ID, priority: 1,
      action: { type: 'modifyHeaders', requestHeaders: [{ header: 'origin', operation: 'remove' }] },
      condition: {
        regexFilter: '^https://downloader\\.[a-z0-9-]+\\.heiyu\\.space/',
        initiatorDomains: [chrome.runtime.id],
        resourceTypes: ['xmlhttprequest', 'other'],
      },
    }],
  }).catch(e => { rulesReady = null; throw e; });
  return rulesReady;
}

export const ERRORS = {
  box_unset: '请先在插件设置里填写你的微服名称',
  auth_required: '请先在 Chrome 登录懒猫微服（点「打开下载器」登录一次）',
  unauthorized: '请先在 Chrome 登录懒猫微服（点「打开下载器」登录一次）',
  network_error: '连不上懒猫微服，请确认懒猫客户端在线',
  timeout: '请求超时',
  invalid_request: '这个链接不能下载',
  cross_origin: '下载器拒绝了请求来源',
  downloader_unavailable: '懒猫下载器暂时不可用',
  x_login_required: '请先在 Chrome 登录 X',
  bilibili_login_required: '请先在 Chrome 登录 B 站',
  youtube_login_required: '请先在 Chrome 登录 YouTube',
  x_session_invalid: 'X 登录已失效，请重新登录',
  bilibili_session_invalid: 'B 站登录已失效，请重新登录',
  youtube_session_invalid: 'YouTube 登录已失效，请重新登录',
  youtube_restriction: 'YouTube 限制：请登录 YouTube 后重试',
  source_auth_required: '受限视频，需要先在 Chrome 登录对应网站',
  no_link: '没有找到可下载的链接',
  device_required: '下载器无法识别当前设备，不能同步到本地（请确认本机懒猫客户端已登录同一账号；或改为「下载到网盘」）',
};
export const errorText = (code, message) => ERRORS[code] || message || `失败（${code}）`;

export class ApiError extends Error {
  constructor(code, message) { super(code); this.code = code; this.detail = errorText(code, message); }
}

export async function request(path, { method = 'GET', json, text, timeout = 20000 } = {}) {
  const base = await baseUrl(); // throws box_unset before any network call
  await ensureRules();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(`${base}${path}`, {
      method, credentials: 'include', redirect: 'manual', cache: 'no-store', signal: ctrl.signal,
      headers: { Accept: 'application/json', ...(json ? { 'Content-Type': 'application/json' } : text ? { 'Content-Type': 'text/plain;charset=UTF-8' } : {}) },
      ...(json ? { body: JSON.stringify(json) } : text ? { body: text } : {}),
    });
  } catch (e) {
    throw new ApiError(e?.name === 'AbortError' ? 'timeout' : 'network_error');
  } finally { clearTimeout(timer); }
  if (res.type === 'opaqueredirect' || res.status === 401) throw new ApiError('auth_required');
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch { /* empty / html */ }
  if (data?.error?.code) throw new ApiError(data.error.code, data.error.message);
  if (!res.ok) throw new ApiError(res.status >= 500 ? 'downloader_unavailable' : 'invalid_request');
  return data;
}

// ---------- link helpers ----------
const RAW_SCHEMES = ['magnet:', 'ed2k:', 'thunder:', 'qqdl:', 'flashget:', 'ipfs:'];
export function normalizeUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new ApiError('no_link');
  let url;
  try { url = new URL(raw); } catch { throw new ApiError('invalid_request'); }
  const scheme = url.protocol.toLowerCase();
  if (RAW_SCHEMES.includes(scheme)) return raw;
  if (!['http:', 'https:', 'ftp:'].includes(scheme) || !url.hostname) throw new ApiError('invalid_request');
  url.hash = '';
  if (scheme !== 'ftp:') { url.username = ''; url.password = ''; }
  return url.toString();
}
const C = `[^\\s"'<>\\u3000-\\u303f\\u4e00-\\u9fff\\uff00-\\uffef]+`;
const LINK_RE = new RegExp(`(magnet:\\?${C}|ed2k:\\/\\/${C}|(?:thunder|qqdl|flashget):\\/\\/${C}|(?:https?|ftp):\\/\\/${C})`, 'gi');
export const extractLinks = text => [...new Set((String(text || '').match(LINK_RE) || []).map(s => s.replace(/[),.;!?\]]+$/, '')))];

export function fileNameOf(url) {
  try {
    const u = new URL(url);
    if (u.protocol === 'magnet:') return decodeURIComponent(u.searchParams.get('dn') || '') || '磁力链接';
    const last = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    return last || u.hostname;
  } catch { return String(url).slice(0, 80); }
}

// ---------- video sites that need the browser session ----------
const host = v => { try { return new URL(v).hostname.toLowerCase().replace(/\.$/, ''); } catch { return ''; } };
export function providerOf(value) {
  let u; try { u = new URL(value); } catch { return ''; }
  const h = host(value), p = u.pathname;
  if (['x.com', 'www.x.com', 'mobile.x.com', 'twitter.com', 'www.twitter.com', 'mobile.twitter.com'].includes(h) && /\/status\/\d+(?:\/|$)/i.test(p)) return 'x';
  if (h === 'b23.tv' || h.endsWith('.b23.tv')) return 'bilibili';
  if ((h === 'bilibili.com' || h.endsWith('.bilibili.com')) && /^\/(video|bangumi\/play)\//i.test(p)) return 'bilibili';
  if (h === 'youtu.be' || h.endsWith('.youtu.be')) return p.replace(/\//g, '') ? 'youtube' : '';
  if (h === 'youtube.com' || h.endsWith('.youtube.com')) {
    const path = p.replace(/^\/+|\/+$/g, '').toLowerCase();
    if (path === 'watch' && u.searchParams.get('v')) return 'youtube';
    if (path === 'playlist' && u.searchParams.get('list')) return 'youtube';
    if (['shorts/', 'live/', 'embed/', 'v/'].some(x => path.startsWith(x) && path.length > x.length)) return 'youtube';
  }
  return '';
}
const PROVIDER = {
  x: { urls: ['https://x.com/', 'https://twitter.com/', 'https://video.twimg.com/'], keep: () => true, need: ['auth_token', 'twid'] },
  bilibili: { urls: ['https://www.bilibili.com/', 'https://passport.bilibili.com/', 'https://api.bilibili.com/'],
    keep: c => String(c.domain).replace(/^\./, '').toLowerCase() === 'bilibili.com' && ['SESSDATA', 'bili_jct'].includes(c.name), need: ['SESSDATA'] },
  youtube: { urls: ['https://www.youtube.com/', 'https://youtube.com/', 'https://m.youtube.com/'],
    keep: c => /(^|\.)(youtube\.com|youtu\.be)$/i.test(String(c.domain).replace(/^\./, '')),
    need: ['SAPISID', 'SID', 'LOGIN_INFO', '__Secure-1PSID', '__Secure-3PSID'] },
};
async function siteCookies(provider, url) {
  const spec = PROVIDER[provider];
  const jars = await Promise.all([url, ...spec.urls].map(u => chrome.cookies.getAll({ url: u }).catch(() => [])));
  const now = Date.now() / 1000, seen = new Set(), out = [];
  for (const c of jars.flat()) {
    if (!c.name || !c.value || !spec.keep(c)) continue;
    if (typeof c.expirationDate === 'number' && c.expirationDate > 0 && c.expirationDate <= now) continue;
    const k = [c.storeId, c.domain, c.path, c.name].join('\0');
    if (seen.has(k)) continue; seen.add(k);
    out.push({ name: c.name, value: c.value, domain: c.domain || '', path: c.path || '/', secure: !!c.secure, hostOnly: !!c.hostOnly,
      ...(typeof c.expirationDate === 'number' ? { expirationDate: c.expirationDate } : {}) });
  }
  return out.some(c => spec.need.includes(c.name)) ? out : null;
}

// ---------- task creation ----------
// kind: 'file' (plain link / intercepted download) | 'video' (page or stream, handled by yt-dlp / N_m3u8DL-RE)
// toDevice: also deliver the finished file to this device (「下载到网盘和本地」); defaults to the saveTarget setting.
export async function wantsDevice(toDevice) {
  return typeof toDevice === 'boolean' ? toDevice : (await getSettings()).saveTarget === 'cloudAndLocal';
}
export async function addTask(rawUrl, { kind = 'file', filename = '', format, toDevice } = {}) {
  const url = normalizeUrl(rawUrl);
  const name = String(filename || '').trim();
  if (await wantsDevice(toDevice)) {
    // Same request as the official LazyCat downloader extension: only the
    // /api/extension endpoints accept download_to_device, and they decide the
    // file name / format themselves.
    const provider = kind === 'video' ? providerOf(url) : '';
    const cookies = provider ? await siteCookies(provider, url) : null;
    if (cookies) return request(`/api/extension/${provider}/tasks`, { method: 'POST', json: { url, provider, cookies, download_to_device: true } });
    return request('/api/extension/tasks', { method: 'POST', json: { url, download_to_device: true } });
  }
  if (kind === 'video') {
    const provider = providerOf(url);
    if (provider) {
      const cookies = await siteCookies(provider, url);
      if (cookies) return request(`/api/extension/${provider}/tasks`, { method: 'POST', json: { url, provider, cookies } });
    }
    const fmt = format || (await getSettings()).videoFormat;
    return request('/api/tasks', { method: 'POST', json: { url, type: 'video', format: fmt, subtitle: false, thumbnail: false, ...(name ? { filename: name } : {}) } });
  }
  return request('/api/tasks', { method: 'POST', json: { url, ...(name ? { filename: name } : {}) } });
}

export async function addMany(items, { toDevice } = {}) {
  const device = await wantsDevice(toDevice);
  const ok = [], failed = [];
  for (const it of items) {
    try { ok.push(await addTask(it.url, { ...it, toDevice: device })); } catch (e) { failed.push({ url: it.url, code: e.code || 'downloader_unavailable', detail: e.detail || String(e) }); }
  }
  return { ok, failed, toDevice: device };
}

export const listTasks = () => request('/api/tasks');
export const taskAction = (id, action) => request(`/api/tasks/${encodeURIComponent(id)}/${action}`, { method: 'POST' });
export const deleteTask = (id, deleteFiles = false) => request(`/api/tasks/${encodeURIComponent(id)}${deleteFiles ? '?delete_files=true' : ''}`, { method: 'DELETE' });
export const health = () => request('/api/health', { timeout: 8000 });
