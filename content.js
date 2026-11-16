(() => {
  if (window.__lzcNasDm) return;
  window.__lzcNasDm = true;
  const send = msg => new Promise(res => { try { chrome.runtime.sendMessage(msg, r => res(chrome.runtime.lastError ? null : r)); } catch { res(null); } });
  const isTop = window === window.top;

  // ---------- Alt+click: let Chrome download it (skip NAS) ----------
  addEventListener('click', e => {
    if (!e.altKey) return;
    const a = e.target?.closest?.('a[href]');
    if (a) send({ type: 'altClick', url: a.href });
  }, true);

  // ---------- shared shadow-root UI ----------
  let root, hostEl;
  function ui() {
    if (root) return root;
    hostEl = document.createElement('lzc-nas-dm');
    hostEl.style.cssText = 'all:initial;position:fixed;inset:0 auto auto 0;z-index:2147483647;pointer-events:none';
    root = hostEl.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>
      *{box-sizing:border-box;font:500 13px -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}
      .btn{position:fixed;pointer-events:auto;display:flex;align-items:center;gap:6px;padding:6px 10px;border:0;border-radius:8px;
        background:rgba(10,132,255,.95);color:#fff;cursor:pointer;box-shadow:0 4px 14px #0005;opacity:0;transition:opacity .15s;font-weight:600}
      .btn.show{opacity:1}.btn:hover{background:#0071e3}.btn svg{width:14px;height:14px}
      .btn .n{background:#fff3;border-radius:9px;padding:0 6px;font-size:11px}
      .menu{position:fixed;pointer-events:auto;min-width:300px;max-width:440px;max-height:360px;overflow:auto;background:#1c1c1e;color:#f2f2f7;
        border-radius:12px;box-shadow:0 12px 40px #0008;padding:6px}
      .menu .h{padding:6px 10px;color:#8e8e93;font-size:12px}
      .menu .it{display:flex;gap:8px;align-items:center;padding:8px 10px;border-radius:8px;cursor:pointer}
      .menu .it:hover{background:#2c2c2e}.menu .tag{flex:none;font-size:10px;padding:1px 6px;border-radius:5px;background:#0a84ff33;color:#64d2ff;text-transform:uppercase}
      .menu .nm{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.menu .sz{color:#8e8e93;font-size:11px;flex:none}
      .toast{position:fixed;top:18px;right:18px;pointer-events:auto;display:flex;gap:10px;align-items:flex-start;max-width:420px;padding:12px 14px;
        border-radius:12px;background:rgba(28,28,30,.96);color:#fff;box-shadow:0 10px 30px #0006;border-left:3px solid #34c759;transition:.2s;opacity:0;transform:translateY(-6px)}
      .toast.bad{border-left-color:#ff453a}.toast.show{opacity:1;transform:none}.toast small{display:block;color:#aeaeb2;font-size:12px;margin-top:3px;word-break:break-all}
    </style>`;
    (document.documentElement || document.body).appendChild(hostEl);
    return root;
  }

  // ---------- toast ----------
  function showToast({ title, detail, ok }) {
    const r = ui();
    r.querySelector('.toast')?.remove();
    const t = document.createElement('div');
    t.className = 'toast' + (ok ? '' : ' bad');
    const b = document.createElement('div'); b.textContent = title;
    if (detail) { const s = document.createElement('small'); s.textContent = detail; b.appendChild(s); }
    t.appendChild(b); r.appendChild(t);
    requestAnimationFrame(() => t.classList.add('show'));
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 250); }, ok ? 3000 : 6000);
  }
  chrome.runtime.onMessage.addListener(m => {
    if (m?.type === 'toast' && isTop) showToast(m);
    if (m?.type === 'mediaCount' && btn) btn.querySelector('.n').textContent = m.count || '';
  });

  // ---------- floating "download this video" button ----------
  let btn, menu, current, hideTimer, enabled = true;
  chrome.storage.sync.get({ floatingButton: true }, s => { enabled = s.floatingButton; });
  chrome.storage.onChanged.addListener(c => { if (c.floatingButton) enabled = c.floatingButton.newValue; });

  const icon = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 2v9M4 7l4 4 4-4M3 14h10"/></svg>';
  const fmtSize = n => !n ? '' : n > 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB';

  function place() {
    if (!current || !btn) return;
    const r = current.getBoundingClientRect();
    if (r.width < 160 || r.height < 90 || r.bottom < 0 || r.top > innerHeight) { btn.classList.remove('show'); return; }
    btn.style.top = Math.max(6, r.top + 10) + 'px';
    btn.style.left = Math.min(innerWidth - btn.offsetWidth - 6, r.right - btn.offsetWidth - 10) + 'px';
  }
  function showBtn(video) {
    if (!enabled) return;
    current = video; clearTimeout(hideTimer);
    const r = ui();
    if (!btn) {
      btn = document.createElement('button'); btn.className = 'btn';
      btn.innerHTML = `${icon}<span>下载到 NAS</span><span class="n"></span>`;
      btn.addEventListener('mouseenter', () => clearTimeout(hideTimer));
      btn.addEventListener('mouseleave', scheduleHide);
      btn.addEventListener('click', e => { e.stopPropagation(); openMenu(); });
      r.appendChild(btn);
      send({ type: 'getMedia' }).then(res => { if (res?.ok) btn.querySelector('.n').textContent = res.data.media.length || ''; });
    }
    btn.classList.add('show'); place();
  }
  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { if (!menu) btn?.classList.remove('show'); }, 1500);
  }
  function closeMenu() { menu?.remove(); menu = null; scheduleHide(); }

  async function openMenu() {
    if (menu) return closeMenu();
    const res = await send({ type: 'getMedia' });
    const data = res?.ok ? res.data : { media: [] };
    menu = document.createElement('div'); menu.className = 'menu';
    const add = (tag, name, size, item) => {
      const el = document.createElement('div'); el.className = 'it';
      el.innerHTML = '<span class="tag"></span><span class="nm"></span><span class="sz"></span>';
      el.children[0].textContent = tag; el.children[1].textContent = name; el.children[1].title = item.url; el.children[2].textContent = size;
      el.addEventListener('click', async () => { closeMenu(); await send({ type: 'send', items: [item] }); });
      menu.appendChild(el);
    };
    const h = document.createElement('div'); h.className = 'h'; h.textContent = '下载到懒猫 NAS'; menu.appendChild(h);
    add('自动解析', '此页面视频（最佳画质）', '', { url: location.href, kind: 'video' });
    for (const m of data.media) add(m.ext || m.kind, m.name, fmtSize(m.size), { url: m.url, kind: m.kind === 'stream' ? 'video' : 'file' });
    if (current?.currentSrc && /^https?:/i.test(current.currentSrc) && !data.media.some(m => m.url === current.currentSrc)) {
      add('视频源', current.currentSrc.split('/').pop().split('?')[0] || '当前视频', '', { url: current.currentSrc, kind: 'file' });
    }
    const r = btn.getBoundingClientRect();
    menu.style.top = r.bottom + 6 + 'px';
    menu.style.left = Math.max(6, Math.min(innerWidth - 446, r.right - 300)) + 'px';
    ui().appendChild(menu);
  }
  addEventListener('mousedown', e => { if (menu && !e.composedPath().includes(hostEl)) closeMenu(); }, true);

  let lastScan = 0;
  addEventListener('mouseover', e => {
    const t = e.target;
    if (t?.tagName !== 'VIDEO') { const now = performance.now(); if (now - lastScan < 150) return; lastScan = now; }
    if (t?.tagName === 'VIDEO') return showBtn(t);
    // many players overlay controls on top of the <video>: find a video under the pointer
    const v = [...document.querySelectorAll('video')].find(v => {
      const r = v.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (v) showBtn(v); else if (btn?.classList.contains('show') && !menu) scheduleHide();
  }, { passive: true, capture: true });
  addEventListener('scroll', place, { passive: true, capture: true });
  addEventListener('resize', place, { passive: true });
})();
