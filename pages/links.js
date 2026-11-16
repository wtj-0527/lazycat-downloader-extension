const $ = id => document.getElementById(id);
const FILE_EXT = new Set('zip rar 7z gz bz2 xz tar tgz zst iso img dmg pkg exe msi apk ipa deb rpm appimage bin torrent mp4 mkv avi mov wmv flv webm m4v ts m3u8 mp3 flac wav ape aac m4a ogg pdf epub mobi azw3 doc docx xls xlsx ppt pptx csv jpg jpeg png gif webp bmp svg psd ai heic raw srt ass'.split(' '));
const { allLinks = { links: [] } } = await chrome.storage.session.get('allLinks');
$('from').textContent = allLinks.from || '';
const links = allLinks.links.map(l => ({ ...l, ext: /^(magnet|ed2k|thunder)/i.test(l.url) ? l.url.split(':')[0].toLowerCase() : l.ext, checked: false }));
const isFile = l => FILE_EXT.has(l.ext) || ['magnet', 'ed2k', 'thunder'].includes(l.ext);
let extFilter = new Set();

function visible() {
  const q = $('q').value.trim().toLowerCase();
  return links.filter(l => (!$('filesOnly').checked || isFile(l)) && (!extFilter.size || extFilter.has(l.ext)) &&
    (!q || (l.url + ' ' + l.name + ' ' + l.text).toLowerCase().includes(q)));
}
function chips() {
  const counts = {};
  for (const l of links) if (l.ext && (!$('filesOnly').checked || isFile(l))) counts[l.ext] = (counts[l.ext] || 0) + 1;
  const box = $('chips'); box.replaceChildren();
  for (const [ext, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
    const b = document.createElement('button'); b.className = 'sec' + (extFilter.has(ext) ? ' on' : ''); b.textContent = `${ext} (${n})`;
    b.onclick = () => { extFilter.has(ext) ? extFilter.delete(ext) : extFilter.add(ext); for (const l of links) if (l.ext === ext) l.checked = extFilter.has(ext); render(); };
    box.append(b);
  }
}
function render() {
  chips();
  const rows = $('rows'); rows.replaceChildren();
  const vis = visible();
  for (const l of vis) {
    const tr = document.createElement('tr');
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = l.checked; cb.onchange = () => { l.checked = cb.checked; count(); };
    const cells = [cb, l.ext || '', l.name, l.text, l.url];
    cells.forEach((c, i) => { const td = document.createElement('td'); if (i === 4) { td.className = 'u'; td.title = l.url; } c instanceof Node ? td.append(c) : (td.textContent = c); tr.append(td); });
    tr.onclick = e => { if (e.target !== cb) { cb.checked = !cb.checked; cb.onchange(); } };
    rows.append(tr);
  }
  $('all').checked = vis.length > 0 && vis.every(l => l.checked);
  count();
}
function count() { const n = links.filter(l => l.checked).length; $('count').textContent = `共 ${links.length} 个，已选 ${n} 个`; $('go').disabled = !n; }
$('q').oninput = render; $('filesOnly').onchange = () => { extFilter.clear(); render(); };
$('all').onchange = () => { for (const l of visible()) l.checked = $('all').checked; render(); };
$('go').onclick = async () => {
  const items = links.filter(l => l.checked).map(l => ({ url: l.url, kind: 'file' }));
  $('go').disabled = true; $('status').className = 'mut'; $('status').textContent = `正在添加 ${items.length} 个任务…`;
  const r = await chrome.runtime.sendMessage({ type: 'send', items });
  const d = r?.data || { ok: [], failed: [] };
  $('status').className = d.failed.length || !r?.ok ? 'bad' : 'ok';
  $('status').textContent = !r?.ok ? r?.detail : d.failed.length ? `成功 ${d.ok.length}，失败 ${d.failed.length}：${d.failed[0].detail}` : `已添加 ${d.ok.length} 个任务到 NAS`;
  $('go').disabled = false;
};
render();
