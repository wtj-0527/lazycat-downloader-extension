import { DEFAULTS, getSettings } from '../lib/api.js';
const $ = id => document.getElementById(id);
const s = await getSettings();
$('boxName').value = s.boxName; $('exts').value = s.interceptExts; $('minMB').value = s.interceptMinMB;
$('sniff').checked = s.sniffMedia; $('floating').checked = s.floatingButton; $('format').value = s.videoFormat;
(document.querySelector(`input[name=target][value=${s.saveTarget}]`) || document.querySelector('input[name=target][value=cloud]')).checked = true;
(document.querySelector(`input[name=mode][value=${s.interceptMode}]`) || document.querySelector('input[name=mode][value=ask]')).checked = true;
async function save() {
  await chrome.storage.sync.set({
    boxName: $('boxName').value.trim().toLowerCase() || DEFAULTS.boxName,
    interceptMode: document.querySelector('input[name=mode]:checked').value,
    interceptExts: $('exts').value.trim(), interceptMinMB: Math.max(0, Number($('minMB').value) || 0),
    sniffMedia: $('sniff').checked, floatingButton: $('floating').checked, videoFormat: $('format').value,
    saveTarget: document.querySelector('input[name=target]:checked').value,
  });
}
$('save').onclick = async () => { await save(); $('saved').textContent = '已保存'; setTimeout(() => $('saved').textContent = '', 2000); };
$('test').onclick = async () => {
  await save(); $('testRes').className = 'mut grow'; $('testRes').textContent = '测试中…';
  const r = await chrome.runtime.sendMessage({ type: 'health' });
  $('testRes').className = (r?.ok ? 'ok' : 'bad') + ' grow';
  $('testRes').textContent = r?.ok ? `已连接 ${r.data.base}` : r?.detail || '失败';
};
$('login').onclick = async () => {
  await save(); const r = await chrome.runtime.sendMessage({ type: 'base' });
  if (!r?.ok) { $('testRes').className = 'bad grow'; $('testRes').textContent = r?.detail; return; }
  chrome.tabs.create({ url: r.data + '/' });
};
