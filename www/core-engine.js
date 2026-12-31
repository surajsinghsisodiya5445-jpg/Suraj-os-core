/* CORE OS v5.0 — Fourth-Way Engine (Liquid Glass × Flux × One UI × Lumia Metro) */
(() => {
  'use strict';
  const PREFS_KEY = 'core_os_v5_prefs';
  const PIN_KEY = 'core_os_v5_pins';
  const WALL_KEY = 'core_os_v5_wall';
  const TILE_KEY = 'core_os_v5_tiles';

  const DEFAULT_PREFS = {
    dayNight: 'day',
    mode: 'liquid',
    hue: 218,
    focusMode: false,
    liveFlip: true,
    haptics: true,
    showSeconds: false,
    noBlur: false
  };

  let prefs = Object.assign({}, DEFAULT_PREFS, loadJson(PREFS_KEY, {}));
  let allApps = [];
  let pinnedPkgs = loadJson(PIN_KEY, ['com.suraj.theater', 'com.suraj.calc']);
  let tileSizes = loadJson(TILE_KEY, {});
  let sysInfo = { battery: 100, charging: false, tempC: 30, ramUsedPct: 45, ramAvailGb: 4, ramTotalGb: 8, storageFreeGb: 120, storageTotalGb: 256, storageUsedPct: 50, device: 'Core OS', torchOn: false };
  let flipStep = 0;
  let calcExpr = '';

  function loadJson(k, fb) { try { const r = localStorage.getItem(k); return r ? JSON.parse(r) : fb; } catch (e) { return fb; } }
  function saveJson(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function plugin() { return window.Capacitor?.Plugins?.CoreOs || null; }
  function esc(s) { return String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }
  function haptic(style = 'light') { if (prefs.haptics) plugin()?.triggerHaptic?.({ style }).catch(() => {}); }

  function showToast(msg) {
    const t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 1600);
  }

  function resolveDn() {
    if (prefs.dayNight === 'day' || prefs.dayNight === 'night') return prefs.dayNight;
    const h = new Date().getHours();
    return (h >= 6 && h < 18) ? 'day' : 'night';
  }

  function applyPrefs() {
    const dn = resolveDn();
    const html = document.documentElement;
    html.setAttribute('data-dn', dn);
    html.setAttribute('data-mode', prefs.mode);
    html.style.setProperty('--hue', String(prefs.hue));
    html.classList.toggle('no-blur', !!prefs.noBlur);
    saveJson(PREFS_KEY, prefs);

    document.querySelectorAll('[data-dn-btn]').forEach(b => b.classList.toggle('active', b.dataset.dnBtn === prefs.dayNight));
    document.querySelectorAll('[data-mode-btn]').forEach(b => b.classList.toggle('active', b.dataset.modeBtn === prefs.mode));
    document.querySelectorAll('[data-toggle]').forEach(el => el.classList.toggle('on', !!prefs[el.dataset.toggle]));
    const hs = document.getElementById('hueSlider'); if (hs) hs.value = prefs.hue;
    const fb = document.getElementById('btnFocusShade'); if (fb) fb.classList.toggle('on', !!prefs.focusMode);
    const hv = document.getElementById('tileHubVal'); if (hv) hv.textContent = prefs.mode.charAt(0).toUpperCase() + prefs.mode.slice(1);

    // Restore wallpaper if set
    const wp = document.getElementById('osWallpaper');
    const savedWall = localStorage.getItem(WALL_KEY);
    if (wp) {
      if (savedWall) wp.style.backgroundImage = `url(${savedWall})`;
      else wp.style.backgroundImage = '';
    }

    // Restore resized tiles
    Object.keys(tileSizes).forEach(id => {
      const el = document.getElementById(id);
      if (el) {
        el.classList.remove('span-2x1', 'span-2x2', 'span-4x1');
        el.classList.add(tileSizes[id]);
      }
    });

    plugin()?.setEcosystemTheme?.({
      themeJson: JSON.stringify({ dn, mode: prefs.mode, hue: prefs.hue, focus: prefs.focusMode, ts: Date.now() })
    }).catch(() => {});
  }

  function updateClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const hc = document.getElementById('heroClock');
    if (hc) hc.textContent = prefs.showSeconds ? `${hh}:${mm}:${ss}` : `${hh}:${mm}`;
    const hd = document.getElementById('heroDay');
    if (hd) hd.textContent = now.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  }

  function renderTelemetry() {
    const hs = document.getElementById('heroStat');
    if (hs) hs.textContent = `${sysInfo.charging ? '⚡ ' : ''}${sysInfo.battery}% • ${sysInfo.storageFreeGb} GB free`;

    const setTxt = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    const setW = (id, p) => { const e = document.getElementById(id); if (e) e.style.width = Math.min(100, Math.max(0, p)) + '%'; };

    setTxt('shBat', `${sysInfo.battery}% • ${sysInfo.tempC}°C`);
    setW('shBatBar', sysInfo.battery);
    setTxt('shRam', `${sysInfo.ramUsedPct}% (${sysInfo.ramAvailGb}/${sysInfo.ramTotalGb} GB free)`);
    setW('shRamBar', sysInfo.ramUsedPct);
    setTxt('shSto', `${sysInfo.storageFreeGb} GB free / ${sysInfo.storageTotalGb} GB`);
    setW('shStoBar', sysInfo.storageUsedPct);
    setTxt('shDev', `${sysInfo.device} • Android SDK ${sysInfo.sdk || ''}`);

    const tv = document.getElementById('tileTorchVal'); if (tv) tv.textContent = sysInfo.torchOn ? 'ON' : 'Off';
    const bt = document.getElementById('btnTorch'); if (bt) bt.classList.toggle('on', !!sysInfo.torchOn);
  }

  function runLiveTileFlip() {
    if (!prefs.liveFlip) return;
    const body = document.getElementById('tileSysBody');
    const k = document.getElementById('tileSysKicker');
    const v = document.getElementById('tileSysVal');
    const s = document.getElementById('tileSysSub');
    if (!body || !k || !v || !s) return;

    const frames = [
      { k: 'BATTERY LIVE', v: `${sysInfo.battery}%${sysInfo.charging ? ' ⚡' : ''}`, s: `${sysInfo.tempC}°C • Tap Control Center` },
      { k: 'MEMORY LIVE', v: `${sysInfo.ramUsedPct}% RAM`, s: `${sysInfo.ramAvailGb} GB available now` },
      { k: 'STORAGE LIVE', v: `${sysInfo.storageFreeGb} GB`, s: `Free of ${sysInfo.storageTotalGb} GB` }
    ];
    const f = frames[flipStep % frames.length];
    flipStep++;

    body.classList.add('flip-out');
    setTimeout(() => {
      k.textContent = f.k;
      v.textContent = f.v;
      s.textContent = f.s;
      body.classList.remove('flip-out');
    }, 260);
  }

  async function refreshSystem() {
    const p = plugin();
    if (p?.getSystemStatus) {
      try {
        const res = await p.getSystemStatus();
        if (res) sysInfo = Object.assign(sysInfo, res);
      } catch (e) {}
    }
    renderTelemetry();
  }

  function badgeFor(a) {
    const n = (a.name || '').toLowerCase();
    if (n.includes('theater')) return `<div class="app-badge theater">▶</div>`;
    if (n.includes('calc')) return `<div class="app-badge calc">±</div>`;
    if (n.includes('star') || n.includes('bill')) return `<div class="app-badge bill">₹</div>`;
    if (a.icon) return `<img src="${a.icon}" alt="">`;
    return `<div class="app-badge sys">${esc((a.name || 'OS').slice(0, 2).toUpperCase())}</div>`;
  }

  function makeHomeTile(a) {
    return `
      <div class="app-tile" onclick="window.CoreOS.launch('${esc(a.pkg)}')" oncontextmenu="event.preventDefault();window.CoreOS.togglePin('${esc(a.pkg)}')">
        <div class="app-sq">${badgeFor(a)}</div>
        <div class="app-name">${esc(a.name)}</div>
      </div>`;
  }

  function renderApps(filter = '') {
    // Home Screen: clean max 8 pinned/custom apps
    const homeList = allApps.filter(a => a.isCustom || pinnedPkgs.includes(a.pkg)).slice(0, 8);
    const homeEl = document.getElementById('homeAppsGrid');
    if (homeEl) homeEl.innerHTML = homeList.map(makeHomeTile).join('');

    const av = document.getElementById('tileAppsVal');
    if (av) av.textContent = `${allApps.length} Apps`;

    // Lumia Metro A–Z Grouped List
    const q = filter.trim().toLowerCase();
    const list = q ? allApps.filter(a => a.name.toLowerCase().includes(q) || a.pkg.toLowerCase().includes(q)) : allApps;
    const cnt = document.getElementById('appCountLbl');
    if (cnt) cnt.textContent = `${list.length} Apps`;

    const groups = {};
    list.forEach(a => {
      const ch = (a.name || '#').trim().charAt(0).toUpperCase();
      const key = /[A-Z]/.test(ch) ? ch : '#';
      if (!groups[key]) groups[key] = [];
      groups[key].push(a);
    });

    const letters = Object.keys(groups).sort();
    const metroEl = document.getElementById('metroAppsList');
    if (metroEl) {
      metroEl.innerHTML = letters.map(L => `
        <div id="sec_${L}">
          <div class="metro-letter" onclick="window.CoreOS.openAlpha()">${L}</div>
          ${groups[L].map(a => `
            <div class="metro-row" onclick="window.CoreOS.launch('${esc(a.pkg)}')">
              <div class="metro-ico">${badgeFor(a)}</div>
              <div class="metro-name">${esc(a.name)}</div>
              <div class="metro-pin" onclick="event.stopPropagation();window.CoreOS.togglePin('${esc(a.pkg)}')">${pinnedPkgs.includes(a.pkg) ? 'Pinned' : 'Pin'}</div>
            </div>
          `).join('')}
        </div>
      `).join('');
    }

    // Build Lumia A–Z Jump Grid
    const alphaGrid = document.getElementById('alphaGrid');
    if (alphaGrid) {
      const abc = '#ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
      alphaGrid.innerHTML = abc.map(L => `
        <button class="alpha-btn ${groups[L] ? 'has' : ''}" onclick="event.stopPropagation();window.CoreOS.jumpLetter('${L}')">${L}</button>
      `).join('');
    }
  }

  async function loadApps() {
    const p = plugin();
    if (p?.getInstalledApps) {
      try {
        const res = await p.getInstalledApps();
        if (Array.isArray(res?.apps)) allApps = res.apps;
      } catch (e) {}
    }
    if (!allApps.length) {
      allApps = [
        { pkg: 'com.suraj.theater', name: 'THEATER', icon: '', isCustom: true },
        { pkg: 'com.suraj.calc', name: 'Pro Calc', icon: '', isCustom: true },
        { pkg: 'com.android.dialer', name: 'Phone', icon: '', isCustom: false },
        { pkg: 'com.android.chrome', name: 'Chrome', icon: '', isCustom: false },
        { pkg: 'com.whatsapp', name: 'WhatsApp', icon: '', isCustom: false },
        { pkg: 'com.android.camera', name: 'Camera', icon: '', isCustom: false }
      ];
    }
    renderApps();
  }

  function goPage(idx, instant = false) {
    const p = document.getElementById('pager');
    if (p) p.scrollTo({ left: idx * window.innerWidth, behavior: instant ? 'auto' : 'smooth' });
    document.querySelectorAll('.p-dot').forEach((d, i) => d.classList.toggle('on', i === idx));
  }

  // Swipe-Down Gesture on Home Screen to open Liquid Glass Control Shade
  let touchStartY = 0;
  const homePage = document.getElementById('homePage');
  if (homePage) {
    homePage.addEventListener('touchstart', e => { touchStartY = e.touches[0].clientY; }, { passive: true });
    homePage.addEventListener('touchend', e => {
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (dy > 90 && homePage.scrollTop <= 2) {
        haptic('medium');
        document.getElementById('controlShade')?.classList.add('open');
        refreshSystem();
      }
    }, { passive: true });
  }

  window.__coreHandleBack = () => {
    const sh = document.getElementById('controlShade');
    if (sh?.classList.contains('open')) { sh.classList.remove('open'); return 'shade'; }
    const ao = document.getElementById('alphaOverlay');
    if (ao?.classList.contains('open')) { ao.classList.remove('open'); return 'alpha'; }
    goPage(1);
    return 'home';
  };

  window.CoreOS = {
    goPage,
    toggleShade: (open) => {
      haptic('light');
      const sh = document.getElementById('controlShade');
      if (sh) sh.classList.toggle('open', open);
      if (open) refreshSystem();
    },
    toggleTorch: async () => {
      haptic('medium');
      const p = plugin();
      if (p?.toggleTorch) {
        try {
          const r = await p.toggleTorch({});
          sysInfo.torchOn = !!r?.on;
          renderTelemetry();
          showToast('Torch: ' + (sysInfo.torchOn ? 'ON' : 'OFF'));
          return;
        } catch (e) {}
      }
      sysInfo.torchOn = !sysInfo.torchOn;
      renderTelemetry();
      showToast('Torch: ' + (sysInfo.torchOn ? 'ON' : 'OFF'));
    },
    cycleTileSize: (id) => {
      haptic('heavy');
      const order = ['span-2x1', 'span-2x2', 'span-4x1'];
      const cur = tileSizes[id] || 'span-2x1';
      const next = order[(order.indexOf(cur) + 1) % order.length];
      tileSizes[id] = next;
      saveJson(TILE_KEY, tileSizes);
      applyPrefs();
      showToast('Tile Resized');
    },
    launch: (pkg) => { haptic('light'); plugin()?.launchApp?.({ pkg }).catch(() => showToast('Opening')); },
    togglePin: (pkg) => {
      haptic('medium');
      pinnedPkgs = pinnedPkgs.includes(pkg) ? pinnedPkgs.filter(x => x !== pkg) : [...pinnedPkgs, pkg];
      saveJson(PIN_KEY, pinnedPkgs); renderApps(document.getElementById('omniInput')?.value || '');
      showToast(pinnedPkgs.includes(pkg) ? 'Pinned to Home' : 'Unpinned');
    },
    openAlpha: () => { haptic('light'); document.getElementById('alphaOverlay')?.classList.add('open'); },
    closeAlpha: () => { document.getElementById('alphaOverlay')?.classList.remove('open'); },
    jumpLetter: (L) => {
      haptic('light');
      document.getElementById('alphaOverlay')?.classList.remove('open');
      document.getElementById('sec_' + L)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    onOmniSearch: (val) => {
      const s = String(val || '').trim();
      const cb = document.getElementById('calcBanner');
      if (cb) {
        if (/^[0-9+\-*/().\s]+$/.test(s) && /[+\-*/]/.test(s)) {
          try { const ans = Function('"use strict";return (' + s + ')')(); cb.textContent = Number.isFinite(ans) ? `= ${ans}` : ''; cb.style.display = Number.isFinite(ans) ? 'block' : 'none'; } catch (e) { cb.style.display = 'none'; }
        } else cb.style.display = 'none';
      }
      renderApps(s);
    },
    cAct: (k) => {
      haptic('light');
      const sc = document.getElementById('calcScreen');
      if (k === 'C') { calcExpr = ''; if (sc) sc.textContent = '0'; return; }
      if (k === '+5%' || k === '+18%') {
        try {
          const base = Number(Function('"use strict";return (' + (calcExpr || '0') + ')')());
          const mult = k === '+5%' ? 1.05 : 1.18;
          calcExpr = String(Math.round(base * mult * 100) / 100);
          if (sc) sc.textContent = calcExpr;
        } catch (e) {}
        return;
      }
      if (k === '=') {
        try {
          const ans = Function('"use strict";return (' + (calcExpr || '0') + ')')();
          calcExpr = Number.isFinite(ans) ? String(Math.round(ans * 1000) / 1000) : '0';
          if (sc) sc.textContent = calcExpr;
        } catch (e) { calcExpr = ''; if (sc) sc.textContent = 'Error'; }
        return;
      }
      calcExpr += k;
      if (sc) sc.textContent = calcExpr;
    },
    pickWallpaper: (input) => {
      const file = input?.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try { localStorage.setItem(WALL_KEY, reader.result); applyPrefs(); showToast('Wallpaper Applied'); }
        catch (e) { showToast('Image too large'); }
      };
      reader.readAsDataURL(file);
    },
    clearWallpaper: () => { localStorage.removeItem(WALL_KEY); applyPrefs(); showToast('Aurora Restored'); },
    setDayNight: (v) => { haptic('light'); prefs.dayNight = v; applyPrefs(); },
    setMode: (m) => { haptic('light'); prefs.mode = m; applyPrefs(); showToast(m.toUpperCase()); },
    setHue: (h) => { prefs.hue = Number(h); applyPrefs(); },
    toggle: (k) => { haptic('medium'); prefs[k] = !prefs[k]; applyPrefs(); updateClock(); },
    openSys: (panel) => { haptic('light'); plugin()?.openSystemSettings?.({ panel }).catch(() => {}); },
    refreshApps: () => { haptic('light'); loadApps(); showToast('Refreshed'); },
    exportBackup: () => {
      const data = JSON.stringify({ prefs, pinnedPkgs, tileSizes });
      navigator.clipboard?.writeText(data).then(() => showToast('Backup Copied')).catch(() => showToast('Backup Ready'));
    },
    resetAll: () => {
      localStorage.removeItem(PREFS_KEY); localStorage.removeItem(TILE_KEY); localStorage.removeItem(WALL_KEY);
      prefs = Object.assign({}, DEFAULT_PREFS); tileSizes = {}; applyPrefs(); showToast('OS Reset');
    }
  };

  // Boot on Center Page (Home = index 1)
  applyPrefs();
  updateClock();
  refreshSystem();
  loadApps();
  requestAnimationFrame(() => goPage(1, true));

  setInterval(updateClock, 1000);
  setInterval(refreshSystem, 20000);
  setInterval(runLiveTileFlip, 4500);

  const pager = document.getElementById('pager');
  if (pager) {
    pager.addEventListener('scroll', () => {
      const idx = Math.round(pager.scrollLeft / window.innerWidth);
      document.querySelectorAll('.p-dot').forEach((d, i) => d.classList.toggle('on', i === idx));
    }, { passive: true });
  }
})();
