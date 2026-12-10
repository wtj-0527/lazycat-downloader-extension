const $ = id => document.getElementById(id);
const call = msg => chrome.runtime.sendMessage(msg);
const fmtSize = n => !n ? '' : n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const STATUS = { downloading: '下载中', transferring: '传输中', waiting: '排队中', pending: '等待中', paused: '已暂停', completed: '已完成', success: '已完成', error: '失败', failed: '失败', skipped: '已跳过' };
let tab;

function status(text, ok) { const el = $('status'); el.textContent = text || ''; el.className = ok === undefined ? 'mut' : ok ? 'ok' : 'bad'; }
async function sendItems(items) {
  status('发送中…');
  const toDevice = document.querySelector('input[name=target]:checked')?.value === 'cloudAndLocal';
  const r = await call({ type: 'send', items, tabId: tab?.id, toDevice });
  if (!r?.ok) return status(r?.detail || '失败', false);
  const { ok, failed } = r.data;
  status(failed.length ? `成功 ${ok.length}，失败 ${failed.length}：${failed[0].detail}` : `已添加 ${ok.length} 个任务${r.data.toDevice ? '，网盘下载完成后将自动下载到本地' : ''}`, !failed.length);
  if (ok.length) loadTasks();
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

// ---------- tabs ----------
for (const b of document.querySelectorAll('nav button')) b.onclick = () => {
  document.querySelectorAll('nav button, section').forEach(x => x.classList.remove('on'));
  b.classList.add('on'); $(b.dataset.tab).classList.add('on');
  if (b.dataset.tab === 'tasks') loadTasks();
};

// ---------- connection ----------
async function ping() {
  const r = await call({ type: 'health' });
  $('dot').className = r?.ok ? 'ok' : 'bad';
  $('conn').textContent = r?.ok ? '' : '未连接';
  if (!r?.ok) status(r?.detail, false);
}

// ---------- current page ----------
async function loadPage() {
  const r = await call({ type: 'getMedia', tabId: tab?.id });
  const data = r?.ok ? r.data : { media: [] };
  const LABEL = { x: 'X（使用 Chrome 中的 X 登录）', bilibili: 'B 站（使用 Chrome 中的 B 站登录）', youtube: 'YouTube（使用 Chrome 中的登录）' };
  $('pageHint').textContent = data.provider ? `识别为 ${LABEL[data.provider]}` : '由 NAS 端 yt-dlp 解析，支持上千个视频网站。';
  const box = $('media'); box.replaceChildren();
  if (!data.media.length) { box.appendChild(el('div', 'mut', '暂无（播放视频后会出现在这里）')); }
  for (const m of data.media) {
    const it = el('div', 'item');
    it.append(el('span', 'tag', m.ext || m.kind));
    const nm = el('span', 'grow ell', m.name); nm.title = m.url; it.append(nm);
    it.append(el('span', 'mut', fmtSize(m.size)));
    const b = el('button', 'ghost', '下载'); b.onclick = () => sendItems([{ url: m.url, kind: m.kind === 'stream' ? 'video' : 'file' }]);
    it.append(b); box.append(it);
  }
}
$('pageVideo').onclick = () => tab?.url && sendItems([{ url: tab.url, kind: 'video' }]);
$('allLinks').onclick = async () => {
  const r = await call({ type: 'collectLinks', tabId: tab.id });
  await chrome.storage.session.set({ allLinks: { from: tab.title || tab.url, links: r?.ok ? r.data : [] } });
  chrome.tabs.create({ url: 'pages/links.html', index: tab.index + 1 }); window.close();
};

// ---------- NAS tasks ----------
async function loadTasks() {
  const r = await call({ type: 'tasks' });
  const box = $('taskList'); box.replaceChildren(); box.className = '';
  if (!r?.ok) { box.className = 'bad'; box.textContent = r?.detail || '读取失败'; return; }
  const tasks = (r.data?.tasks || []).slice(0, 30);
  if (!tasks.length) { box.className = 'mut'; box.textContent = '没有任务'; return; }
  for (const t of tasks) {
    const total = t.total_bytes || 0, done = t.downloaded_bytes || 0;
    const pct = total ? done / total * 100 : (t.progress > 1 ? t.progress : (t.progress || 0) * 100);
    const it = el('div', 'item'); it.style.display = 'block';
    const top = el('div', 'row');
    const nm = el('span', 'grow ell', t.name || t.source); nm.title = t.source || ''; top.append(nm);
    const acts = el('span', 'acts row');
    const act = (label, action) => { const b = el('button', 'ghost', label); b.onclick = async () => {
      if (action === 'delete' && !confirm(`从 NAS 任务列表删除「${t.name}」？（不删除已下载文件）`)) return;
      const x = await call({ type: 'taskAction', id: t.id, action }); if (!x?.ok) status(x?.detail, false); loadTasks(); }; acts.append(b); };
    if (['downloading', 'waiting', 'pending', 'transferring'].includes(t.status)) act('暂停', 'pause');
    if (t.status === 'paused') act('继续', 'resume');
    if (['error', 'failed'].includes(t.status)) act('重试', 'retry');
    act('删除', 'delete');
    top.append(acts); it.append(top);
    const info = el('div', 'mut row');
    info.append(el('span', ['error', 'failed'].includes(t.status) ? 'bad' : '', STATUS[t.status] || t.status));
    info.append(el('span', 'grow', [total ? `${fmtSize(done)} / ${fmtSize(total)}` : fmtSize(done), t.download_speed ? `${fmtSize(t.download_speed)}/s` : ''].filter(Boolean).join(' · ')));
    if (t.error_message || t.error) info.title = t.error_message || t.error;
    it.append(info);
    if (!['completed', 'success'].includes(t.status)) { const bar = el('div', 'bar'); const i = el('i'); i.style.width = Math.min(100, pct).toFixed(1) + '%'; bar.append(i); it.append(bar); }
    box.append(it);
  }
}

// ---------- add links ----------
$('sendLinks').onclick = () => {
  const links = $('links').value.split(/\s+/).map(s => s.trim()).filter(Boolean);
  if (!links.length) return status('请先粘贴链接', false);
  const kind = $('asVideo').checked ? 'video' : 'file';
  const filename = links.length === 1 ? $('fname').value.trim() : '';
  sendItems(links.map(url => ({ url, kind, filename })));
};

$('open').onclick = async () => { const r = await call({ type: 'base' }); if (!r?.ok) return chrome.runtime.openOptionsPage(); chrome.tabs.create({ url: r.data + '/' }); };
$('opts').onclick = () => chrome.runtime.openOptionsPage();

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { saveTarget } = await chrome.storage.sync.get({ saveTarget: 'cloud' });
  for (const r of document.querySelectorAll('input[name=target]')) {
    r.checked = r.value === saveTarget;
    r.onchange = () => chrome.storage.sync.set({ saveTarget: r.value });
  }
  ping(); loadPage();
  setInterval(() => { if ($('tasks').classList.contains('on')) loadTasks(); }, 2000);
})();
