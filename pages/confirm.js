import { getSettings } from '../lib/api.js';
const $ = id => document.getElementById(id);
const id = Number(new URLSearchParams(location.search).get('id'));
const call = msg => chrome.runtime.sendMessage(msg);
const fmtSize = n => !n || n < 0 ? '未知' : n >= 1073741824 ? (n / 1073741824).toFixed(2) + ' GB' : n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
const r = await call({ type: 'confirmInfo', id });
const info = r?.data;
if (!info) { document.body.textContent = '下载已结束'; setTimeout(() => window.close(), 1200); }
else {
  $('name').value = info.name || ''; $('size').textContent = fmtSize(info.size); $('url').textContent = info.url;
  try { if ((await chrome.cookies.getAll({ url: info.url })).length) $('warn').textContent = '⚠️ 该网站有登录 Cookie；如果文件需要登录才能下载，NAS 可能下载失败，此时请选「本机下载」。'; } catch {}
  const { saveTarget } = await getSettings();
  (document.querySelector(`input[name=target][value=${saveTarget}]`) || document.querySelector('input[name=target][value=cloud]')).checked = true;
  $('nas').focus();
}
async function choose(choice) {
  document.querySelectorAll('button').forEach(b => b.disabled = true);
  const x = await call({ type: 'confirmChoice', id, choice, filename: $('name').value.trim(), remember: $('remember').checked,
    toDevice: document.querySelector('input[name=target]:checked')?.value === 'cloudAndLocal' });
  if (choice === 'nas' && x?.data && !x.data.ok) { $('err').textContent = x.data.detail + '（已改为本机下载）'; setTimeout(() => window.close(), 2500); return; }
  window.close();
}
$('nas').onclick = () => choose('nas');
$('local').onclick = () => choose('local');
$('cancel').onclick = () => choose('cancel');
addEventListener('keydown', e => { if (e.key === 'Enter') choose('nas'); if (e.key === 'Escape') choose('local'); });
