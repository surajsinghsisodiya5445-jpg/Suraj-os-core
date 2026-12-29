/* ============================================================================
   SURAJ OS CORE — LAYER 1 MODULAR ENGINE (core-engine.js)
   - Self-healing storage, 2-stage 120fps icon hydration, fuzzy+initials search
   - Auto-detected "My Custom Apps" Suite, smart predictive ranking
   - Pluggable Theme/Animation Hooks (window.CoreThemeEngine)
   - 1-step Android Back Swipe + Draggable Handle Physics + Offline Error Log
   ============================================================================ */
(() => {
  'use strict';

  /* ===== 1. OFFLINE ERROR LOG & CRASH CATCHER ===== */
  const ERR_KEY = 'oscore_js_err_logs';
  const ERR_MAX = 40;

  function loadJsErrLogs() {
    try {
      const raw = localStorage.getItem(ERR_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter(x => x && typeof x === 'object' && x.msg) : [];
    } catch (e) { return []; }
  }

  function recordJsError(tag, errOrMsg, detail = '') {
    try {
      const rawTag = String(tag || 'JS').slice(0, 48);
      const msg = String((errOrMsg && errOrMsg.message) ? errOrMsg.message : (errOrMsg || 'Unknown error')).slice(0, 260);
      let det = String(detail || (errOrMsg && errOrMsg.stack) || '').replace(/\s+/g, ' ').trim();
      if (det.length > 260) det = det.slice(0, 260);
      const now = Date.now();
      const arr = loadJsErrLogs();
      if (arr.length && arr[0].tag === rawTag && arr[0].msg === msg && (now - Number(arr[0].ts || 0)) < 10000) {
        arr[0].count = Number(arr[0].count || 1) + 1;
        arr[0].ts = now;
      } else {
        arr.unshift({ ts: now, source: 'JS', tag: rawTag, msg, detail: det, count: 1 });
        if (arr.length > ERR_MAX) arr.length = ERR_MAX;
      }
      localStorage.setItem(ERR_KEY, JSON.stringify(arr));
    } catch (e) {}
  }

  window.addEventListener('error', (ev) => {
    const loc = ev.filename ? `${ev.filename.split('/').pop()}:${ev.lineno || 0}` : '';
    recordJsError('JS_ERROR', ev.error || ev.message, loc);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason;
    recordJsError('PROMISE_ERR', (r && r.message) ? r.message : String(r || 'Rejection'), (r && r.stack) || '');
  });

  /* ===== 2. SELF-HEALING SAFE STORAGE ===== */
  function safeLoad(key, fallback, validator) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      if (validator && !validator(parsed)) return fallback;
      return parsed;
    } catch (e) {
      try { localStorage.removeItem(key); } catch (_) {}
      return fallback;
    }
  }
  function safeSave(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { recordJsError('safeSave:' + key, e); }
  }

  const DEFAULT_PREFS = {
    useSystemWallpaper: true,
    showMySuite: true,
    showSystemAppsInDrawer: true,
    haptic: true,
    skinId: 'core-base'
  };

  let prefs = Object.assign({}, DEFAULT_PREFS, safeLoad('oscore_prefs', {}, o => o && typeof o === 'object' && !Array.isArray(o)));
  let pinnedPkgs = safeLoad('oscore_pinned', [], Array.isArray).filter(x => typeof x === 'string');
  let dockPkgs = safeLoad('oscore_dock', [], Array.isArray).filter(x => typeof x === 'string');
  let customSuitePkgs = safeLoad('oscore_suite', [], Array.isArray).filter(x => typeof x === 'string');
  let hiddenPkgs = safeLoad('oscore_hidden', [], Array.isArray).filter(x => typeof x === 'string');
  let usageStats = safeLoad('oscore_usage', {}, o => o && typeof o === 'object' && !Array.isArray(o));

  /* ===== 3. PLUGGABLE THEME & ANIMATION HOOK REGISTRY ===== */
  window.CoreThemeEngine = {
    skinId: prefs.skinId || 'core-base',
    hooks: {
      onHomeEnter: null,
      onDrawerOpen: null,
      onDrawerClose: null,
      onAppLaunch: null,
      onBackStep: null
    },
    registerSkin(id, hooksObj) {
      this.skinId = id || 'custom';
      if (hooksObj && typeof hooksObj === 'object') {
        Object.assign(this.hooks, hooksObj);
      }
      document.documentElement.dataset.skin = this.skinId;
    },
    emit(name, payload) {
      try {
        const fn = this.hooks[name];
        if (typeof fn === 'function') fn(payload);
      } catch (e) { recordJsError('skinHook:' + name, e); }
    }
  };

  /* ===== 4. RUNTIME STATE & DEMO FALLBACK (For Browser Preview) ===== */
  const DEMO_APPS = [
    { packageName: 'com.suraj.wpphone', activityName: '', label: 'Phone', versionCode: 1, isSystem: false, isCustom: true },
    { packageName: 'com.suraj.newstarwaves', activityName: '', label: 'NEW STAR WAVES', versionCode: 1, isSystem: false, isCustom: true },
    { packageName: 'com.suraj.cinema', activityName: '', label: 'New Cinema', versionCode: 1, isSystem: false, isCustom: true },
    { packageName: 'com.suraj.designvault', activityName: '', label: 'Design Vault', versionCode: 1, isSystem: false, isCustom: true },
    { packageName: 'com.whatsapp', activityName: '', label: 'WhatsApp', versionCode: 1, isSystem: false, isCustom: false },
    { packageName: 'com.sec.android.app.camera', activityName: '', label: 'Camera', versionCode: 1, isSystem: true, isCustom: false },
    { packageName: 'com.sec.android.gallery3d', activityName: '', label: 'Gallery', versionCode: 1, isSystem: true, isCustom: false },
    { packageName: 'com.apple.android.music', activityName: '', label: 'Apple Music', versionCode: 1, isSystem: false, isCustom: false },
    { packageName: 'com.google.android.youtube', activityName: '', label: 'YouTube', versionCode: 1, isSystem: false, isCustom: false },
    { packageName: 'com.android.settings', activityName: '', label: 'Settings', versionCode: 1, isSystem: true, isCustom: false }
  ];

  let allApps = [];
  let appByPkg = new Map();
  let searchIndex = [];
  const iconDataCache = new Map();
  const iconInFlight = new Set();
  let activeContextApp = null;
  let torchState = false;

  const GRADS = [
    'linear-gradient(135deg,#007AFF,#5856D6)',
    'linear-gradient(135deg,#10B981,#06B6D4)',
    'linear-gradient(135deg,#F59E0B,#EF4444)',
    'linear-gradient(135deg,#EC4899,#8B5CF6)',
    'linear-gradient(135deg,#0EA5E9,#2563EB)'
  ];

  function plugin() { return window.Capacitor?.Plugins?.OsCore || null; }
  function esc(s) { return String(s || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }
  function initials(name) {
    const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts[0][0] + (parts[1] ? parts[1][0] : '')).toUpperCase();
  }
  function gradFor(str) {
    let h = 0; const s = String(str || '');
    for (let i = 0; i < s.length; i++) h = s.charCodeAt(i) + ((h << 5) - h);
    return GRADS[Math.abs(h) % GRADS.length];
  }
  function buzz() { if (prefs.haptic && navigator.vibrate) { try { navigator.vibrate(9); } catch (e) {} } }
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(el._t);
    el._t = setTimeout(() => el.classList.remove('show'), 2100);
  }

  /* ===== 5. APP INDEXING & SMART DEFAULTS ===== */
  function rebuildAppIndex() {
    appByPkg.clear();
    searchIndex = [];
    for (let i = 0; i < allApps.length; i++) {
      const a = allApps[i];
      if (!a || !a.packageName) continue;
      appByPkg.set(a.packageName, a);
      const low = String(a.label || a.packageName).toLowerCase();
      const words = low.split(/\s+/).filter(Boolean);
      searchIndex.push({
        app: a,
        low,
        pkgLow: a.packageName.toLowerCase(),
        init: words.map(w => w[0]).join('')
      });
    }
    ensureSmartInitialLayout();
  }

  function ensureSmartInitialLayout() {
    if (!dockPkgs.length && allApps.length) {
      const want = [
        a => a.packageName === 'com.suraj.wpphone' || a.label.toLowerCase() === 'phone',
        a => a.packageName.includes('whatsapp'),
        a => a.packageName.includes('camera'),
        a => a.packageName.includes('chrome') || a.packageName.includes('browser') || a.packageName.includes('gallery')
      ];
      const picks = [];
      want.forEach(pred => {
        const hit = allApps.find(a => pred(a) && !picks.includes(a.packageName));
        if (hit) picks.push(hit.packageName);
      });
      for (let i = 0; i < allApps.length && picks.length < 4; i++) {
        if (!picks.includes(allApps[i].packageName)) picks.push(allApps[i].packageName);
      }
      dockPkgs = picks.slice(0, 4);
      safeSave('oscore_dock', dockPkgs);
    }
    if (!pinnedPkgs.length && allApps.length) {
      pinnedPkgs = allApps
        .filter(a => !dockPkgs.includes(a.packageName) && !hiddenPkgs.includes(a.packageName))
        .slice(0, 12)
        .map(a => a.packageName);
      safeSave('oscore_pinned', pinnedPkgs);
    }
  }

  function getMySuiteApps() {
    const out = [];
    const seen = new Set();
    customSuitePkgs.forEach(pkg => {
      const a = appByPkg.get(pkg);
      if (a && !seen.has(pkg) && !hiddenPkgs.includes(pkg)) { seen.add(pkg); out.push(a); }
    });
    allApps.forEach(a => {
      if (a.isCustom && !seen.has(a.packageName) && !hiddenPkgs.includes(a.packageName)) {
        seen.add(a.packageName);
        out.push(a);
      }
    });
    return out;
  }

  /* ===== 6. TWO-STAGE 120FPS BATCHED ICON HYDRATION ===== */
  async function hydrateIconsFor(pkgList) {
    const p = plugin();
    if (!p?.getAppIcons) return;
    const needed = [];
    for (let i = 0; i < pkgList.length; i++) {
      const pkg = pkgList[i];
      if (!pkg || iconDataCache.has(pkg) || iconInFlight.has(pkg)) continue;
      iconInFlight.add(pkg);
      needed.push(pkg);
    }
    if (!needed.length) return;

    const BATCH = 18;
    for (let i = 0; i < needed.length; i += BATCH) {
      const slice = needed.slice(i, i + BATCH);
      try {
        const res = await p.getAppIcons({ packages: slice });
        const map = res?.icons || {};
        requestAnimationFrame(() => {
          Object.keys(map).forEach(pkg => {
            const uri = map[pkg];
            if (!uri) return;
            iconDataCache.set(pkg, uri);
            document.querySelectorAll(`.app-ico-box[data-ico-pkg="${CSS.escape(pkg)}"]`).forEach(box => {
              box.style.background = 'transparent';
              box.innerHTML = `<img src="${uri}" alt="" decoding="async">`;
            });
          });
        });
      } catch (e) {
        recordJsError('getAppIcons', e);
      } finally {
        slice.forEach(pkg => iconInFlight.delete(pkg));
      }
    }
  }

  function renderIconInner(app) {
    const uri = iconDataCache.get(app.packageName);
    if (uri) return `<div class="app-ico-box" data-ico-pkg="${esc(app.packageName)}" style="background:transparent;"><img src="${uri}" alt="" decoding="async"></div>`;
    return `<div class="app-ico-box" data-ico-pkg="${esc(app.packageName)}" style="background:${gradFor(app.label)};">${esc(initials(app.label))}</div>`;
  }

  /* ===== 7. RENDER HOME, SUITE, DOCK & DRAWER ===== */
  function renderHome() {
    document.body.classList.toggle('mode-wallpaper', !!prefs.useSystemWallpaper);
    document.body.classList.toggle('mode-solid', !prefs.useSystemWallpaper);

    // My Custom Apps Suite
    const suiteApps = prefs.showMySuite ? getMySuiteApps() : [];
    const suiteWrap = document.getElementById('suiteSection');
    const suiteRow = document.getElementById('suiteRow');
    if (suiteApps.length) {
      suiteWrap.style.display = 'block';
      suiteRow.innerHTML = suiteApps.slice(0, 8).map(a => `
        <div class="app-tile" data-pkg="${esc(a.packageName)}">
          ${renderIconInner(a)}
          <div class="app-lbl">${esc(a.label)}</div>
        </div>`).join('');
    } else {
      suiteWrap.style.display = 'none';
    }

    // Pinned Home Apps
    const pinnedApps = pinnedPkgs
      .map(pkg => appByPkg.get(pkg))
      .filter(a => a && !hiddenPkgs.includes(a.packageName));
    const gridEl = document.getElementById('homeGrid');
    if (pinnedApps.length) {
      gridEl.innerHTML = pinnedApps.map(a => `
        <div class="app-tile" data-pkg="${esc(a.packageName)}">
          ${renderIconInner(a)}
          <div class="app-lbl">${esc(a.label)}</div>
        </div>`).join('');
    } else {
      gridEl.innerHTML = '<div style="grid-column:1/-1;text-align:center;color:var(--muted);padding:26px 8px;font-size:13px;">Swipe up or tap Apps to pin your favorites</div>';
    }

    // Bottom Dock (4 apps + 1 Drawer button)
    const dockApps = dockPkgs
      .map(pkg => appByPkg.get(pkg))
      .filter(Boolean)
      .slice(0, 4);
    const dockEl = document.getElementById('coreDock');
    dockEl.innerHTML = dockApps.map(a => `
      <div class="dock-tile" data-pkg="${esc(a.packageName)}">
        ${renderIconInner(a)}
      </div>`).join('') + `
      <button class="drawer-pill-btn" id="btnOpenDrawer" onclick="window.CoreOS.openDrawer()" title="All Apps">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="6" cy="6" r="1.8"/><circle cx="12" cy="6" r="1.8"/><circle cx="18" cy="6" r="1.8"/>
          <circle cx="6" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18" cy="12" r="1.8"/>
          <circle cx="6" cy="18" r="1.8"/><circle cx="12" cy="18" r="1.8"/><circle cx="18" cy="18" r="1.8"/>
        </svg>
      </button>`;

    const visiblePkgs = [...suiteApps, ...pinnedApps, ...dockApps].map(a => a.packageName);
    hydrateIconsFor(visiblePkgs);
  }

  function scoreAppForNow(pkg) {
    const u = usageStats[pkg];
    if (!u) return 0;
    const hr = new Date().getHours();
    const slot = hr < 12 ? 0 : (hr < 17 ? 1 : 2);
    const slotHits = (u.slots && u.slots[slot]) ? u.slots[slot] : 0;
    return (u.count || 0) + slotHits * 2.5;
  }

  function renderDrawer() {
    const q = (document.getElementById('drawerSearch')?.value || '').trim().toLowerCase();
    const listEl = document.getElementById('drawerList');
    let hits = [];

    if (!q) {
      hits = allApps.filter(a => !hiddenPkgs.includes(a.packageName) && (prefs.showSystemAppsInDrawer || !a.isSystem || a.isCustom));
      hits.sort((a, b) => {
        if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
        const sa = scoreAppForNow(a.packageName), sb = scoreAppForNow(b.packageName);
        if (sa !== sb) return sb - sa;
        return a.label.localeCompare(b.label);
      });
    } else {
      for (let i = 0; i < searchIndex.length; i++) {
        const it = searchIndex[i];
        if (hiddenPkgs.includes(it.app.packageName)) continue;
        if (it.low.includes(q) || it.init.startsWith(q) || it.pkgLow.includes(q)) {
          hits.push(it.app);
        }
      }
      hits.sort((a, b) => {
        const as = a.label.toLowerCase().startsWith(q) ? 1 : 0;
        const bs = b.label.toLowerCase().startsWith(q) ? 1 : 0;
        if (as !== bs) return bs - as;
        return scoreAppForNow(b.packageName) - scoreAppForNow(a.packageName);
      });
    }

    document.getElementById('drawerCount').textContent = `${hits.length} apps`;
    if (!hits.length) {
      listEl.innerHTML = '<div style="padding:28px;text-align:center;color:var(--muted);">No matching apps</div>';
      return;
    }

    listEl.innerHTML = hits.map(a => `
      <div class="drawer-row" data-pkg="${esc(a.packageName)}">
        ${renderIconInner(a)}
        <div class="drawer-row-mid">
          <div class="drawer-row-name">${esc(a.label)}${a.isCustom ? '<span class="badge-custom">MY APP</span>' : ''}</div>
          <div class="drawer-row-pkg">${esc(a.packageName)}</div>
        </div>
      </div>`).join('');

    hydrateIconsFor(hits.slice(0, 45).map(a => a.packageName));
  }

  /* ===== 8. LAUNCH & USAGE LEARNING ===== */
  async function launchPackage(pkg) {
    const app = appByPkg.get(pkg);
    if (!app) return;
    buzz();
    window.CoreThemeEngine.emit('onAppLaunch', app);

    // Offline predictive usage counter (time-of-day aware)
    const hr = new Date().getHours();
    const slot = hr < 12 ? 0 : (hr < 17 ? 1 : 2);
    const cur = usageStats[pkg] || { count: 0, lastTs: 0, slots: [0, 0, 0] };
    cur.count = (cur.count || 0) + 1;
    cur.lastTs = Date.now();
    if (!Array.isArray(cur.slots) || cur.slots.length !== 3) cur.slots = [0, 0, 0];
    cur.slots[slot] = (cur.slots[slot] || 0) + 1;
    usageStats[pkg] = cur;
    safeSave('oscore_usage', usageStats);

    const p = plugin();
    if (p?.launchApp) {
      try {
        await p.launchApp({ packageName: app.packageName, activityName: app.activityName || '' });
        return;
      } catch (e) {
        recordJsError('launchApp', e);
        showToast('Could not open ' + app.label);
        return;
      }
    }
    showToast('Launching ' + app.label);
  }

  /* ===== 9. APP ACTIONS SHEET (LONG-PRESS ANY APP) ===== */
  function openAppActions(pkg) {
    const app = appByPkg.get(pkg);
    if (!app) return;
    buzz();
    activeContextApp = app;
    document.getElementById('actAppTitle').textContent = app.label;
    document.getElementById('actAppPkg').textContent = app.packageName;
    document.getElementById('actPinLbl').textContent = pinnedPkgs.includes(pkg) ? 'Unpin from Home' : 'Pin to Home';
    document.getElementById('actDockLbl').textContent = dockPkgs.includes(pkg) ? 'Remove from Dock' : 'Add to Bottom Dock';
    document.getElementById('actSuiteLbl').textContent = customSuitePkgs.includes(pkg) ? 'Remove from My Apps' : 'Add to My Apps Strip';
    openSheet('appActionSheet');
  }

  function runAppAction(act) {
    if (!activeContextApp) return;
    const pkg = activeContextApp.packageName;
    const p = plugin();
    buzz();
    if (act === 'pin') {
      if (pinnedPkgs.includes(pkg)) { pinnedPkgs = pinnedPkgs.filter(x => x !== pkg); showToast('Unpinned'); }
      else { pinnedPkgs.push(pkg); showToast('Pinned to Home'); }
      safeSave('oscore_pinned', pinnedPkgs);
      renderHome();
    } else if (act === 'dock') {
      if (dockPkgs.includes(pkg)) { dockPkgs = dockPkgs.filter(x => x !== pkg); showToast('Removed from Dock'); }
      else {
        dockPkgs = [pkg, ...dockPkgs.filter(x => x !== pkg)].slice(0, 4);
        showToast('Added to Dock');
      }
      safeSave('oscore_dock', dockPkgs);
      renderHome();
    } else if (act === 'suite') {
      if (customSuitePkgs.includes(pkg)) { customSuitePkgs = customSuitePkgs.filter(x => x !== pkg); showToast('Removed from My Apps'); }
      else { customSuitePkgs.unshift(pkg); showToast('Added to My Apps'); }
      safeSave('oscore_suite', customSuitePkgs);
      renderHome();
    } else if (act === 'hide') {
      if (!hiddenPkgs.includes(pkg)) hiddenPkgs.push(pkg);
      pinnedPkgs = pinnedPkgs.filter(x => x !== pkg);
      safeSave('oscore_hidden', hiddenPkgs);
      safeSave('oscore_pinned', pinnedPkgs);
      renderHome(); renderDrawer();
      showToast('App hidden (Core Settings → Hidden)');
    } else if (act === 'info') {
      if (p?.openAppInfo) p.openAppInfo({ packageName: pkg }).catch(e => recordJsError('openAppInfo', e));
      else showToast('App Info (APK only)');
    } else if (act === 'uninstall') {
      if (p?.uninstallApp) p.uninstallApp({ packageName: pkg }).catch(e => recordJsError('uninstallApp', e));
      else showToast('Uninstall (APK only)');
    }
    closeSheet('appActionSheet');
  }

  /* ===== 10. DRAWER, SHEETS, SETTINGS & PULSE ===== */
  function openDrawer(focusSearch = false) {
    buzz();
    const ov = document.getElementById('drawerOverlay');
    const inp = document.getElementById('drawerSearch');
    if (inp) inp.value = '';
    renderDrawer();
    ov.classList.remove('dragging', 'snap-back');
    ov.style.transform = '';
    ov.style.opacity = '';
    ov.classList.add('open');
    window.CoreThemeEngine.emit('onDrawerOpen');
    if (focusSearch && inp) inp.focus();
  }

  function closeDrawer() {
    const ov = document.getElementById('drawerOverlay');
    if (!ov || !ov.classList.contains('open')) return;
    document.getElementById('drawerSearch')?.blur();
    ov.classList.remove('dragging', 'snap-back');
    void ov.offsetHeight;
    ov.style.transform = '';
    ov.style.opacity = '';
    ov.classList.remove('open');
    window.CoreThemeEngine.emit('onDrawerClose');
  }

  function openSheet(id) {
    const bg = document.getElementById(id);
    if (!bg) return;
    const sheet = bg.querySelector('.sheet');
    bg.classList.remove('dragging', 'snap-back');
    if (sheet) sheet.style.transform = '';
    bg.style.opacity = '';
    bg.classList.add('open');
  }

  function closeSheet(id) {
    const bg = document.getElementById(id);
    if (!bg) return;
    const sheet = bg.querySelector('.sheet');
    bg.classList.remove('dragging', 'snap-back');
    if (sheet) { void sheet.offsetHeight; sheet.style.transform = ''; }
    bg.style.opacity = '';
    bg.classList.remove('open');
  }

  async function openSettingsSheet() {
    buzz();
    refreshSettingsUi();
    openSheet('settingsSheet');
    await checkDefaultLauncherStatus();
  }

  function refreshSettingsUi() {
    document.getElementById('setWallVal').textContent = prefs.useSystemWallpaper ? 'ON' : 'OFF';
    document.getElementById('setSuiteVal').textContent = prefs.showMySuite ? 'ON' : 'OFF';
    document.getElementById('setSysAppsVal').textContent = prefs.showSystemAppsInDrawer ? 'ON' : 'OFF';
    document.getElementById('setHiddenVal').textContent = `${hiddenPkgs.length} hidden`;
  }

  function togglePref(k) {
    buzz();
    prefs[k] = !prefs[k];
    safeSave('oscore_prefs', prefs);
    refreshSettingsUi();
    renderHome();
    renderDrawer();
  }

  function unhideAllApps() {
    buzz();
    hiddenPkgs = [];
    safeSave('oscore_hidden', hiddenPkgs);
    refreshSettingsUi();
    renderHome();
    renderDrawer();
    showToast('All hidden apps restored');
  }

  async function checkDefaultLauncherStatus() {
    const p = plugin();
    const btn = document.getElementById('btnDefLauncher');
    if (!btn || !p?.isDefaultLauncher) return;
    try {
      const res = await p.isDefaultLauncher();
      btn.textContent = res?.isDefault ? 'Active ✓' : 'Set Default';
    } catch (e) {}
  }

  async function requestDefaultLauncher() {
    buzz();
    const p = plugin();
    if (p?.requestDefaultLauncher) {
      try { await p.requestDefaultLauncher(); } catch (e) { recordJsError('reqDefault', e); }
    } else {
      showToast('Settings → Apps → Default apps → Home app');
    }
  }

  async function toggleTorch() {
    buzz();
    const p = plugin();
    const btn = document.getElementById('btnTorch');
    if (p?.toggleFlashlight) {
      try {
        const res = await p.toggleFlashlight();
        torchState = !!res?.torchOn;
      } catch (e) { recordJsError('torch', e); }
    } else {
      torchState = !torchState;
    }
    if (btn) btn.classList.toggle('on', torchState);
    showToast(torchState ? 'Torch ON' : 'Torch OFF');
  }

  async function openSystemPanel(panel) {
    buzz();
    const p = plugin();
    if (p?.openSystemPanel) {
      try { await p.openSystemPanel({ panel }); } catch (e) { recordJsError('panel:' + panel, e); }
    } else {
      showToast('System ' + panel);
    }
  }

  async function refreshAppsFromDevice(silent = false) {
    const p = plugin();
    if (p?.getInstalledApps) {
      try {
        const res = await p.getInstalledApps();
        if (Array.isArray(res?.apps) && res.apps.length) {
          allApps = res.apps;
        }
      } catch (e) { recordJsError('getInstalledApps', e); }
    }
    if (!allApps.length) allApps = DEMO_APPS.slice();
    rebuildAppIndex();
    renderHome();
    if (document.getElementById('drawerOverlay').classList.contains('open')) renderDrawer();
    if (!silent) showToast(`Synced ${allApps.length} apps`);
  }

  async function refreshSystemPulse() {
    const now = new Date();
    const hh = now.getHours();
    const h12 = (hh % 12) || 12;
    const mm = String(now.getMinutes()).padStart(2, '0');
    document.getElementById('clockTime').textContent = `${h12}:${mm}`;
    document.getElementById('clockDate').textContent = now.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

    const p = plugin();
    if (!p?.getSystemPulse) return;
    try {
      const res = await p.getSystemPulse();
      if (typeof res?.batteryPct === 'number' && res.batteryPct >= 0) {
        document.getElementById('chipBattery').textContent = `${res.charging ? '⚡ ' : ''}${res.batteryPct}%`;
      }
      if (res?.network) {
        document.getElementById('chipNet').textContent = res.network;
      }
    } catch (e) {}
  }

  /* ===== 11. BACKUP & OFFLINE ERROR LOG SHEET ===== */
  async function exportCoreBackup() {
    buzz();
    const payload = JSON.stringify({ version: 1, exportedAt: Date.now(), prefs, pinnedPkgs, dockPkgs, customSuitePkgs, hiddenPkgs, usageStats }, null, 2);
    const p = plugin();
    if (p?.saveExportFile) {
      try {
        const res = await p.saveExportFile({ fileName: 'core-os-backup.json', content: payload, mimeType: 'application/json' });
        if (res?.saved) { showToast('Saved: ' + res.location); return; }
      } catch (e) { recordJsError('exportBackup', e); }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    a.download = 'core-os-backup.json';
    a.click();
    showToast('Backup exported');
  }

  async function fetchCombinedErrors() {
    const jsLogs = loadJsErrLogs();
    let nativeLogs = [], appVersion = '1.0', versionCode = 1, deviceInfo = navigator.userAgent.slice(0, 80);
    const p = plugin();
    if (p?.getErrorLogs) {
      try {
        const res = await p.getErrorLogs();
        appVersion = res?.appVersion || appVersion;
        versionCode = Number(res?.versionCode || 1);
        deviceInfo = res?.deviceInfo || deviceInfo;
        const parsed = res?.logsJson ? JSON.parse(res.logsJson) : [];
        if (Array.isArray(parsed)) nativeLogs = parsed.filter(x => x && x.msg);
      } catch (e) {}
    }
    const merged = [...nativeLogs, ...jsLogs].sort((a, b) => Number(b.ts || 0) - Number(a.ts || 0));
    return { appVersion, versionCode, deviceInfo, merged, nativeCount: nativeLogs.length, jsCount: jsLogs.length };
  }

  async function openErrorLogSheet() {
    buzz();
    closeSheet('settingsSheet');
    openSheet('errorLogSheet');
    const data = await fetchCombinedErrors();
    document.getElementById('errMeta').textContent = `Core OS v${data.appVersion} (build ${data.versionCode}) • ${data.deviceInfo} • ${data.merged.length} error(s)`;
    const el = document.getElementById('errList');
    if (!data.merged.length) {
      el.innerHTML = '<div style="padding:18px 0;text-align:center;color:var(--green);font-weight:600;">Zero errors — Core OS clean chal raha hai.</div>';
      return;
    }
    el.innerHTML = data.merged.map(it => `
      <div style="padding:9px 0;border-bottom:1px solid rgba(255,255,255,0.08);">
        <div style="font-size:12px;font-weight:700;color:${it.source==='JAVA'?'var(--red)':'var(--amber)'};">[${esc(it.source)}] ${esc(it.tag)}${it.count>1?' ×'+it.count:''}</div>
        <div style="font-family:monospace;font-size:11.5px;margin-top:3px;word-break:break-word;">${esc(it.msg)}</div>
        ${it.detail ? `<div style="font-family:monospace;font-size:10.5px;color:var(--muted);margin-top:2px;word-break:break-word;">${esc(it.detail)}</div>` : ''}
      </div>`).join('');
  }

  async function copyErrorReport() {
    buzz();
    const data = await fetchCombinedErrors();
    const lines = [
      '=== CORE OS LAYER 1 ERROR REPORT ===',
      `App: v${data.appVersion} (build ${data.versionCode})`,
      `Device: ${data.deviceInfo}`,
      `Installed Apps: ${allApps.length} | Errors: ${data.merged.length}`,
      ''
    ];
    data.merged.forEach((it, i) => {
      lines.push(`${i + 1}. [${it.source}] ${it.tag}${it.count>1?' x'+it.count:''}: ${it.msg}`);
      if (it.detail) lines.push(`   -> ${it.detail}`);
    });
    const txt = lines.join('\n');
    try { await navigator.clipboard.writeText(txt); showToast('Report copied'); return; } catch (e) {}
    const ta = document.createElement('textarea');
    ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    showToast('Report copied');
  }

  async function clearErrorLogs() {
    if (!confirm('Clear all error logs?')) return;
    buzz();
    try { localStorage.removeItem(ERR_KEY); } catch (e) {}
    const p = plugin();
    if (p?.clearErrorLogs) { try { await p.clearErrorLogs(); } catch (e) {} }
    openErrorLogSheet();
    showToast('Error logs cleared');
  }

  /* ===== 12. INTERACTIVE TOUCH GESTURES (TAP, LONG-PRESS, SWIPE UP, SHEET PULL-DOWN) ===== */
  let wasLongPress = false;
  function bindAppDelegate(containerId) {
    const el = document.getElementById(containerId);
    if (!el) return;
    let holdT = null;
    el.addEventListener('pointerdown', (e) => {
      const tile = e.target.closest('[data-pkg]');
      if (!tile) return;
      wasLongPress = false;
      clearTimeout(holdT);
      holdT = setTimeout(() => {
        wasLongPress = true;
        openAppActions(tile.dataset.pkg);
      }, 480);
    }, { passive: true });
    const clr = () => { clearTimeout(holdT); setTimeout(() => { wasLongPress = false; }, 120); };
    ['pointerup', 'pointercancel', 'pointerleave', 'pointermove'].forEach(ev => {
      el.addEventListener(ev, (e) => {
        if (ev === 'pointermove' && Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0) < 6) return;
        if (ev === 'pointermove') clearTimeout(holdT);
        else clr();
      }, { passive: true });
    });
    el.addEventListener('click', (e) => {
      const tile = e.target.closest('[data-pkg]');
      if (!tile || wasLongPress) return;
      launchPackage(tile.dataset.pkg);
    });
  }

  function bindHomeSwipeUp() {
    const stage = document.getElementById('homeStage');
    let sy = 0, sx = 0, armed = false;
    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      sy = e.touches[0].clientY; sx = e.touches[0].clientX;
      armed = (stage.scrollTop + stage.clientHeight >= stage.scrollHeight - 8);
    }, { passive: true });
    stage.addEventListener('touchend', (e) => {
      if (!armed || !e.changedTouches.length) return;
      armed = false;
      const dy = e.changedTouches[0].clientY - sy;
      const dx = Math.abs(e.changedTouches[0].clientX - sx);
      if (dy < -72 && dx < 65) openDrawer(false);
    }, { passive: true });
  }

  function bindPullDownToClose(el, scrollerEl, onClose) {
    let sy = 0, sx = 0, lastY = 0, lastT = 0, vy = 0, dy = 0, active = false, locked = false, fromHandle = false;
    el.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || !el.classList.contains('open')) return;
      if (e.target.closest('input, textarea') && !e.target.closest('.handle')) return;
      fromHandle = !!e.target.closest('.handle');
      if (!fromHandle && scrollerEl && scrollerEl.scrollTop > 2) return;
      active = true; locked = false;
      sy = lastY = e.touches[0].clientY; sx = e.touches[0].clientX;
      lastT = performance.now(); vy = 0; dy = 0;
      el.classList.remove('snap-back');
    }, { passive: true });

    el.addEventListener('touchmove', (e) => {
      if (!active || e.touches.length !== 1) return;
      const cy = e.touches[0].clientY, cx = e.touches[0].clientX;
      const rawDy = cy - sy, rawDx = cx - sx;
      if (!locked) {
        if (!fromHandle && (rawDy < -6 || Math.abs(rawDx) > Math.abs(rawDy) * 1.3)) { active = false; return; }
        if (fromHandle ? Math.abs(rawDy) > 3 : rawDy > 10) { locked = true; el.classList.add('dragging'); }
        else return;
      }
      if (e.cancelable) e.preventDefault();
      const now = performance.now();
      vy = vy * 0.45 + ((cy - lastY) / Math.max(1, now - lastT)) * 0.55;
      lastY = cy; lastT = now;
      const target = el.classList.contains('sheet-bg') ? el.querySelector('.sheet') : el;
      if (rawDy < 0) {
        dy = Math.max(-18, rawDy * 0.15);
        if (target) target.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
      } else {
        dy = rawDy;
        if (target) target.style.transform = `translate3d(0, ${dy.toFixed(1)}px, 0)`;
        el.style.opacity = String(Math.max(0.12, 1 - dy / 420).toFixed(3));
      }
    }, { passive: false });

    const end = () => {
      if (!active) return;
      active = false;
      if (!locked) return;
      locked = false;
      const target = el.classList.contains('sheet-bg') ? el.querySelector('.sheet') : el;
      if (dy > 104 || (dy > 28 && vy > 0.42)) {
        buzz();
        onClose();
      } else {
        el.classList.remove('dragging');
        el.classList.add('snap-back');
        if (target) { void target.offsetHeight; target.style.transform = ''; }
        el.style.opacity = '';
        setTimeout(() => el.classList.remove('snap-back'), 450);
      }
    };
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
  }

  /* ===== 13. GLOBAL NATIVE BRIDGES (Home Press, Back Swipe, Package Updates) ===== */
  window.__coreHandleSystemBack = function() {
    const openSheets = Array.from(document.querySelectorAll('.sheet-bg.open'));
    if (openSheets.length) {
      buzz();
      closeSheet(openSheets[openSheets.length - 1].id);
      window.CoreThemeEngine.emit('onBackStep', 'sheet');
      return 'handled';
    }
    const drawer = document.getElementById('drawerOverlay');
    if (drawer && drawer.classList.contains('open')) {
      buzz();
      closeDrawer();
      window.CoreThemeEngine.emit('onBackStep', 'drawer');
      return 'handled';
    }
    return 'home';
  };

  window.__coreOnHomePress = function() {
    document.querySelectorAll('.sheet-bg.open').forEach(s => closeSheet(s.id));
    closeDrawer();
    const st = document.getElementById('homeStage');
    if (st) st.scrollTo({ top: 0, behavior: 'smooth' });
    window.CoreThemeEngine.emit('onHomeEnter');
  };

  window.__coreOnPackagesChanged = function() {
    iconDataCache.clear();
    refreshAppsFromDevice(true);
  };

  /* ===== 14. PUBLIC API FOR HTML CONTROLS ===== */
  window.CoreOS = {
    openDrawer, closeDrawer, openSheet, closeSheet,
    openSettingsSheet, togglePref, unhideAllApps,
    requestDefaultLauncher, toggleTorch, openSystemPanel,
    refreshAppsFromDevice, runAppAction,
    exportCoreBackup, openErrorLogSheet, copyErrorReport, clearErrorLogs,
    scheduleDrawerSearch: (() => {
      let raf = null;
      return () => {
        if (raf) cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => { raf = null; renderDrawer(); });
      };
    })()
  };

  /* ===== 15. BOOT ===== */
  bindAppDelegate('suiteRow');
  bindAppDelegate('homeGrid');
  bindAppDelegate('coreDock');
  bindAppDelegate('drawerList');
  bindHomeSwipeUp();
  bindPullDownToClose(document.getElementById('drawerOverlay'), document.getElementById('drawerScroll'), closeDrawer);
  document.querySelectorAll('.sheet-bg').forEach(bg => {
    bindPullDownToClose(bg, bg.querySelector('.sheet'), () => closeSheet(bg.id));
  });

  refreshSystemPulse();
  setInterval(() => { if (!document.hidden) refreshSystemPulse(); }, 15000);
  refreshAppsFromDevice(true);
  checkDefaultLauncherStatus();

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      refreshSystemPulse();
      checkDefaultLauncherStatus();
    }
  });
})();
