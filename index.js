// ==========================================================
//  工作台 —— 酒馆扩展（SillyTavern extension）
//  · 角色卡管理、人设管理、世界书管家合成一个面板
//  · 入口：聊天输入框最左边的 ☰ 菜单 →「工作台」（在「管理聊天文件」下面）
//    扩展设置里也有一个「打开工作台」按钮，☰ 菜单被美化挤掉时可以从那里进
//  · 底部四个页签：当前 / 角色卡 / 人设 / 世界书；每次打开先看「当前」
//  · 原来脚本版的分区、在追、版本夹、人设归类、世界书方案都照旧读取，不用重新整理
//  · 世界书相关的读写借用酒馆助手（Tavern Helper）的接口，所以酒馆助手要开着
//  · 更新：酒馆 → 扩展 → 管理扩展 → 工作台旁边的更新按钮
// ==========================================================

const MENU_LABEL = '工作台';
const THEME_KEY = 'xf_workbench_theme';

const P = window; // 扩展直接跑在酒馆页面上（脚本版是 window.parent）
const doc = P.document;
const EXT_URL = new URL('.', import.meta.url).href; // 扩展自己的文件夹

// ---------- 酒馆助手的接口 ----------
// 酒馆助手把它的函数都挂在酒馆页面的 window.TavernHelper 上；每次用的时候现取，
// 这样不管两个扩展谁先加载，都能拿到。
const thFn = (n) => {
  const h = P.TavernHelper;
  const f = h && h[n];
  return typeof f === 'function' ? f.bind(h) : null;
};
const hasTH = (n) => !!thFn(n);
const TH = new Proxy({}, {
  get: (_, n) => (...args) => {
    const f = thFn(String(n));
    if (!f) throw new Error(`需要酒馆助手的「${String(n)}」，请确认酒馆助手已经开着并且是新版本`);
    return f(...args);
  },
});

// ---------- 读取酒馆自己的模块 ----------
// 用和酒馆主脚本一模一样的地址 import，拿到的就是酒馆正在用的那一份（不会另起一份）。
const modCache = {};
async function stModule(rel) {
  if (rel in modCache) return modCache[rel];
  modCache[rel] = null;
  try {
    const main = [...doc.querySelectorAll('script[type="module"]')].find(
      (s) => s.src && new URL(s.src).pathname.endsWith('/script.js'),
    );
    if (!main) return null; // 认不出酒馆的主脚本就不碰，宁可走保底
    const url = rel === 'script.js' ? main.src : new URL(rel, main.src).href;
    modCache[rel] = await import(url);
  } catch (e) {
    console.warn('[工作台] 读不到酒馆模块', rel, e);
  }
  return modCache[rel];
}

function toast(type, msg) {
  const t = P.toastr || window.toastr;
  if (t && typeof t[type] === 'function') t[type](msg, '工作台');
  else console.log('[工作台]', msg);
}
const errText = (e) => (e && e.message ? e.message : String(e));
const ctx = () => (P.SillyTavern?.getContext?.() || window.SillyTavern?.getContext?.() || {});

// ---------- 配色：☀ 红白黑 / ☾ 夜间 / ★ 跟随酒馆美化 ----------
const THEMES = {
  day: {
    '--SmartThemeBlurTintColor': '#ffffff', '--SmartThemeBodyColor': '#1a1a1a',
    '--SmartThemeBorderColor': '#e4e4e4', '--SmartThemeQuoteColor': '#d6282f',
    '--wbm-on-accent': '#ffffff', '--wbm-btn': '#f3f3f3', '--wbm-input': '#ffffff', '--xfw-soft': '#fafafa',
  },
  night: {
    '--SmartThemeBlurTintColor': '#141414', '--SmartThemeBodyColor': '#f2f2f2',
    '--SmartThemeBorderColor': '#2f2f2f', '--SmartThemeQuoteColor': '#ff4b4b',
    '--wbm-on-accent': '#ffffff', '--wbm-btn': '#222222', '--wbm-input': '#0c0c0c', '--xfw-soft': '#1b1b1b',
  },
};
const THEME_VARS = ['--SmartThemeBlurTintColor', '--SmartThemeBodyColor', '--SmartThemeBorderColor',
  '--SmartThemeQuoteColor', '--SmartThemeBlurStrength', '--wbm-on-accent', '--wbm-btn', '--wbm-input', '--xfw-soft'];
const THEME_ICON = { sync: '★', day: '☀︎', night: '☾' };
const THEME_NAME = { sync: '跟随酒馆美化', day: '红白黑', night: '夜间模式' };
const THEME_NEXT = { day: 'night', night: 'sync', sync: 'day' };
const SANS = '-apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", sans-serif';

// 日间 / 夜间时盖过美化主题给按钮、输入框加的样式（用 id 提高优先级，美化主题里带 id 的规则也压得住）
const FIXED = ['day', 'night'].map((m) => `#xfw-root[data-wbm-theme="${m}"]`);
const sel = (tail) => FIXED.map((r) => `${r} ${tail}`).join(', ');
const THEME_CSS = `
${sel('.menu_button')} { background: var(--wbm-btn) !important; color: var(--SmartThemeBodyColor) !important;
  border: 1px solid var(--SmartThemeBorderColor) !important; border-radius: 8px !important; box-shadow: none !important;
  outline: none !important; text-shadow: none !important; filter: none !important; opacity: 1 !important; }
${sel('.text_pole')} { background: var(--wbm-input) !important; color: var(--SmartThemeBodyColor) !important;
  border: 1px solid var(--SmartThemeBorderColor) !important; border-radius: 8px !important; box-shadow: none !important;
  outline: none !important; text-shadow: none !important; font-family: inherit !important; }
${sel('option')} { background: var(--wbm-input) !important; color: var(--SmartThemeBodyColor) !important; }
${sel('::placeholder')} { color: var(--SmartThemeBodyColor) !important; opacity: 0.4 !important; }
${sel('input[type=checkbox]')} { -webkit-appearance: auto !important; appearance: auto !important; background: none !important;
  border: none !important; box-shadow: none !important; outline: none !important; accent-color: var(--SmartThemeQuoteColor); }
${sel('.wbm-card')} { backdrop-filter: none !important; text-shadow: none !important; }
${sel('*')} { text-shadow: none !important; }
.wbm-root .pm-row:active { opacity: 0.7; }
.wbm-root .pm-chips::-webkit-scrollbar { display: none; }
.wbm-root .xfw-stage { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 14px 14px 8px; }
.wbm-root .xfw-pane { flex: 1; min-height: 0; flex-direction: column; gap: 8px; }
.wbm-root .xfw-tabs { display: flex; flex-shrink: 0; border-top: 1px solid var(--SmartThemeBorderColor, #555); padding: 2px 6px 4px; }
.wbm-root .xfw-tab { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; padding: 8px 0 4px;
  position: relative; cursor: pointer; user-select: none; font-size: 0.72em; opacity: 0.45; -webkit-tap-highlight-color: transparent; }
.wbm-root .xfw-tab i { font-size: 1.45em; }
.wbm-root .xfw-tab.on { opacity: 1; color: var(--SmartThemeQuoteColor, #d6282f); font-weight: bold; }
.wbm-root .xfw-tab.on::before { content: ""; position: absolute; top: -3px; left: 50%; width: 22px; height: 3px; margin-left: -11px;
  border-radius: 0 0 3px 3px; background: var(--SmartThemeQuoteColor, #d6282f); }
.wbm-root .xfw-block { display: flex; flex-direction: column; gap: 6px; }
.wbm-root .xfw-label { font-size: 0.78em; opacity: 0.55; letter-spacing: 1px; padding: 0 2px; }
.wbm-root .xfw-boxrow { display: flex; align-items: center; gap: 10px; padding: 10px; border-radius: 12px; cursor: pointer;
  background: var(--xfw-soft, transparent); border: 1px solid var(--SmartThemeBorderColor, #555); }
.wbm-root .xfw-boxrow:active { opacity: 0.7; }
.wbm-root .xfw-go { font-size: 0.8em; opacity: 0.55; flex-shrink: 0; white-space: nowrap; }
.wbm-root .xfw-role { font-size: 0.7em; padding: 0 6px; border-radius: 999px; white-space: nowrap; flex-shrink: 0;
  border: 1px solid var(--SmartThemeQuoteColor, #d6282f); color: var(--SmartThemeQuoteColor, #d6282f); }
`;
function loadTheme() {
  try {
    const t = P.localStorage.getItem(THEME_KEY);
    return t in THEME_NEXT ? t : 'day';
  } catch (e) {
    return 'day';
  }
}

// ---------- 小工具（「当前」页和外壳用；三个页签各有自己的一份，和原来一样） ----------
function el(tag, props = {}, children = []) {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'style') Object.assign(node.style, v);
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node[k] = v;
  }
  for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
  return node;
}
function btn(text, onClick, extraStyle = {}) {
  return el('div', {
    className: 'menu_button', textContent: text, onclick: onClick,
    style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
  });
}
function chip(text, active, onClick, extra = {}) {
  return el('span', {
    textContent: text,
    onclick: (ev) => { ev.stopPropagation(); onClick && onClick(); },
    style: {
      fontSize: '0.8em', padding: '3px 10px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
      border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
      background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
      color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', ...extra,
    },
  });
}
const muted = (text, extra = {}) => el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.6', ...extra } });
function img(src, size) {
  return el('img', {
    src, loading: 'lazy', alt: '',
    style: { width: size, height: size, objectFit: 'cover', borderRadius: '10px', flexShrink: '0',
      border: '1px solid var(--SmartThemeBorderColor, #555)' },
  });
}

// ---------- 面板外壳 ----------
let overlay = null;
function closePanel() {
  if (overlay) {
    if (overlay.__cleanup) overlay.__cleanup();
    overlay.remove();
  }
  overlay = null;
  Hub.panes = {};
  Hub.mounted = {};
  Hub.tabs = {};
  Hub.active = null;
}
function applyTheme(mode) {
  if (!overlay) return;
  const pal = THEMES[mode] || overlay.__synced;
  for (const v of THEME_VARS) {
    if (pal[v]) overlay.style.setProperty(v, pal[v]);
    else overlay.style.removeProperty(v);
  }
  overlay.dataset.wbmTheme = mode;
  overlay.style.colorScheme = mode === 'day' ? 'light' : mode === 'night' ? 'dark' : '';
  // 红白黑 / 夜间用清爽的黑体；跟随美化时用美化自己的字体
  const font = THEMES[mode] ? SANS : overlay.__font;
  overlay.style.fontFamily = font;
  overlay.style.setProperty('--mainFontFamily', font);
}
function buildShell() {
  // 挂在 <html> 上而不是 <body> 上：有些美化主题会给 body 加缩放或变形，会把面板顶出屏幕
  overlay = el('div', {
    id: 'xfw-root',
    className: 'wbm-root',
    style: {
      position: 'fixed', top: '0', left: '0', width: '100%', height: '100%', zIndex: '99999',
      background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center',
      overflowY: 'auto', boxSizing: 'border-box', padding: '12px 8px',
      paddingTop: 'max(12px, env(safe-area-inset-top))', paddingBottom: 'max(12px, env(safe-area-inset-bottom))',
    },
    onclick: (ev) => { if (ev.target === overlay) closePanel(); },
  });
  const bodyStyle = P.getComputedStyle(doc.body);
  overlay.__synced = { '--wbm-on-accent': '#ffffff' };
  for (const v of THEME_VARS) {
    const val = bodyStyle.getPropertyValue(v).trim();
    if (val) overlay.__synced[v] = val;
  }
  overlay.__font = bodyStyle.fontFamily;
  overlay.append(el('style', { textContent: THEME_CSS }));
  overlay.style.fontSize = bodyStyle.fontSize;
  overlay.style.color = bodyStyle.color;
  applyTheme(loadTheme());

  const card = el('div', {
    className: 'wbm-card',
    style: {
      width: 'min(460px, 100%)', height: 'min(760px, 100%)', margin: 'auto', display: 'flex', flexDirection: 'column',
      borderRadius: '14px', boxSizing: 'border-box', flexShrink: '0', overflow: 'hidden',
      background: 'var(--SmartThemeBlurTintColor, #222)', color: 'var(--SmartThemeBodyColor, #eee)',
      border: '1px solid var(--SmartThemeBorderColor, #555)', boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
      backdropFilter: 'blur(var(--SmartThemeBlurStrength, 8px))',
    },
  });
  overlay.append(card);
  doc.documentElement.append(overlay);

  // 按手机上真正可见的区域摆放（地址栏、输入法弹出时也能完整显示）
  const vv = P.visualViewport;
  const fit = () => {
    if (!overlay || !vv) return;
    overlay.style.top = vv.offsetTop + 'px';
    overlay.style.left = vv.offsetLeft + 'px';
    overlay.style.width = vv.width + 'px';
    overlay.style.height = vv.height + 'px';
  };
  fit();
  if (vv) {
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    overlay.__cleanup = () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
    };
  }
  return card;
}
function paintThemeButtons() {
  const mode = loadTheme();
  overlay?.querySelectorAll('.xfw-theme').forEach((b) => {
    b.textContent = THEME_ICON[mode];
    b.title = `${THEME_NAME[mode]}（点击切换：☀ 红白黑 → ☾ 夜间 → ★ 跟随酒馆美化）`;
  });
}
function themeButton() {
  const b = btn('', () => {
    const mode = THEME_NEXT[loadTheme()];
    try {
      P.localStorage.setItem(THEME_KEY, mode);
    } catch (e) { /* 存不了也照样切换 */ }
    applyTheme(mode);
    paintThemeButtons();
    toast('info', '已切换：' + THEME_NAME[mode]);
  }, { padding: '4px 8px', minWidth: '34px', boxSizing: 'border-box', textAlign: 'center' });
  b.classList.add('xfw-theme');
  b.textContent = THEME_ICON[loadTheme()];
  return b;
}
// 每一页顶上的一行：‹ 返回 / 标题 / 页面自己的按钮 / ☀ / ✕
function wbHeader(container, titleText, backFn, extra) {
  container.append(
    el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: '0' } }, [
      backFn ? btn('‹ 返回', backFn, { padding: '4px 10px' }) : null,
      el('b', {
        textContent: titleText,
        style: { fontSize: '1.1em', flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      }),
      extra || null,
      themeButton(),
      btn('✕', closePanel, { padding: '4px 8px', minWidth: '34px', boxSizing: 'border-box', textAlign: 'center' }),
    ]),
  );
  paintThemeButtons();
}

// ---------- 页签与跳转 ----------
const TABS = [
  ['now', '当前', 'fa-house'],
  ['cards', '角色卡', 'fa-id-badge'],
  ['personas', '人设', 'fa-address-card'],
  ['books', '世界书', 'fa-book-open'],
];
const Hub = { panes: {}, mounted: {}, tabs: {}, active: null };
const MODS = {}; // 各页签的 mount(pane)，在下面各自的模块里登记

async function renderSafe(key, pane, fn) {
  try {
    await fn(pane);
  } catch (e) {
    console.error('[工作台]', key, e);
    pane.innerHTML = '';
    wbHeader(pane, TABS.find((t) => t[0] === key)?.[1] || '工作台');
    pane.append(muted('这一页出错了：' + errText(e), { padding: '8px 2px' }));
    pane.append(muted('其他页签不受影响，可以先用着；把这句话截图给我就能修。', { padding: '0 2px' }));
  }
}
function selectTab(key) {
  Hub.active = key;
  for (const [k, pane] of Object.entries(Hub.panes)) pane.style.display = k === key ? 'flex' : 'none';
  for (const [k, t] of Object.entries(Hub.tabs)) t.classList.toggle('on', k === key);
}
// 切到某个页签；「当前」每次都重新读，其他页签保留离开时的样子
async function showTab(key, { fresh = false } = {}) {
  if (!overlay) return;
  selectTab(key);
  if (key === 'now' || fresh || !Hub.mounted[key]) {
    Hub.mounted[key] = true;
    await renderSafe(key, Hub.panes[key], (pane) => MODS[key](pane));
  }
}
// 跳到别的页签里某一页；返回时先把那个页签放回首页，再回到原来那页
const scrollOf = (pane) => pane?.querySelector('div[style*="overflow-y: auto"]');
async function jumpTo(key, render, back) {
  if (!overlay) return;
  const from = Hub.active;
  const y = scrollOf(Hub.panes[from])?.scrollTop || 0; // 记下原来那页滚到哪了，回来时接着看
  selectTab(key);
  Hub.mounted[key] = true;
  const goBack = async () => {
    Hub.mounted[key] = false;
    await back();
    const box = scrollOf(Hub.panes[from]);
    if (box) box.scrollTop = y;
  };
  await renderSafe(key, Hub.panes[key], (pane) => render(pane, goBack));
}
const jumpCard = (avatar, back) => jumpTo('cards', (pane, b) => Cards.profile(pane, avatar, b), back);
const jumpPersona = (avatar, back) => jumpTo('personas', (pane, b) => Personas.detail(pane, avatar, b), back);
const jumpBook = (name, back) => jumpTo('books', (pane, b) => Books.openBook(pane, name, b), back);

function buildWorkbench() {
  const card = buildShell();
  const stage = el('div', { className: 'xfw-stage' });
  const bar = el('div', { className: 'xfw-tabs' });
  for (const [key, label, icon] of TABS) {
    const pane = el('div', { className: 'xfw-pane', style: { display: 'none' } });
    stage.append(pane);
    Hub.panes[key] = pane;
    const tab = el('div', {
      className: 'xfw-tab',
      onclick: () => {
        // 再点一次当前页签：回到这个页签的首页
        if (Hub.active === key) showTab(key, { fresh: true });
        else showTab(key);
      },
    }, [el('i', { className: 'fa-solid ' + icon }), el('span', { textContent: label })]);
    bar.append(tab);
    Hub.tabs[key] = tab;
  }
  card.append(stage, bar);
}
async function openPanel() {
  closePanel();
  buildWorkbench();
  await showTab('now');
}

// 三个页签各自独立：某一个出错，不影响其他几个
function safeModule(label, factory) {
  try {
    return factory();
  } catch (e) {
    console.error('[工作台] 模块加载失败', label, e);
    const fail = async (pane) => {
      pane.innerHTML = '';
      wbHeader(pane, label);
      pane.append(muted('这一页没加载起来：' + errText(e), { padding: '8px 2px' }));
    };
    return { mount: fail, profile: fail, detail: fail, openBook: fail, failed: true };
  }
}

// ==========================================================
//  页签：角色卡（原「角色卡管理」）
// ==========================================================
const Cards = safeModule('角色卡', () => {
  const STORE_KEY = 'card_manager_xf';
  const stUrl = (path) => new URL(path, doc.baseURI).href;
  function reqHeaders(opts) {
    const c = ctx();
    if (typeof c.getRequestHeaders === 'function') return c.getRequestHeaders(opts);
    return opts && opts.omitContentType ? {} : { 'Content-Type': 'application/json' };
  }

  // ---------- 角色卡数据 ----------
  const chars = () => ctx().characters || [];
  const charIndex = (avatar) => chars().findIndex((c) => c && c.avatar === avatar);
  const isFav = (c) => c.fav === true || c.fav === 'true' || c.data?.extensions?.fav === true;
  function cardList() {
    return chars()
      .map((c, i) =>
        c && c.avatar
          ? {
            idx: i, avatar: c.avatar, name: String(c.name ?? '').trim() || '（无名）', fav: isFav(c),
            last: Number(c.date_last_chat) || 0, notes: String(c.data?.creator_notes || c.creatorcomment || ''),
          }
          : null,
      )
      .filter(Boolean);
  }
  function currentCardAvatar() {
    const c = ctx();
    if (c.groupId) return null;
    return c.characters?.[c.characterId]?.avatar || null;
  }
  function ago(ms) {
    if (!ms) return '还没聊过';
    const d = new Date(ms);
    const days = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
    if (days <= 0) return '今天';
    if (days === 1) return '昨天';
    if (days < 30) return `${days} 天前`;
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  const fill = (s, name) => String(s || '').replace(/\{\{char\}\}/gi, name).replace(/\{\{user\}\}/gi, ctx().name1 || '你');

  // ---------- 分区：用的就是酒馆自己的标签 ----------
  const DEFAULT_ZONES = ['宫廷', '江湖', '权谋', '种田', '宅斗', '修仙', '现代', '其他'];
  const allTags = () => ctx().tags || [];
  const tagMap = () => ctx().tagMap || {};
  const tagById = (id) => allTags().find((t) => t.id === id);
  const cardTagIds = (avatar) => tagMap()[avatar] || [];
  function uuid() {
    try {
      if (P.crypto?.randomUUID) return P.crypto.randomUUID();
    } catch (e) { /* 非 https 时用下面的 */ }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
      const r = (Math.random() * 16) | 0;
      return (ch === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }
  async function refreshCharList() {
    try {
      const s = await stModule('script.js');
      s?.printCharactersDebounced?.();
    } catch (e) { /* 只影响原生列表的刷新 */ }
  }
  function findOrCreateTag(name) {
    const hit = allTags().find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (hit) return hit;
    const t = {
      id: uuid(), name, folder_type: 'NONE', filter_state: 'UNDEFINED',
      sort_order: Math.max(0, ...allTags().map((x) => Number(x.sort_order) || 0)) + 1,
      is_hidden_on_character_card: false, color: '', color2: '', create_date: Date.now(),
    };
    allTags().push(t);
    ctx().saveSettingsDebounced?.();
    return t;
  }
  async function setZone(avatar, tagId, on) {
    const tag = tagById(tagId);
    if (!tag) return;
    const m = await stModule('scripts/tags.js');
    if (on && typeof m?.addTagsToEntity === 'function') return m.addTagsToEntity(tag, avatar);
    if (!on && typeof m?.removeTagFromEntity === 'function') return m.removeTagFromEntity(tag, avatar);
    // 保底：直接改酒馆的标签表
    const map = tagMap();
    const list = (map[avatar] = map[avatar] || []);
    const i = list.indexOf(tagId);
    if (on && i < 0) list.push(tagId);
    if (!on && i >= 0) list.splice(i, 1);
    ctx().saveSettingsDebounced?.();
    await refreshCharList();
  }
  function deleteTagEverywhere(tagId) {
    const map = tagMap();
    for (const k of Object.keys(map)) map[k] = (map[k] || []).filter((x) => x !== tagId);
    const list = allTags();
    const i = list.findIndex((t) => t.id === tagId);
    if (i >= 0) list.splice(i, 1);
    ctx().saveSettingsDebounced?.();
    refreshCharList();
  }

  // ---------- 收藏（在追）：和酒馆自己的收藏是同一个 ----------
  async function setFav(avatar, on) {
    const c = chars().find((x) => x.avatar === avatar);
    if (!c) throw new Error('找不到这张卡');
    const res = await P.fetch(stUrl('api/characters/merge-attributes'), {
      method: 'POST', headers: reqHeaders(),
      body: JSON.stringify({ name: c.name, avatar, data: { extensions: { fav: on } }, fav: on }),
    });
    if (!res.ok) throw new Error('保存失败 ' + res.status);
    c.fav = on;
    c.data = c.data || {};
    c.data.extensions = c.data.extensions || {};
    c.data.extensions.fav = on;
    if (currentCardAvatar() === avatar) {
      const box = doc.getElementById('fav_checkbox');
      if (box) box.checked = on;
      doc.getElementById('favorite_button')?.classList.toggle('fav_on', on);
    }
    try {
      const m = await stModule('scripts/RossAscends-mods.js');
      await m?.favsToHotswap?.();
    } catch (e) { /* 只影响收藏快捷栏的刷新 */ }
    await refreshCharList();
  }

  // ---------- 打开 / 改名 / 更新替换 / 换头像 ----------
  async function openCard(avatar, { keepPanel = false } = {}) {
    const idx = charIndex(avatar);
    if (idx < 0) throw new Error('找不到这张卡');
    if (!keepPanel) closePanel();
    await ctx().selectCharacterById(idx, { switchMenu: false });
  }
  // 改名、更新替换只能对当前打开的卡做：先打开它，再点酒馆自己「更多…」里的那一项
  async function runCharMenu(avatar, optionId) {
    await openCard(avatar);
    const dd = doc.getElementById('char-management-dropdown');
    const opt = doc.getElementById(optionId);
    if (!dd || !opt) throw new Error('找不到酒馆角色卡界面里的这个功能');
    opt.selected = true;
    const $ = P.jQuery || P.$;
    if ($) $(dd).trigger('change');
    else dd.dispatchEvent(new P.Event('change', { bubbles: true }));
  }
  const bust = {};
  function pickImage(onFile) {
    const input = doc.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      input.remove();
      if (f) onFile(f);
    }, { once: true });
    doc.body.append(input);
    input.click();
  }
  async function changeCardAvatar(avatar, file) {
    await TH.updateCharacterWith(avatar, (c) => {
      c.avatar = file;
      return c;
    });
    try {
      await P.fetch(thumbUrl('avatar', avatar), { cache: 'reload' });
    } catch (e) { /* 缓存刷新失败也不要紧 */ }
    bust[avatar] = Date.now();
  }
  function thumbUrl(type, file) {
    const c = ctx();
    let url = '';
    try {
      if (typeof c.getThumbnailUrl === 'function') url = c.getThumbnailUrl(type, file);
    } catch (e) { /* 用下面的地址 */ }
    if (!url) url = stUrl(`thumbnail?type=${type}&file=${encodeURIComponent(file)}`);
    if (bust[file] && !url.startsWith('data:')) url += (url.includes('?') ? '&' : '?') + 't=' + bust[file];
    return url;
  }

  // ---------- 世界书 / 人设联动 ----------
  async function worldNames() {
    try {
      if (hasTH('getWorldbookNames')) return (await TH.getWorldbookNames()) || [];
      if (hasTH('getLorebooks')) return (await TH.getLorebooks()) || [];
      const wi = await stModule('scripts/world-info.js');
      if (Array.isArray(wi?.world_names)) return [...wi.world_names];
    } catch (e) { /* 读不到就不显示 */ }
    return [];
  }
  // 一张卡绑的世界书：主世界书记在卡里，附加世界书记在酒馆设置的 charLore 里（按卡的文件名）
  const charaFile = (avatar) => String(avatar).replace(/\.[^/.]+$/, '');
  async function readCardBooks(avatar) {
    const c = chars().find((x) => x.avatar === avatar);
    if (!c) return null;
    const wi = await stModule('scripts/world-info.js');
    if (wi && wi.world_info) {
      const extra = (wi.world_info.charLore || []).find((e) => e.name === charaFile(avatar));
      return {
        primary: c.data?.extensions?.world || null,
        additional: Array.isArray(extra?.extraBooks) ? [...extra.extraBooks] : [],
      };
    }
    if (hasTH('getCharWorldbookNames')) return await TH.getCharWorldbookNames(avatar);
    return null;
  }
  async function bindCardBooks(avatar, next) {
    const isCur = currentCardAvatar() === avatar;
    // 当前打开的卡：交给酒馆助手，它会连酒馆角色卡界面上的世界书按钮一起改
    if (isCur && hasTH('rebindCharWorldbooks')) return TH.rebindCharWorldbooks('current', next);
    const c = chars().find((x) => x.avatar === avatar);
    if (!c) throw new Error('找不到这张卡');
    const wi = await stModule('scripts/world-info.js');
    if (!wi || !wi.world_info) throw new Error('读不到酒馆的世界书设置');
    // 主世界书：直接改卡文件（酒馆自己给世界书改名时也是这样改别的卡）
    const primary = next.primary || '';
    if ((c.data?.extensions?.world || '') !== primary) {
      const res = await P.fetch(stUrl('api/characters/merge-attributes'), {
        method: 'POST', headers: reqHeaders(),
        body: JSON.stringify({ avatar, data: { extensions: { world: primary } } }),
      });
      if (!res.ok) throw new Error('保存主世界书失败 ' + res.status);
      c.data = c.data || {};
      c.data.extensions = c.data.extensions || {};
      c.data.extensions.world = primary;
      if (isCur) {
        // 没有酒馆助手时的保底：把酒馆角色卡界面里的值也改掉，免得酒馆下次保存这张卡时又改回去
        const box = doc.getElementById('character_world');
        if (box) box.value = primary;
        try {
          wi.setWorldInfoButtonClass?.(undefined, !!primary);
        } catch (e) { /* 只影响按钮颜色 */ }
      }
    }
    // 附加世界书
    const books = [...new Set((next.additional || []).filter(Boolean))];
    const was = (wi.world_info.charLore || []).find((e) => e.name === charaFile(avatar))?.extraBooks || [];
    if (books.join('\n') === was.join('\n')) return; // 附加世界书没变，不用再存一遍
    if (typeof wi.charSetAuxWorlds === 'function') {
      wi.charSetAuxWorlds(charaFile(avatar), books);
    } else {
      const lore = Array.isArray(wi.world_info.charLore) ? wi.world_info.charLore : [];
      const i = lore.findIndex((e) => e.name === charaFile(avatar));
      if (!books.length) {
        if (i >= 0) lore.splice(i, 1);
      } else if (i < 0) lore.push({ name: charaFile(avatar), extraBooks: books });
      else lore[i] = { ...lore[i], extraBooks: books };
      Object.assign(wi.world_info, { charLore: lore });
      ctx().saveSettingsDebounced?.();
    }
  }
  function personasOfCard(avatar) {
    const store = ctx().extensionSettings?.persona_manager_xf;
    const pu = ctx().powerUserSettings;
    if (!store?.personas || !pu?.personas) return [];
    return Object.entries(store.personas)
      .filter(([a, info]) => a in pu.personas && (info.cards || []).some((r) => r.avatar === avatar))
      .map(([a]) => {
        const name = String(pu.personas[a] || '');
        const t = String(pu.persona_descriptions?.[a]?.title || '');
        return { avatar: a, name, title: t === name ? '' : t };
      });
  }

  // ---------- 自己的数据：分区清单、版本夹（存在酒馆设置里） ----------
  function loadStore() {
    const c = ctx();
    let s = c.extensionSettings?.[STORE_KEY];
    if (!s) {
      try {
        s = JSON.parse(P.localStorage.getItem(STORE_KEY));
      } catch (e) {
        s = null;
      }
    }
    s = s && typeof s === 'object' ? s : {};
    s.groups = Array.isArray(s.groups) ? s.groups : [];
    s.ignored = Array.isArray(s.ignored) ? s.ignored : [];
    if (!Array.isArray(s.zones)) {
      // 第一次打开：建好默认分区（同名标签已经有了就直接用）
      s.zones = DEFAULT_ZONES.map((n) => findOrCreateTag(n).id);
      saveStore(s);
    }
    s.zones = s.zones.filter((id) => tagById(id));
    return s;
  }
  function saveStore(s) {
    const c = ctx();
    if (c.extensionSettings && typeof c.saveSettingsDebounced === 'function') {
      c.extensionSettings[STORE_KEY] = s;
      c.saveSettingsDebounced();
    } else {
      try {
        P.localStorage.setItem(STORE_KEY, JSON.stringify(s));
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }
  }
  const zonesOf = (store, avatar) => cardTagIds(avatar).filter((id) => store.zones.includes(id));
  const groupOf = (store, avatar) => store.groups.find((g) => g.members.includes(avatar));

  // 版本：去掉 N+1、（改）、v2、汉化、末尾数字这类后缀后名字一样，就算同一张卡的不同版本
  function baseName(n) {
    return String(n)
      .normalize('NFKC')
      .replace(/[（(【[「『<《].*?[）)】\]」』>》]/g, '')
      .replace(/\b(v|ver|version)\s*\d+(\.\d+)*/gi, '')
      .replace(/n\s*\+\s*\d*/gi, '')
      .replace(/(重制版?|改版|修改版|魔改版?|汉化版?|新版|旧版|最新版|完整版|测试版|精简版|beta|alpha|副本|备份)/gi, '')
      .replace(/[\s·・_\-—~～.,，、|]+/g, '')
      .replace(/\d+$/g, '')
      .toLowerCase();
  }
  function versionSuggestions(store) {
    const map = new Map();
    for (const c of cardList()) {
      if (groupOf(store, c.avatar)) continue;
      const b = baseName(c.name);
      if (!b || store.ignored.includes(b)) continue;
      if (!map.has(b)) map.set(b, []);
      map.get(b).push(c);
    }
    return [...map.entries()]
      .filter(([, list]) => list.length >= 2)
      .map(([base, list]) => ({ base, list, name: [...list].sort((a, b) => a.name.length - b.name.length)[0].name }));
  }

  // 卡改名后头像文件名会变：把版本夹和人设管理里挂的卡一起改过来
  function onCharacterRenamed(oldAvatar, newAvatar) {
    if (!oldAvatar || !newAvatar || oldAvatar === newAvatar) return;
    const store = loadStore();
    let changed = false;
    for (const g of store.groups) {
      const i = g.members.indexOf(oldAvatar);
      if (i >= 0) {
        g.members[i] = newAvatar;
        changed = true;
      }
    }
    if (changed) saveStore(store);
    const ps = ctx().extensionSettings?.persona_manager_xf;
    const newName = chars().find((c) => c.avatar === newAvatar)?.name;
    if (ps?.personas) {
      let pc = false;
      for (const info of Object.values(ps.personas)) {
        for (const r of info.cards || []) {
          if (r.avatar === oldAvatar) {
            r.avatar = newAvatar;
            if (newName) r.name = newName;
            pc = true;
          }
        }
      }
      if (pc) ctx().saveSettingsDebounced?.();
    }
  }

  // ---------- 小工具 ----------
  function el(tag, props = {}, children = []) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'style') Object.assign(node.style, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  }
  function btn(text, onClick, extraStyle = {}) {
    return el('div', {
      className: 'menu_button', textContent: text, onclick: onClick,
      style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
    });
  }
  function chip(text, active, onClick, extra = {}) {
    return el('span', {
      textContent: text,
      onclick: (ev) => { ev.stopPropagation(); onClick && onClick(); },
      style: {
        fontSize: '0.8em', padding: '3px 9px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
        border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
        background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
        color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', opacity: active ? '1' : '0.8', ...extra,
      },
    });
  }
  const badge = (text) =>
    el('span', {
      textContent: text,
      style: { fontSize: '0.72em', padding: '1px 6px', borderRadius: '6px', flexShrink: '0', whiteSpace: 'nowrap',
        background: 'var(--SmartThemeQuoteColor, #c8885a)', color: 'var(--wbm-on-accent, #fff)' },
    });
  const muted = (text, extra = {}) => el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.6', ...extra } });
  const sectionTitle = (text) =>
    el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.7', padding: '10px 2px 4px', fontWeight: 'bold' } });
  function img(src, size) {
    return el('img', {
      src, loading: 'lazy', alt: '',
      style: { width: size, height: size, objectFit: 'cover', borderRadius: '8px', flexShrink: '0',
        border: '1px solid var(--SmartThemeBorderColor, #555)' },
    });
  }

  // 每页顶上一行用工作台共用的样式
  const header = (box, title, back, extra) => wbHeader(box, title, back, extra);
  const scrollBox = () =>
    el('div', { style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column' } });
  const smallBtn = (text, onClick, extra = {}) =>
    btn(text, (ev) => { ev.stopPropagation(); onClick(); }, { padding: '3px 10px', fontSize: '0.85em', flexShrink: '0', ...extra });

  // ==========================================================
  //  首页：找卡、筛选、打开聊天
  // ==========================================================
  const ui = { filter: 'all', sort: 'recent', query: '', open: new Set(), scroll: 0 };

  async function mount(card) {
    card.innerHTML = '';
    if (!ctx().characters) {
      header(card, '角色卡');
      card.append(muted('读不到酒馆的角色卡数据，请把酒馆更新到新版本再试'));
      return;
    }
    ui.query = '';
    ui.scroll = 0;
    showHome(card);
  }

  const zoneChip = (store, id, on, onClick) => chip(tagById(id)?.name || '?', on, onClick, { fontSize: '0.85em', padding: '4px 11px' });
  const miniTag = (text) =>
    el('span', {
      textContent: text,
      style: { fontSize: '0.72em', padding: '0 6px', borderRadius: '999px', border: '1px solid var(--SmartThemeBorderColor, #666)', whiteSpace: 'nowrap', flexShrink: '0' },
    });

  function showHome(card) {
    card.innerHTML = '';
    const store = loadStore();
    const sortBtn = btn('整理', () => showSorter(card, 'one'), { padding: '4px 10px' });
    header(card, '角色卡', null, sortBtn);
    const all = cardList();
    const curAv = currentCardAvatar();
    const cur = all.find((c) => c.avatar === curAv);

    if (cur) {
      card.append(
        el('div', {
          className: 'pm-row', onclick: () => showProfile(card, cur.avatar),
          style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px', borderRadius: '10px', flexShrink: '0', cursor: 'pointer',
            border: '1px solid var(--SmartThemeBorderColor, #555)' },
        }, [
          img(thumbUrl('avatar', cur.avatar), '40px'),
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('b', { textContent: cur.name }),
            muted('正在聊的卡'),
          ]),
          el('span', { textContent: '档案 ›', style: { fontSize: '0.8em', opacity: '0.6' } }),
        ]),
      );
    }

    const search = el('input', {
      className: 'text_pole', type: 'search', placeholder: '搜索卡名、作者备注、分区…', value: ui.query,
      style: { width: '100%', margin: '0', boxSizing: 'border-box', flexShrink: '0' },
    });
    card.append(search);
    const chipRow = el('div', {
      className: 'pm-chips',
      style: { display: 'flex', gap: '6px', overflowX: 'auto', flexShrink: '0', padding: '2px 0', scrollbarWidth: 'none' },
    });
    card.append(chipRow);
    const info = el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexShrink: '0', fontSize: '0.8em', opacity: '0.75' } });
    card.append(info);
    const box = scrollBox();
    card.append(box);

    const matchFilter = (c) => {
      const zs = zonesOf(store, c.avatar);
      if (ui.filter === 'fav') return c.fav;
      if (ui.filter === 'none') return !zs.length;
      if (ui.filter !== 'all') return zs.includes(ui.filter);
      return true;
    };
    const matchQuery = (c, q) => {
      if (!q) return true;
      const zs = zonesOf(store, c.avatar).map((id) => tagById(id)?.name || '').join(' ');
      const g = groupOf(store, c.avatar)?.name || '';
      return [c.name, c.notes, zs, g].join('\n').toLowerCase().includes(q);
    };
    const sorter = ui.sort === 'recent' ? (a, b) => b.last - a.last || a.name.localeCompare(b.name, 'zh') : (a, b) => a.name.localeCompare(b.name, 'zh');

    function renderChips() {
      chipRow.innerHTML = '';
      const count = (f) => all.filter((c) => { const s = ui.filter; ui.filter = f; const r = matchFilter(c); ui.filter = s; return r; }).length;
      const mk = (key, label) => chip(`${label} ${count(key)}`, ui.filter === key, () => { ui.filter = key; ui.scroll = 0; render(); renderChips(); }, { fontSize: '0.85em', padding: '4px 11px' });
      chipRow.append(mk('all', '全部'), mk('fav', '⭐在追'));
      for (const id of store.zones) chipRow.append(mk(id, tagById(id)?.name || '?'));
      chipRow.append(mk('none', '未分区'));
    }

    function row(c, indent) {
      const zs = zonesOf(store, c.avatar).map((id) => tagById(id)?.name).filter(Boolean);
      return el('div', {
        className: 'pm-row', onclick: () => showProfile(card, c.avatar),
        style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 2px', paddingLeft: indent ? '18px' : '2px', cursor: 'pointer',
          borderBottom: '1px solid var(--SmartThemeBorderColor, #444)' },
      }, [
        img(thumbUrl('avatar', c.avatar), '42px'),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', minWidth: '0' } }, [
            el('span', { textContent: c.name, style: { fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
            c.fav ? el('span', { textContent: '⭐', style: { fontSize: '0.8em', flexShrink: '0' } }) : null,
          ]),
          el('div', { style: { display: 'flex', gap: '4px', alignItems: 'center', fontSize: '0.8em', opacity: '0.7', overflow: 'hidden', whiteSpace: 'nowrap' } }, [
            ...zs.slice(0, 3).map(miniTag),
            el('span', { textContent: ago(c.last), style: { flexShrink: '0' } }),
          ]),
        ]),
        c.avatar === curAv ? badge('当前') : chip('打开', false, async () => {
          try {
            await openCard(c.avatar);
          } catch (e) {
            toast('error', '打开失败：' + errText(e));
          }
        }),
      ]);
    }

    function render() {
      box.innerHTML = '';
      const q = ui.query.trim().toLowerCase();
      const list = all.filter((c) => matchFilter(c) && matchQuery(c, q)).sort(sorter);
      info.innerHTML = '';
      info.append(
        el('span', { textContent: `${list.length} 张`, style: { flex: '1' } }),
        chip(ui.sort === 'recent' ? '按最近聊天' : '按名字', false, () => { ui.sort = ui.sort === 'recent' ? 'name' : 'recent'; render(); }),
      );
      // 同一张卡的几个版本收成一行，点开再看
      const shown = new Set();
      for (const c of list) {
        if (shown.has(c.avatar)) continue;
        const g = groupOf(store, c.avatar);
        if (g) {
          const members = list.filter((x) => g.members.includes(x.avatar));
          members.forEach((m) => shown.add(m.avatar));
          const opened = ui.open.has(g.id) || !!q;
          box.append(
            el('div', {
              className: 'pm-row',
              onclick: () => { if (ui.open.has(g.id)) ui.open.delete(g.id); else ui.open.add(g.id); render(); },
              style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 2px', cursor: 'pointer', borderBottom: '1px solid var(--SmartThemeBorderColor, #444)' },
            }, [
              el('div', { textContent: opened ? '📂' : '📁', style: { width: '42px', textAlign: 'center', fontSize: '1.5em', flexShrink: '0' } }),
              el('div', { style: { flex: '1', minWidth: '0' } }, [
                el('b', { textContent: g.name }),
                muted(`${g.members.length} 个版本 · ${ago(Math.max(...members.map((m) => m.last)))}`),
              ]),
              el('span', { textContent: opened ? '收起' : '展开', style: { fontSize: '0.8em', opacity: '0.6' } }),
            ]),
          );
          if (opened) for (const m of members) box.append(row(m, true));
          continue;
        }
        shown.add(c.avatar);
        box.append(row(c, false));
      }
      if (!list.length) box.append(muted(q ? '没有找到' : '这里还没有卡', { padding: '8px 2px' }));
    }

    search.addEventListener('input', () => { ui.query = search.value; render(); });
    box.addEventListener('scroll', () => { ui.scroll = box.scrollTop; });
    renderChips();
    render();
    box.scrollTop = ui.scroll;
  }

  // ==========================================================
  //  卡片档案
  // ==========================================================
  async function showProfile(card, avatar, back) {
    card.innerHTML = '';
    const goBack = back || (() => showHome(card));
    header(card, '卡片档案', goBack);
    const box = scrollBox();
    box.style.gap = '12px';
    card.append(box);
    box.append(muted('读取中…'));
    let idx = charIndex(avatar);
    if (idx < 0) {
      box.innerHTML = '';
      box.append(muted('找不到这张卡，可能已经被删掉了'));
      return;
    }
    try {
      await ctx().unshallowCharacter?.(idx); // 列表里只有简要信息，看档案时把完整内容读出来
    } catch (e) { /* 读不到完整内容就只显示已有的 */ }
    idx = charIndex(avatar);
    const c = chars()[idx];
    const store = loadStore();
    const name = String(c.name || '');
    const reload = () => showProfile(card, avatar, back);
    // 从这页跳去别的页签后，「返回」回到这张卡的档案（重新读一遍，那边改过的也能看到）
    const comeBack = () => { selectTab('cards'); Hub.mounted.cards = true; return reload(); };
    box.innerHTML = '';

    // 头像 + 名字 + 分区 + 在追
    const face = img(thumbUrl('avatar', avatar), '62px');
    face.style.height = '80px';
    const doAvatar = () => {
      if (hasTH('updateCharacterWith')) {
        pickImage(async (file) => {
          try {
            await changeCardAvatar(avatar, file);
            toast('success', '头像已更换');
          } catch (e) {
            toast('error', '换头像失败：' + errText(e));
          }
          reload();
        });
      } else {
        // 酒馆助手版本较旧时：打开这张卡的编辑页，点头像就能换
        openCard(avatar).then(() => ctx().selectCharacterById(charIndex(avatar), { switchMenu: true }))
          .then(() => toast('info', '已打开这张卡的编辑页，点头像就能换'))
          .catch((e) => toast('error', errText(e)));
      }
    };
    face.style.cursor = 'pointer';
    face.addEventListener('click', doAvatar);
    const favOn = isFav(c);
    box.append(
      el('div', { style: { display: 'flex', gap: '12px', alignItems: 'center' } }, [
        face,
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { textContent: name, style: { fontWeight: 'bold', fontSize: '1.1em', wordBreak: 'break-all' } }),
          muted(`上次聊天：${ago(Number(c.date_last_chat) || 0)}${c.data?.creator ? ' · 作者 ' + c.data.creator : ''}`),
          groupOf(store, avatar) ? muted(`📁 版本夹：${groupOf(store, avatar).name}`) : null,
        ]),
        chip(favOn ? '⭐ 在追' : '☆ 在追', favOn, async () => {
          try {
            await setFav(avatar, !favOn);
            toast('success', favOn ? '已取消在追' : '已标成在追（也就是酒馆的收藏）');
          } catch (e) {
            toast('error', errText(e));
          }
          reload();
        }),
      ]),
    );
    const zs = zonesOf(store, avatar);
    box.append(
      el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
        store.zones.map((id) => zoneChip(store, id, zs.includes(id), async () => {
          await setZone(avatar, id, !zs.includes(id));
          reload();
        }))),
    );

    // 打开聊天 + 三个酒馆原生功能
    box.append(btn('💬 打开聊天', () => openCard(avatar).catch((e) => toast('error', errText(e))), { fontWeight: 'bold', textAlign: 'center', padding: '9px' }));
    box.append(
      el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px' } }, [
        btn('🖼 换头像', doAvatar, { textAlign: 'center', padding: '6px 4px' }),
        btn('✏️ 重命名', () => runCharMenu(avatar, 'renameCharButton').catch((e) => toast('error', errText(e))), { textAlign: 'center', padding: '6px 4px' }),
        btn('🔄 更新替换', () => runCharMenu(avatar, 'replace_update').catch((e) => toast('error', errText(e))), { textAlign: 'center', padding: '6px 4px' }),
      ]),
    );
    box.append(muted('重命名、更新替换会先打开这张卡，再弹出酒馆自己的窗口，和在角色卡界面里点一样。', { marginTop: '-6px' }));

    // 开场白：主开场白 + 所有备用开场白，左右翻
    const greets = [c.first_mes || c.data?.first_mes, ...(c.data?.alternate_greetings || c.alternate_greetings || [])].filter((s) => s && String(s).trim());
    if (greets.length) {
      let gi = 0;
      let full = false;
      const text = el('div', {
        style: { whiteSpace: 'pre-wrap', fontSize: '0.9em', lineHeight: '1.6', padding: '8px 10px', borderRadius: '8px',
          border: '1px dashed var(--SmartThemeBorderColor, #555)', wordBreak: 'break-word' },
      });
      const pager = el('span', { style: { margin: '0 6px' } });
      const toggle = el('span', { style: { fontSize: '0.85em', color: 'var(--SmartThemeQuoteColor, #c8885a)', cursor: 'pointer' } });
      const paint = () => {
        const s = fill(greets[gi], name).trim();
        text.textContent = full || s.length <= 140 ? s : s.slice(0, 140) + '……';
        toggle.textContent = s.length <= 140 ? '' : full ? '收起' : '展开全文';
        pager.textContent = `${gi + 1} / ${greets.length}`;
      };
      toggle.addEventListener('click', () => { full = !full; paint(); });
      box.append(
        el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [
          el('div', { style: { display: 'flex', alignItems: 'center', fontSize: '0.85em' } }, [
            el('span', { textContent: '开场白', style: { flex: '1', opacity: '0.75' } }),
            greets.length > 1 ? chip('‹', false, () => { gi = (gi - 1 + greets.length) % greets.length; full = false; paint(); }) : null,
            pager,
            greets.length > 1 ? chip('›', false, () => { gi = (gi + 1) % greets.length; full = false; paint(); }) : null,
          ]),
          text,
          toggle,
        ]),
      );
      paint();
    }

    // 作者备注 / 简介：默认收起
    const fold = (title, body) => {
      if (!body || !String(body).trim()) return null;
      const content = el('div', {
        textContent: fill(body, name).trim(),
        style: { display: 'none', whiteSpace: 'pre-wrap', fontSize: '0.88em', lineHeight: '1.55', padding: '6px 2px', opacity: '0.9', wordBreak: 'break-word' },
      });
      const arrow = el('span', { textContent: '▾', style: { opacity: '0.6' } });
      return el('div', { style: { borderTop: '1px solid var(--SmartThemeBorderColor, #444)' } }, [
        el('div', {
          onclick: () => { const o = content.style.display === 'none'; content.style.display = o ? 'block' : 'none'; arrow.textContent = o ? '▴' : '▾'; },
          style: { display: 'flex', alignItems: 'center', padding: '8px 0', cursor: 'pointer', fontSize: '0.9em' },
        }, [el('span', { textContent: title, style: { flex: '1' } }), arrow]),
        content,
      ]);
    };
    box.append(...[fold('作者备注', c.data?.creator_notes || c.creatorcomment), fold('简介', c.description || c.data?.description)].filter(Boolean));

    // 世界书
    {
      let wb = null;
      try {
        wb = await readCardBooks(avatar);
      } catch (e) {
        wb = null;
      }
      if (wb) {
        const names = (await worldNames()).sort((a, b) => a.localeCompare(b, 'zh'));
        const save = async (next, msg) => {
          try {
            await bindCardBooks(avatar, next);
            toast('success', msg);
          } catch (e) {
            toast('error', '保存失败：' + errText(e));
          }
          reload();
        };
        const sel = el('select', { className: 'text_pole', style: { flex: '1', minWidth: '0', margin: '0' } });
        sel.append(el('option', { value: '', textContent: '（没有主世界书）' }));
        for (const n of names) sel.append(el('option', { value: n, textContent: n }));
        sel.value = wb.primary || '';
        sel.addEventListener('change', () => save({ primary: sel.value || null, additional: (wb.additional || []).filter((x) => x !== sel.value) }, sel.value ? `主世界书：${sel.value}` : '已解绑主世界书'));
        const addSel = el('select', { className: 'text_pole', style: { flex: '1', minWidth: '0', margin: '0' } });
        addSel.append(el('option', { value: '', textContent: '＋ 加一本附加世界书' }));
        for (const n of names) if (n !== wb.primary && !(wb.additional || []).includes(n)) addSel.append(el('option', { value: n, textContent: n }));
        addSel.addEventListener('change', () => addSel.value && save({ primary: wb.primary || null, additional: [...(wb.additional || []), addSel.value] }, `已加上附加世界书：${addSel.value}`));
        box.append(
          el('div', { style: { borderTop: '1px solid var(--SmartThemeBorderColor, #444)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } }, [
            el('span', { textContent: '世界书', style: { fontSize: '0.9em' } }),
            el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [el('span', { textContent: '主', style: { fontSize: '0.8em', opacity: '0.7' } }), sel,
              wb.primary ? smallBtn('开关 ›', () => jumpBook(wb.primary, comeBack)) : null]),
            el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
              (wb.additional || []).map((n) => el('span', { style: { display: 'inline-flex', gap: '4px', maxWidth: '100%' } }, [
                chip(`📘 ${n} ›`, false, () => jumpBook(n, comeBack), { maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }),
                chip('✕', false, () => save({ primary: wb.primary || null, additional: wb.additional.filter((x) => x !== n) }, `已拿掉：${n}`)),
              ]))),
            addSel,
          ]),
        );
      }
    }

    // 本卡的人设（来自人设管理）
    const ps = personasOfCard(avatar);
    box.append(
      el('div', { style: { borderTop: '1px solid var(--SmartThemeBorderColor, #444)', paddingTop: '8px', display: 'flex', flexDirection: 'column', gap: '6px' } }, [
        el('span', { textContent: `本卡的人设（${ps.length}）`, style: { fontSize: '0.9em' } }),
        ps.length
          ? el('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap' } }, ps.map((p) =>
            el('div', { className: 'pm-row', onclick: () => jumpPersona(p.avatar, comeBack), style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' } }, [
              img(thumbUrl('persona', p.avatar), '30px'),
              el('span', { textContent: (p.title ? `${p.name} · ${p.title}` : p.name) + ' ›', style: { fontSize: '0.85em' } }),
            ])))
          : muted('还没有人设挂在这张卡上，可以在「人设」页里挂'),
      ]),
    );
  }

  // ==========================================================
  //  整理：一张张分 / 版本归组 / 分区设置
  // ==========================================================
  function showSorter(card, tab, startAt) {
    card.innerHTML = '';
    header(card, '整理角色卡', () => showHome(card));
    const store = loadStore();
    const tabs = el('div', { style: { display: 'flex', gap: '6px', flexShrink: '0' } }, [
      chip('一张张分', tab === 'one', () => showSorter(card, 'one'), { fontSize: '0.85em', padding: '4px 12px' }),
      chip('版本归组', tab === 'ver', () => showSorter(card, 'ver'), { fontSize: '0.85em', padding: '4px 12px' }),
      chip('分区设置', tab === 'zone', () => showSorter(card, 'zone'), { fontSize: '0.85em', padding: '4px 12px' }),
    ]);
    card.append(tabs);
    const box = scrollBox();
    box.style.gap = '12px';
    card.append(box);
    if (tab === 'one') sortOne(card, box, store, startAt);
    else if (tab === 'ver') sortVersions(card, box, store);
    else zoneSettings(card, box, store);
  }

  let queue = null; // 进入「一张张分」时排好的队，分完一张不会让后面的卡跳位置
  function sortOne(card, box, store, startAt) {
    if (!queue || startAt === undefined) {
      queue = cardList().filter((c) => !zonesOf(store, c.avatar).length).sort((a, b) => b.last - a.last).map((c) => c.avatar);
    }
    let i = Math.min(startAt || 0, Math.max(0, queue.length - 1));
    const left = () => cardList().filter((c) => !zonesOf(store, c.avatar).length).length;
    if (!queue.length) {
      box.append(muted('所有卡都分好区啦 ✧', { padding: '12px 2px', fontSize: '1em' }));
      return;
    }
    const paint = async () => {
      box.innerHTML = '';
      const av = queue[i];
      const idx = charIndex(av);
      if (idx < 0) {
        queue.splice(i, 1);
        if (!queue.length) return showSorter(card, 'one');
        i = Math.min(i, queue.length - 1);
        return paint();
      }
      try {
        await ctx().unshallowCharacter?.(charIndex(av));
      } catch (e) { /* 用简要信息 */ }
      const c = chars()[charIndex(av)];
      const name = String(c.name || '');
      const zs = zonesOf(store, av);
      box.append(
        el('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: '0.8em', opacity: '0.7' } }, [
          el('span', { textContent: `第 ${i + 1} / ${queue.length} 张` }),
          el('span', { textContent: `未分区还剩 ${left()} 张` }),
        ]),
      );
      const favOn = isFav(c);
      box.append(
        el('div', { style: { display: 'flex', gap: '12px', alignItems: 'center' } }, [
          Object.assign(img(thumbUrl('avatar', av), '62px'), { style: 'width:62px;height:80px;object-fit:cover;border-radius:8px;flex-shrink:0;border:1px solid var(--SmartThemeBorderColor,#555)' }),
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('div', { textContent: name, style: { fontWeight: 'bold', fontSize: '1.05em', wordBreak: 'break-all' } }),
            muted(`上次聊天：${ago(Number(c.date_last_chat) || 0)}`),
            el('span', {
              textContent: '看完整档案 ›', onclick: () => showProfile(card, av, () => showSorter(card, 'one', i)),
              style: { fontSize: '0.8em', color: 'var(--SmartThemeQuoteColor, #c8885a)', cursor: 'pointer' },
            }),
          ]),
          chip(favOn ? '⭐ 在追' : '☆ 在追', favOn, async () => {
            try {
              await setFav(av, !favOn);
            } catch (e) {
              toast('error', errText(e));
            }
            paint();
          }),
        ]),
      );
      const peek = fill(c.data?.creator_notes || c.creatorcomment || c.first_mes || c.description || '', name).replace(/\s+/g, ' ').trim();
      if (peek) {
        box.append(el('div', {
          textContent: peek.length > 120 ? peek.slice(0, 120) + '……' : peek,
          style: { fontSize: '0.85em', lineHeight: '1.55', opacity: '0.8', padding: '8px 10px', borderRadius: '8px', border: '1px dashed var(--SmartThemeBorderColor, #555)' },
        }));
      }
      box.append(muted('放进哪个分区（可以多选）'));
      box.append(
        el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', marginTop: '-6px' } },
          store.zones.map((id) => zoneChip(store, id, zs.includes(id), async () => {
            await setZone(av, id, !zs.includes(id));
            paint();
          }))),
      );
      box.append(
        el('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '6px', marginTop: '4px' } }, [
          btn('‹ 上一张', () => { if (i > 0) { i--; paint(); } else toast('info', '已经是第一张了'); }, { textAlign: 'center' }),
          btn('💬 打开', () => openCard(av).catch((e) => toast('error', errText(e))), { textAlign: 'center' }),
          btn('下一张 ›', () => { if (i < queue.length - 1) { i++; paint(); } else toast('success', '这一轮看完啦'); }, { textAlign: 'center', fontWeight: 'bold' }),
        ]),
      );
    };
    paint();
  }

  function sortVersions(card, box, store) {
    const sugg = versionSuggestions(store);
    box.append(el('div', { textContent: `发现 ${sugg.length} 组名字很像的卡`, style: { fontSize: '0.9em' } }));
    box.append(muted('收进同一个版本夹以后，列表里它们会叠成一行，点开再选。只是归在一起，不会改卡的任何内容。', { marginTop: '-6px' }));
    for (const s of sugg) {
      const nameInput = el('input', { className: 'text_pole', value: s.name, style: { flex: '1', minWidth: '0', margin: '0' } });
      box.append(
        el('div', { style: { border: '1px solid var(--SmartThemeBorderColor, #555)', borderRadius: '10px', padding: '10px', display: 'flex', flexDirection: 'column', gap: '8px' } }, [
          el('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, s.list.map((c) =>
            el('div', { style: { display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.85em' } }, [img(thumbUrl('avatar', c.avatar), '26px'), el('span', { textContent: c.name })]))),
          el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
            el('span', { textContent: '夹子名', style: { fontSize: '0.8em', opacity: '0.7', flexShrink: '0' } }),
            nameInput,
          ]),
          el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } }, [
            btn('不是同一张', () => {
              store.ignored.push(s.base);
              saveStore(store);
              showSorter(card, 'ver');
            }),
            btn('收进一个夹子', () => {
              store.groups.push({ id: uuid(), name: nameInput.value.trim() || s.name, members: s.list.map((c) => c.avatar) });
              saveStore(store);
              toast('success', `已收进「${nameInput.value.trim() || s.name}」`);
              showSorter(card, 'ver');
            }, { fontWeight: 'bold' }),
          ]),
        ]),
      );
    }
    if (store.groups.length) {
      box.append(sectionTitle(`已有的版本夹（${store.groups.length}）`));
      for (const g of store.groups) {
        const names = g.members.map((a) => chars().find((c) => c.avatar === a)?.name).filter(Boolean);
        box.append(
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '6px 2px', borderBottom: '1px solid var(--SmartThemeBorderColor, #444)' } }, [
            el('span', { textContent: '📁' }),
            el('div', { style: { flex: '1', minWidth: '0' } }, [el('b', { textContent: g.name }), muted(names.join('、'))]),
            chip('拆开', false, () => {
              store.groups = store.groups.filter((x) => x !== g);
              saveStore(store);
              showSorter(card, 'ver');
            }),
          ]),
        );
      }
    }
    if (store.ignored.length) {
      box.append(chip(`恢复被我标成「不是同一张」的 ${store.ignored.length} 组`, false, () => {
        store.ignored = [];
        saveStore(store);
        showSorter(card, 'ver');
      }, { alignSelf: 'flex-start' }));
    }
  }

  function zoneSettings(card, box, store) {
    box.append(muted('分区就是酒馆自己的标签：在这里改名、删掉，酒馆里的标签也会跟着变。'));
    for (const id of store.zones) {
      const tag = tagById(id);
      const n = Object.values(tagMap()).filter((l) => (l || []).includes(id)).length;
      const input = el('input', { className: 'text_pole', value: tag.name, style: { flex: '1', minWidth: '0', margin: '0' } });
      input.addEventListener('change', () => {
        const v = input.value.trim();
        if (!v) { input.value = tag.name; return; }
        tag.name = v;
        ctx().saveSettingsDebounced?.();
        refreshCharList();
        toast('success', `已改名：${v}`);
      });
      box.append(
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } }, [
          input,
          el('span', { textContent: `${n} 张`, style: { fontSize: '0.8em', opacity: '0.7', flexShrink: '0', width: '3.5em', textAlign: 'right' } }),
          chip('删除', false, () => {
            if (!P.confirm(`删除分区「${tag.name}」？${n} 张卡会从这个分区里拿出来，卡本身不受影响。`)) return;
            store.zones = store.zones.filter((x) => x !== id);
            saveStore(store);
            deleteTagEverywhere(id);
            toast('info', `已删除分区：${tag.name}`);
            showSorter(card, 'zone');
          }),
        ]),
      );
    }
    const add = el('input', { className: 'text_pole', placeholder: '新分区，比如：末世、西幻', style: { flex: '1', minWidth: '0', margin: '0' } });
    const doAdd = () => {
      const v = add.value.trim();
      if (!v) return;
      const t = findOrCreateTag(v);
      if (!store.zones.includes(t.id)) store.zones.push(t.id);
      saveStore(store);
      toast('success', `已加上分区：${v}`);
      showSorter(card, 'zone');
    };
    add.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') doAdd(); });
    box.append(el('div', { style: { display: 'flex', gap: '8px', marginTop: '6px' } }, [add, btn('添加', doAdd)]));
  }

  let renamedHandler = null;
  const renamedType = () => {
    const c = ctx();
    return c.eventTypes?.CHARACTER_RENAMED || c.event_types?.CHARACTER_RENAMED || 'character_renamed';
  };
  function init() {
    try {
      renamedHandler = (oldAv, newAv) => onCharacterRenamed(oldAv, newAv);
      ctx().eventSource?.on(renamedType(), renamedHandler);
    } catch (e) { /* 听不到改名事件也没关系 */ }
  }
  function dispose() {
    try {
      const es = ctx().eventSource;
      if (renamedHandler) (es?.removeListener || es?.off)?.call(es, renamedType(), renamedHandler);
    } catch (e) { /* 忽略 */ }
  }

  return { mount, profile: (card, avatar, back) => showProfile(card, avatar, back), cardList, currentCardAvatar, ago, thumbUrl, openCard, personasOfCard, init, dispose };
});

// ==========================================================
//  页签：人设（原「人设管理」）
// ==========================================================
const Personas = safeModule('人设', () => {
  const STORE_KEY = 'persona_manager_xf';
  const stUrl = (path) => new URL(path, doc.baseURI).href;
  function reqHeaders(opts) {
    const c = ctx();
    if (typeof c.getRequestHeaders === 'function') return c.getRequestHeaders(opts);
    return opts && opts.omitContentType ? {} : { 'Content-Type': 'application/json' };
  }

  // ---------- 人设列表 ----------
  // 只认有头像文件的才是真正的人设。人设生成器「覆盖当前人设」时会顺手往人设表里写一条
  // 「名字 → 描述」的记录，它没有头像文件，在这里归到「无效条目」，不混进名字里。
  let avatarFiles = null; // Set：酒馆里真实存在的人设头像文件；拿不到时为 null
  async function refreshAvatarFiles() {
    try {
      const res = await P.fetch(stUrl('api/avatars/get'), { method: 'POST', headers: reqHeaders(), body: '{}' });
      if (!res.ok) throw new Error(res.status);
      const list = await res.json();
      avatarFiles = Array.isArray(list)
        ? new Set(list.map((x) => (typeof x === 'string' ? x : x?.avatar || x?.name)).filter(Boolean))
        : null;
    } catch (e) {
      avatarFiles = null;
    }
  }
  const looksLikeImage = (k) => /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(k);
  const isRealAvatar = (k) => (avatarFiles ? avatarFiles.has(k) : looksLikeImage(k));

  function personaList() {
    const pu = ctx().powerUserSettings;
    if (!pu) return [];
    const names = pu.personas || {};
    const descs = pu.persona_descriptions || {};
    return Object.keys(names)
      .filter(isRealAvatar)
      .map((avatar) => {
        const name = String(names[avatar] ?? '').trim() || '（无名）';
        const rawTitle = String(descs[avatar]?.title ?? '').trim();
        return {
          avatar, name, rawTitle,
          title: rawTitle === name ? '' : rawTitle, // 标题和名字一样时不重复显示
          desc: String(descs[avatar]?.description ?? ''),
          lorebook: String(descs[avatar]?.lorebook ?? ''),
        };
      });
  }
  // 只有拿到了酒馆的头像文件清单，才敢说哪些是无效条目
  function junkList() {
    if (!avatarFiles) return [];
    const names = ctx().powerUserSettings?.personas || {};
    return Object.keys(names).filter((k) => !avatarFiles.has(k));
  }
  async function currentAvatar() {
    const m = await stModule('scripts/personas.js');
    if (m && typeof m.user_avatar === 'string' && m.user_avatar) return m.user_avatar;
    return ctx().chatMetadata?.persona || null;
  }
  function currentCard() {
    const c = ctx();
    if (c.groupId) return { group: true };
    const ch = c.characters?.[c.characterId];
    return ch ? { avatar: ch.avatar, name: ch.name } : null;
  }
  const chatOpen = () => {
    const c = ctx();
    return !!(c.chatId || (typeof c.getCurrentChatId === 'function' && c.getCurrentChatId()));
  };
  const lockedAvatar = () => ctx().chatMetadata?.persona || null;

  const bust = {}; // 换过头像的人设：给缩略图地址加个时间戳，避免看到旧图
  function thumbUrl(type, file) {
    const c = ctx();
    let url = '';
    try {
      if (typeof c.getThumbnailUrl === 'function') url = c.getThumbnailUrl(type, file);
    } catch (e) { /* 用下面的地址 */ }
    if (!url) url = stUrl(`thumbnail?type=${type}&file=${encodeURIComponent(file)}`);
    if (bust[file] && !url.startsWith('data:')) url += (url.includes('?') ? '&' : '?') + 't=' + bust[file];
    return url;
  }

  // ---------- 归类数据：存在酒馆设置里（会同步到服务器），拿不到时退回本机 ----------
  function loadStore() {
    const c = ctx();
    let s = c.extensionSettings?.[STORE_KEY];
    if (!s) {
      try {
        s = JSON.parse(P.localStorage.getItem(STORE_KEY));
      } catch (e) {
        s = null;
      }
    }
    s = s && typeof s === 'object' ? s : {};
    s.personas = s.personas || {};
    if (!Array.isArray(s.seen)) {
      // 第一次打开：现有的人设都算「见过」，以后新建的才进「新来的」
      s.seen = personaList().map((p) => p.avatar);
      saveStore(s);
    }
    return s;
  }
  function saveStore(s) {
    const c = ctx();
    if (c.extensionSettings && typeof c.saveSettingsDebounced === 'function') {
      c.extensionSettings[STORE_KEY] = s;
      c.saveSettingsDebounced();
    } else {
      try {
        P.localStorage.setItem(STORE_KEY, JSON.stringify(s));
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }
  }
  const cardsOf = (store, avatar) => store.personas[avatar]?.cards || [];
  const isNew = (store, avatar) => !store.seen.includes(avatar) && !cardsOf(store, avatar).length;
  function markSeen(store, avatar) {
    if (!store.seen.includes(avatar)) store.seen.push(avatar);
  }
  // 卡被删掉重新导入时文件名会变：按卡名找回来（同名卡只有一张时才自动认）
  function resolveCards(store) {
    const chars = ctx().characters || [];
    let changed = false;
    for (const info of Object.values(store.personas)) {
      for (const ref of info.cards || []) {
        if (chars.some((c) => c.avatar === ref.avatar)) continue;
        const same = chars.filter((c) => c.name === ref.name);
        if (same.length === 1) {
          ref.avatar = same[0].avatar;
          changed = true;
        }
      }
    }
    if (changed) saveStore(store);
  }
  function cardName(ref) {
    const ch = (ctx().characters || []).find((c) => c.avatar === ref.avatar);
    if (ch && ch.name !== ref.name) ref.name = ch.name; // 卡改名了就跟着改
    return ch ? ch.name : `${ref.name}（找不到这张卡）`;
  }

  // ---------- 切换、锁定 ----------
  async function slash(cmd) {
    if (hasTH('triggerSlash')) return await TH.triggerSlash(cmd);
    const c = ctx();
    if (typeof c.executeSlashCommandsWithOptions === 'function') return await c.executeSlashCommandsWithOptions(cmd, {});
    if (typeof c.executeSlashCommands === 'function') return await c.executeSlashCommands(cmd);
    throw new Error('找不到执行斜杠命令的接口');
  }
  async function lockHere(on) {
    try {
      await slash(`/persona-lock type=chat ${on ? 'on' : 'off'}`);
    } catch (e) {
      // 保底：直接改聊天记录里的锁定信息（酒馆自己也是这样存的）
      const c = ctx();
      if (on) c.chatMetadata.persona = await currentAvatar();
      else delete c.chatMetadata.persona;
      await c.saveMetadata();
    }
  }
  async function switchTo(avatar, lock) {
    const m = await stModule('scripts/personas.js');
    if (m && typeof m.setUserAvatar === 'function') {
      await m.setUserAvatar(avatar, { toastPersonaNameChange: false });
      if (lock) await lockHere(true);
    } else {
      // 保底：先把人设锁到本聊天，再重新载入聊天，让酒馆自己换过去
      const c = ctx();
      if (!chatOpen() || typeof c.reloadCurrentChat !== 'function') throw new Error('这个酒馆版本切换不了，请用酒馆自带的人设面板');
      const prev = c.chatMetadata.persona;
      c.chatMetadata.persona = avatar;
      await c.saveMetadata();
      await c.reloadCurrentChat();
      if (!lock) {
        // 只是临时换上：把这个聊天原来的锁定还回去
        const meta = ctx().chatMetadata;
        if (prev) meta.persona = prev;
        else delete meta.persona;
        await ctx().saveMetadata();
      }
    }
  }

  // ---------- 修改人设：名字 / 标题 / 描述 / 世界书 ----------
  function descriptor(avatar) {
    const pu = ctx().powerUserSettings;
    pu.persona_descriptions = pu.persona_descriptions || {};
    return (pu.persona_descriptions[avatar] = pu.persona_descriptions[avatar] || { description: '' });
  }
  async function refreshStList(avatar) {
    ctx().saveSettingsDebounced?.();
    try {
      const m = await stModule('scripts/personas.js');
      if (m && typeof m.getUserAvatars === 'function') await m.getUserAvatars(true, avatar); // 让酒馆的人设列表也刷新
    } catch (e) { /* 不影响保存 */ }
  }
  async function setTitle(avatar, title) {
    const d = descriptor(avatar);
    if (title) d.title = title;
    else delete d.title;
    await refreshStList(avatar);
  }
  async function renamePersona(avatar, newName) {
    ctx().powerUserSettings.personas[avatar] = newName;
    if (avatar === (await currentAvatar())) {
      // 正在用的人设：和酒馆自己改名一样，顺便更新当前用户名
      const s = await stModule('script.js');
      if (s && typeof s.setUserName === 'function') await s.setUserName(newName);
    }
    await refreshStList(avatar);
  }
  async function setDescription(avatar, text) {
    const pu = ctx().powerUserSettings;
    if (avatar === (await currentAvatar())) {
      // 正在用的人设：填进酒馆自己的描述框，让酒馆按平时的流程保存（和手动在人设面板里改一样）
      const box = doc.getElementById('persona_description');
      if (box) {
        box.value = text;
        box.dispatchEvent(new P.Event('input', { bubbles: true }));
        if (pu.persona_description === text) return refreshStList(avatar);
      }
      pu.persona_description = text;
    }
    descriptor(avatar).description = text;
    await refreshStList(avatar);
  }
  async function setLorebook(avatar, book) {
    const pu = ctx().powerUserSettings;
    descriptor(avatar).lorebook = book;
    if (avatar === (await currentAvatar())) {
      pu.persona_description_lorebook = book; // 正在用的人设，酒馆读的是这一份
      doc.getElementById('persona_lore_button')?.classList.toggle('world_set', !!book);
    }
    await refreshStList(avatar);
  }
  async function worldNames() {
    try {
      if (hasTH('getWorldbookNames')) return (await TH.getWorldbookNames()) || [];
      if (hasTH('getLorebooks')) return (await TH.getLorebooks()) || [];
      const wi = await stModule('scripts/world-info.js');
      if (Array.isArray(wi?.world_names)) return [...wi.world_names];
    } catch (e) { /* 读不到就不显示 */ }
    return null;
  }

  // ---------- 复制一份 / 换头像 / 清理无效条目 / 人设生成器 ----------
  async function duplicatePersona(src) {
    const c = ctx();
    const pu = c.powerUserSettings;
    const name = String(pu.personas[src] ?? '');
    const imgRes = await P.fetch(stUrl('User Avatars/' + src), { cache: 'no-cache' });
    if (!imgRes.ok) throw new Error('读不到原来的头像');
    const blob = await imgRes.blob();
    const newId = `${Date.now()}-${name.replace(/[^a-zA-Z0-9]/g, '')}.png`;
    const form = new P.FormData();
    form.append('avatar', new P.File([blob], newId, { type: blob.type || 'image/png' }));
    form.append('overwrite_name', newId);
    const up = await P.fetch(stUrl('api/avatars/upload'), { method: 'POST', headers: reqHeaders({ omitContentType: true }), body: form });
    if (!up.ok) throw new Error('复制头像失败：' + up.status);
    const data = await up.json().catch(() => ({}));
    const id = data?.path || newId;
    const old = JSON.parse(JSON.stringify(pu.persona_descriptions?.[src] || { description: '' }));
    const base = old.title && old.title !== name ? old.title : '';
    pu.personas[id] = name;
    descriptor(id);
    pu.persona_descriptions[id] = { ...old, title: base ? `${base}·副本` : '副本', connections: [] }; // 不复制角色卡锁定
    if (avatarFiles) avatarFiles.add(id);
    const store = loadStore();
    if (store.personas[src]) store.personas[id] = JSON.parse(JSON.stringify(store.personas[src])); // 挂的卡也一起带上
    markSeen(store, id);
    saveStore(store);
    await refreshStList(id);
    return id;
  }
  // 换头像走酒馆自己的流程（同一个上传入口，有裁剪框），换完自动刷新
  function changeAvatar(avatar, onDone) {
    const input = doc.getElementById('avatar_upload_file');
    const target = doc.getElementById('avatar_upload_overwrite');
    if (!input || !target) throw new Error('找不到酒馆的换头像入口');
    target.value = avatar;
    input.addEventListener('change', () => {
      const list = doc.getElementById('user_avatar_block');
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        obs && obs.disconnect();
        bust[avatar] = Date.now();
        onDone();
      };
      const obs = list ? new P.MutationObserver(() => setTimeout(finish, 300)) : null;
      if (obs) obs.observe(list, { childList: true, subtree: true });
      setTimeout(finish, 20000);
    }, { once: true });
    input.click();
  }
  async function cleanJunk(keys) {
    const pu = ctx().powerUserSettings;
    for (const k of keys) {
      delete pu.personas[k];
      if (pu.persona_descriptions) delete pu.persona_descriptions[k];
    }
    ctx().saveSettingsDebounced?.();
  }
  const weaverReady = () => typeof P.openPersonaWeaver === 'function';
  function openWeaver() {
    closePanel();
    try {
      P.openPersonaWeaver();
    } catch (e) {
      toast('error', '打不开人设生成器：' + errText(e));
    }
  }

  // ---------- 小工具 ----------
  function el(tag, props = {}, children = []) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'style') Object.assign(node.style, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  }
  function btn(text, onClick, extraStyle = {}) {
    return el('div', {
      className: 'menu_button', textContent: text, onclick: onClick,
      style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
    });
  }
  function chip(text, active, onClick, extra = {}) {
    return el('span', {
      textContent: text,
      onclick: (ev) => { ev.stopPropagation(); onClick && onClick(); },
      style: {
        fontSize: '0.8em', padding: '3px 9px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
        border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
        background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
        color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', opacity: active ? '1' : '0.8', ...extra,
      },
    });
  }
  const badge = (text) =>
    el('span', {
      textContent: text,
      style: { fontSize: '0.72em', padding: '1px 6px', borderRadius: '6px', flexShrink: '0', whiteSpace: 'nowrap',
        background: 'var(--SmartThemeQuoteColor, #c8885a)', color: 'var(--wbm-on-accent, #fff)' },
    });
  const muted = (text, extra = {}) => el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.6', ...extra } });
  const sectionTitle = (text) =>
    el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.7', padding: '10px 2px 4px', fontWeight: 'bold' } });
  function img(src, size) {
    return el('img', {
      src, loading: 'lazy', alt: '',
      style: { width: size, height: size, objectFit: 'cover', borderRadius: '8px', flexShrink: '0',
        border: '1px solid var(--SmartThemeBorderColor, #555)' },
    });
  }
  // 描述摘要：去掉开头千篇一律的「基本信息：姓名：xx」，把真正不一样的地方露出来
  function descSnippet(p, n = 60) {
    const esc = p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return p.desc
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^【?基本信息】?\s*[:：]?\s*/, '')
      .replace(new RegExp('^姓名\\s*[:：]\\s*' + esc + '\\s*[,，;；。]?\\s*'), '')
      .slice(0, n);
  }

  // 每页顶上一行用工作台共用的样式
  const header = (box, title, back, extra) => wbHeader(box, title, back, extra);
  const scrollBox = () =>
    el('div', { style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column' } });
  const smallBtn = (text, onClick, extra = {}) =>
    btn(text, (ev) => { ev.stopPropagation(); onClick(); }, { padding: '3px 10px', fontSize: '0.85em', flexShrink: '0', ...extra });

  // ==========================================================
  //  首页：当前人设 / 本卡可用 / 新来的 / 名字 → 卡 → 人设
  // ==========================================================
  const ui = { selName: null, query: '', scroll: 0 };
  const ALL = '\u0000all';

  async function mount(card) {
    card.innerHTML = '';
    if (!ctx().powerUserSettings) {
      header(card, '人设');
      card.append(muted('读不到酒馆的人设数据，请把酒馆更新到新版本再试'));
      return;
    }
    ui.query = '';
    ui.selName = null;
    ui.scroll = 0;
    card.append(muted('读取中…'));
    await refreshAvatarFiles();
    await showHome(card);
  }

  async function doSwitch(card, p, lock, then) {
    try {
      await switchTo(p.avatar, lock);
      toast('success', `${lock ? '已锁定到这个聊天' : '已换上'}：${p.name}${p.title ? ' · ' + p.title : ''}`);
    } catch (e) {
      toast('error', '换上失败：' + errText(e));
    }
    await then();
  }

  async function showHome(card) {
    card.innerHTML = '';
    let wv = null;
    if (weaverReady()) {
      wv = btn('✨', openWeaver, { padding: '4px 8px', minWidth: '34px', boxSizing: 'border-box', textAlign: 'center' });
      wv.title = '打开人设生成器';
    }
    header(card, '人设', null, wv);
    const store = loadStore();
    resolveCards(store);
    const all = personaList();
    const byAvatar = new Map(all.map((p) => [p.avatar, p]));
    const cur = await currentAvatar();
    const lockAv = lockedAvatar();
    const curCard = currentCard();
    const curP = byAvatar.get(cur);
    if (!ui.selName) ui.selName = curP ? curP.name : ALL;
    const home = () => showHome(card);
    const cardsLabel = (p) => cardsOf(store, p.avatar).map(cardName).join('、');

    // 当前人设
    card.append(
      el('div', {
        onclick: () => curP && showDetail(card, curP.avatar),
        style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '8px', borderRadius: '10px', flexShrink: '0',
          border: '1px solid var(--SmartThemeBorderColor, #555)', cursor: curP ? 'pointer' : 'default' },
      }, curP
        ? [
          img(thumbUrl('persona', curP.avatar), '42px'),
          el('div', { style: { flex: '1', minWidth: '0' } }, [
            el('div', { style: { display: 'flex', gap: '6px', alignItems: 'baseline', minWidth: '0' } }, [
              el('b', { textContent: curP.name, style: { whiteSpace: 'nowrap' } }),
              curP.title ? el('span', { textContent: curP.title, style: { fontSize: '0.85em', opacity: '0.75', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }) : null,
            ]),
            muted(
              lockAv === cur ? '🔒 已锁定在这个聊天' : lockAv ? '临时用着，这个聊天锁定的是另一个人设' : chatOpen() ? '没有锁定在这个聊天' : '当前没有打开聊天',
            ),
          ]),
          el('span', { textContent: '当前 ›', style: { fontSize: '0.8em', opacity: '0.6', flexShrink: '0' } }),
        ]
        : [muted('还没有选择人设')]),
    );

    const search = el('input', {
      className: 'text_pole', type: 'search', placeholder: '搜索名字、备注、描述、卡名…', value: ui.query,
      style: { width: '100%', margin: '0', boxSizing: 'border-box', flexShrink: '0' },
    });
    card.append(search);
    const box = scrollBox();
    card.append(box);
    const row = (p, opts = {}) => personaRow(card, p, { cur, lockAv, store, home, ...opts });

    function render() {
      box.innerHTML = '';
      const q = ui.query.trim().toLowerCase();
      if (q) {
        const hit = all.filter((p) => [p.name, p.rawTitle, p.desc, cardsLabel(p)].join('\n').toLowerCase().includes(q));
        box.append(sectionTitle(`🔍 搜索结果（${hit.length}）`));
        for (const p of hit) box.append(row(p, { showName: true, cards: cardsLabel(p) }));
        if (!hit.length) box.append(muted('没有找到', { padding: '6px 2px' }));
        return;
      }

      // 本卡可用
      if (curCard && !curCard.group) {
        const mine = all.filter((p) => cardsOf(store, p.avatar).some((r) => r.avatar === curCard.avatar));
        box.append(sectionTitle(`🎴 本卡可用 · ${curCard.name}（${mine.length}）`));
        for (const p of mine) box.append(row(p, { showName: true }));
        if (!mine.length) box.append(muted('还没有人设挂在这张卡上：点开一个人设，选「挂到当前卡」', { padding: '2px 2px 6px' }));
      } else if (curCard && curCard.group) {
        box.append(muted('现在是群聊，没有「本卡可用」', { padding: '8px 2px' }));
      }

      // 新来的
      const fresh = all.filter((p) => isNew(store, p.avatar));
      if (fresh.length) {
        box.append(sectionTitle(`📥 新来的，等你归类（${fresh.length}）`));
        for (const p of fresh) box.append(row(p, { showName: true, fresh: true }));
      }

      // 名字标签（最前面是「全部」）
      const byName = new Map();
      for (const p of all) {
        if (!byName.has(p.name)) byName.set(p.name, []);
        byName.get(p.name).push(p);
      }
      const names = [...byName.keys()].sort((a, b) => byName.get(b).length - byName.get(a).length || a.localeCompare(b, 'zh'));
      if (!names.length) {
        box.append(muted('酒馆里还没有人设', { padding: '8px 2px' }));
      } else {
        if (ui.selName !== ALL && !byName.has(ui.selName)) ui.selName = ALL;
        box.append(sectionTitle('👤 按名字'));
        box.append(
          el('div', {
            className: 'pm-chips',
            style: { display: 'flex', gap: '6px', overflowX: 'auto', padding: '2px 2px 6px', flexShrink: '0', scrollbarWidth: 'none' },
          }, [
            chip(`全部 ${all.length}`, ui.selName === ALL, () => { ui.selName = ALL; render(); }, { fontSize: '0.85em', padding: '4px 11px' }),
            ...names.map((n) =>
              chip(`${n} ${byName.get(n).length}`, n === ui.selName, () => { ui.selName = n; render(); },
                { fontSize: '0.85em', padding: '4px 11px', maxWidth: '12em', overflow: 'hidden', textOverflow: 'ellipsis' }),
            ),
          ]),
        );

        if (ui.selName === ALL) {
          // 全部：一个名字一组，每行写上挂在哪些卡
          for (const n of names) {
            box.append(sectionTitle(`　👤 ${n}（${byName.get(n).length}）`));
            for (const p of byName.get(n)) box.append(row(p, { indent: true, cards: cardsLabel(p) }));
          }
        } else {
          // 某个名字：按卡分组，最后是没挂卡的
          const groups = new Map();
          const loose = [];
          for (const p of byName.get(ui.selName)) {
            const refs = cardsOf(store, p.avatar);
            if (!refs.length) loose.push(p);
            for (const r of refs) {
              if (!groups.has(r.avatar)) groups.set(r.avatar, { ref: r, items: [] });
              groups.get(r.avatar).items.push(p);
            }
          }
          const ordered = [...groups.values()].sort((a, b) => {
            if (curCard && a.ref.avatar === curCard.avatar) return -1;
            if (curCard && b.ref.avatar === curCard.avatar) return 1;
            return cardName(a.ref).localeCompare(cardName(b.ref), 'zh');
          });
          for (const g of ordered) {
            box.append(sectionTitle(`　🎴 ${cardName(g.ref)}（${g.items.length}）`));
            for (const p of g.items) box.append(row(p, { indent: true }));
          }
          if (loose.length) {
            box.append(sectionTitle(`　📂 还没挂卡（${loose.length}）`));
            for (const p of loose) box.append(row(p, { indent: true }));
          }
        }
      }

      // 无效条目（人设生成器留下的）
      const junk = junkList();
      if (junk.length) {
        box.append(sectionTitle(`🧹 无效条目（${junk.length}）`));
        box.append(muted('人设表里有几条记录没有对应的头像文件，不是真正的人设。多半是人设生成器「覆盖当前人设」时顺手写进去的，删掉不影响任何人设。', { padding: '0 2px 6px' }));
        box.append(
          el('div', { style: { display: 'flex', gap: '6px', paddingBottom: '10px' } }, [
            smallBtn('清理掉', async () => {
              if (!P.confirm(`删除这 ${junk.length} 条无效记录？真正的人设不受影响。`)) return;
              await cleanJunk(junk);
              toast('success', `已清理 ${junk.length} 条无效记录`);
              render();
            }),
          ]),
        );
      }
    }

    search.addEventListener('input', () => {
      ui.query = search.value;
      render();
    });
    box.addEventListener('scroll', () => { ui.scroll = box.scrollTop; });
    render();
    box.scrollTop = ui.scroll;
  }

  function personaRow(card, p, o) {
    const isCur = p.avatar === o.cur;
    // 名字组里同名的一排，主标题用备注更好认；其他地方显示「名字 + 备注」
    const main = !o.showName && p.title ? p.title : p.name;
    const extra = o.showName && p.title ? p.title : '';
    const sub = [o.cards ? '🎴 ' + o.cards : '', descSnippet(p)].filter(Boolean).join(' · ') || '（没有描述）';
    return el('div', {
      className: 'pm-row',
      onclick: () => showDetail(card, p.avatar),
      style: {
        display: 'flex', alignItems: 'center', gap: '10px', padding: '8px 2px', cursor: 'pointer',
        paddingLeft: o.indent ? '14px' : '2px', borderBottom: '1px solid var(--SmartThemeBorderColor, #444)',
      },
    }, [
      img(thumbUrl('persona', p.avatar), '40px'),
      el('div', { style: { flex: '1', minWidth: '0' } }, [
        el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '6px', minWidth: '0' } }, [
          el('span', {
            textContent: main,
            style: { fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flexShrink: '0', maxWidth: '70%' },
          }),
          extra
            ? el('span', { textContent: extra, style: { fontSize: '0.85em', opacity: '0.75', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } })
            : null,
        ]),
        el('div', {
          textContent: sub,
          style: { fontSize: '0.8em', opacity: '0.6', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
        }),
      ]),
      isCur ? badge(o.lockAv === p.avatar ? '🔒 当前' : '当前') : chip('换上', false, () => doSwitch(card, p, false, o.home)),
      o.fresh
        ? chip('放着', false, async () => {
          markSeen(o.store, p.avatar);
          saveStore(o.store);
          await o.home();
        }, { opacity: '0.6' })
        : null,
    ]);
  }

  // ==========================================================
  //  人设详情：换上 / 锁定 / 改名 / 备注 / 头像 / 复制 / 挂卡 / 世界书 / 描述
  // ==========================================================
  async function showDetail(card, avatar, backTo) {
    card.innerHTML = '';
    let descDirty = false;
    const back = () => {
      if (descDirty && !P.confirm('描述改了还没保存，直接返回吗？')) return;
      if (backTo) backTo();
      else showHome(card);
    };
    header(card, '人设详情', back);
    const store = loadStore();
    const p = personaList().find((x) => x.avatar === avatar);
    if (!p) {
      card.append(muted('找不到这个人设，可能已经被删掉了'));
      return;
    }
    const cur = await currentAvatar();
    const lockAv = lockedAvatar();
    const curCard = currentCard();
    const isCur = cur === avatar;
    const reload = () => showDetail(card, avatar, backTo);
    // 从这页跳去别的页签后，「返回」回到这个人设的详情
    const comeBack = () => { selectTab('personas'); Hub.mounted.personas = true; return reload(); };
    const box = scrollBox();
    box.style.gap = '14px';
    card.append(box);
    const fieldBox = (label, ...children) =>
      el('div', { style: { display: 'flex', flexDirection: 'column', gap: '5px' } }, [
        el('span', { textContent: label, style: { fontSize: '0.85em', opacity: '0.75' } }),
        ...children,
      ]);
    const input = (value, placeholder) =>
      el('input', { className: 'text_pole', value, placeholder, style: { width: '100%', margin: '0', boxSizing: 'border-box' } });
    const act = async (fn, okMsg) => {
      try {
        await fn();
        if (okMsg) toast('success', okMsg);
      } catch (e) {
        toast('error', '操作失败：' + errText(e));
      }
      await reload();
    };

    // 头像（点一下换头像）+ 名字
    const doChangeAvatar = () => {
      try {
        changeAvatar(avatar, () => {
          toast('success', '头像已更换');
          reload();
        });
      } catch (e) {
        toast('error', errText(e));
      }
    };
    const face = img(thumbUrl('persona', avatar), '72px');
    face.style.cursor = 'pointer';
    face.addEventListener('click', doChangeAvatar);
    box.append(
      el('div', { style: { display: 'flex', gap: '12px', alignItems: 'center' } }, [
        el('div', { style: { position: 'relative', flexShrink: '0' } }, [
          face,
          el('span', {
            textContent: '换', onclick: doChangeAvatar,
            style: { position: 'absolute', right: '-4px', bottom: '-4px', fontSize: '0.7em', padding: '1px 5px', borderRadius: '6px', cursor: 'pointer',
              background: 'var(--SmartThemeQuoteColor, #c8885a)', color: 'var(--wbm-on-accent, #fff)' },
          }),
        ]),
        el('div', { style: { flex: '1', minWidth: '0' } }, [
          el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' } }, [
            el('b', { textContent: p.name, style: { fontSize: '1.15em' } }),
            isCur ? badge(lockAv === avatar ? '🔒 当前' : '当前') : null,
          ]),
          p.title ? el('div', { textContent: p.title, style: { fontSize: '0.9em', opacity: '0.8' } }) : null,
          muted(avatar, { wordBreak: 'break-all', fontSize: '0.72em' }),
        ]),
      ]),
    );

    // 换上 / 锁定
    const actions = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } });
    if (!isCur) actions.append(btn('换上', () => doSwitch(card, p, false, reload)));
    if (chatOpen()) {
      if (isCur && lockAv === avatar) actions.append(btn('🔓 解除本聊天锁定', () => act(() => lockHere(false), '已解除本聊天的人设锁定')));
      else actions.append(btn(isCur ? '🔒 锁定到本聊天' : '🔒 换上并锁定到本聊天', () => doSwitch(card, p, true, reload), { fontWeight: 'bold' }));
    }
    box.append(actions);
    if (chatOpen()) box.append(muted('锁定后，以后打开这个聊天会自动换回这个人设。换着开场白玩时，每个聊天各锁各的就行。', { marginTop: '-8px' }));

    // 更多：复制 / 生成器
    const more = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
      btn('🖼 换头像', doChangeAvatar),
      btn('⧉ 复制一份', async () => {
        try {
          const id = await duplicatePersona(avatar);
          toast('success', '已复制一份，改改备注和描述就是新人设啦');
          await showDetail(card, id);
        } catch (e) {
          toast('error', '复制失败：' + errText(e));
        }
      }),
      weaverReady()
        ? btn('✨ 用生成器改写', async () => {
          if (!isCur) {
            try {
              await switchTo(avatar, false);
            } catch (e) {
              return toast('error', '换上失败：' + errText(e));
            }
          }
          openWeaver();
        })
        : null,
    ]);
    box.append(more);
    if (weaverReady()) box.append(muted('人设生成器的「覆盖当前人设」改的是正在用的人设，所以会先换上这个人设再打开生成器。', { marginTop: '-8px' }));

    // 名字
    const nameInput = input(p.name, '名字');
    nameInput.addEventListener('change', async () => {
      const v = nameInput.value.trim();
      if (!v) {
        nameInput.value = p.name;
        return toast('warning', '名字不能为空');
      }
      if (v === p.name) return;
      try {
        await renamePersona(avatar, v);
        toast('success', `已改名：${v}`);
      } catch (e) {
        toast('error', '改名失败：' + errText(e));
      }
      reload();
    });
    nameInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') nameInput.blur(); });
    box.append(fieldBox('名字', nameInput, isCur ? muted('改名后，已经发出去的消息上显示的还是旧名字') : null));

    // 备注（酒馆自带的人设标题）
    const titleInput = input(p.rawTitle, '比如：现在线、未来线、十八岁·上学');
    titleInput.addEventListener('change', async () => {
      const v = titleInput.value.trim();
      if (v === p.rawTitle) return;
      try {
        await setTitle(avatar, v);
        p.rawTitle = v;
        toast('success', v ? `备注已保存：${v}` : '已清空备注');
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    });
    titleInput.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') titleInput.blur(); });
    box.append(fieldBox('备注', titleInput,
      muted(p.rawTitle && p.rawTitle === p.name ? '现在备注和名字一样，改成「现在线」「未来线」这种更好认' : '写进酒馆自带的「人设标题」，酒馆的人设列表里也能看到')));

    // 挂在哪些卡下
    const refs = cardsOf(store, avatar);
    const setRefs = (list) => {
      store.personas[avatar] = { ...(store.personas[avatar] || {}), cards: list };
      if (!list.length) delete store.personas[avatar];
      markSeen(store, avatar);
      saveStore(store);
    };
    const cardChips = el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
      refs.length
        ? refs.map((r) => el('span', { style: { display: 'inline-flex', gap: '4px', maxWidth: '100%' } }, [
          chip(`🎴 ${cardName(r)} ›`, false, () => jumpCard(r.avatar, comeBack), { maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }),
          chip('✕', false, () => {
            setRefs(refs.filter((x) => x.avatar !== r.avatar));
            toast('info', `已从「${r.name}」拿下来`);
            reload();
          }),
        ]))
        : [muted('还没挂在任何卡下')],
    );
    const addBox = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } });
    if (curCard && !curCard.group && !refs.some((r) => r.avatar === curCard.avatar)) {
      // 卡名长也不会竖成一条：单独占一整行
      addBox.append(btn(`＋ 挂到当前卡：${curCard.name}`, () => {
        setRefs([...refs, { avatar: curCard.avatar, name: curCard.name }]);
        toast('success', `已挂到「${curCard.name}」`);
        reload();
      }, { whiteSpace: 'normal', textAlign: 'left', width: '100%', boxSizing: 'border-box', wordBreak: 'break-all' }));
    }
    addBox.append(
      el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, [
        btn('＋ 挂到其他卡…', () => showCardPicker(card, avatar)),
        isNew(store, avatar)
          ? btn('先放着', () => {
            markSeen(store, avatar);
            saveStore(store);
            toast('info', '已放进「还没挂卡」');
            reload();
          })
          : null,
      ]),
    );
    box.append(fieldBox('挂在这些卡下', cardChips, addBox));

    // 人设世界书
    const books = await worldNames();
    if (books) {
      const sel = el('select', { className: 'text_pole', style: { flex: '1', minWidth: '0', margin: '0', boxSizing: 'border-box' } });
      sel.append(el('option', { value: '', textContent: '（不绑定）' }));
      const list = p.lorebook && !books.includes(p.lorebook) ? [...books, p.lorebook] : books;
      for (const b of [...list].sort((a, b) => a.localeCompare(b, 'zh'))) sel.append(el('option', { value: b, textContent: b }));
      sel.value = p.lorebook;
      sel.addEventListener('change', async () => {
        try {
          await setLorebook(avatar, sel.value);
          p.lorebook = sel.value;
          toast('success', sel.value ? `已绑定世界书：${sel.value}` : '已解除人设世界书');
        } catch (e) {
          toast('error', '保存失败：' + errText(e));
        }
      });
      const jump = smallBtn('开关 ›', () => sel.value && jumpBook(sel.value, comeBack));
      jump.style.display = sel.value ? '' : 'none';
      sel.addEventListener('change', () => { jump.style.display = sel.value ? '' : 'none'; });
      box.append(fieldBox('人设世界书', el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [sel, jump]),
        muted('用这个人设时，这本世界书也会一起生效')));
    }

    // 描述（可以改）
    const area = el('textarea', {
      className: 'text_pole', rows: 12,
      style: { width: '100%', margin: '0', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.55', fontFamily: 'inherit' },
    });
    area.value = p.desc;
    const count = el('span', { style: { fontSize: '0.75em', opacity: '0.55' } });
    const saveDesc = btn('保存描述', async () => {
      if (!descDirty) return toast('info', '描述没有改动');
      try {
        await setDescription(avatar, area.value);
        p.desc = area.value;
        descDirty = false;
        refresh();
        toast('success', '描述已保存');
      } catch (e) {
        toast('error', '保存失败：' + errText(e));
      }
    }, { fontWeight: 'bold' });
    const refresh = () => {
      descDirty = area.value !== p.desc;
      count.textContent = `${area.value.length} 字`;
      saveDesc.textContent = descDirty ? '保存描述 •' : '保存描述';
    };
    area.addEventListener('input', refresh);
    refresh();
    box.append(
      fieldBox('描述', area,
        el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } }, [
          count,
          el('span', { style: { flex: '1' } }),
          btn('还原', () => { area.value = p.desc; refresh(); }),
          saveDesc,
        ])),
    );
  }

  // ---------- 选卡 ----------
  function showCardPicker(card, avatar) {
    card.innerHTML = '';
    header(card, '挂到哪张卡', () => showDetail(card, avatar));
    const store = loadStore();
    const refs = cardsOf(store, avatar);
    const search = el('input', {
      className: 'text_pole', type: 'search', placeholder: '搜索角色卡…',
      style: { width: '100%', margin: '0', boxSizing: 'border-box', flexShrink: '0' },
    });
    card.append(search);
    const box = scrollBox();
    card.append(box);
    const chars = [...(ctx().characters || [])].filter((c) => c && c.avatar).sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh'));
    const render = () => {
      box.innerHTML = '';
      const q = search.value.trim().toLowerCase();
      const list = chars.filter((c) => !q || String(c.name).toLowerCase().includes(q));
      for (const c of list) {
        const on = refs.some((r) => r.avatar === c.avatar);
        box.append(
          el('div', {
            className: 'pm-row',
            onclick: () => {
              if (on) return toast('info', '已经挂在这张卡下了');
              store.personas[avatar] = { ...(store.personas[avatar] || {}), cards: [...refs, { avatar: c.avatar, name: c.name }] };
              markSeen(store, avatar);
              saveStore(store);
              toast('success', `已挂到「${c.name}」`);
              showDetail(card, avatar);
            },
            style: { display: 'flex', alignItems: 'center', gap: '10px', padding: '7px 2px', cursor: 'pointer',
              borderBottom: '1px solid var(--SmartThemeBorderColor, #444)', opacity: on ? '0.5' : '1' },
          }, [
            img(thumbUrl('avatar', c.avatar), '36px'),
            el('span', { textContent: c.name, style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
            on ? el('span', { textContent: '已挂', style: { fontSize: '0.8em', opacity: '0.7' } }) : null,
          ]),
        );
      }
      if (!list.length) box.append(muted('没有找到这张卡', { padding: '6px 2px' }));
    };
    search.addEventListener('input', render);
    render();
  }

  return { mount, detail: (card, avatar, back) => showDetail(card, avatar, back), personaList, currentAvatar, lockedAvatar, chatOpen, thumbUrl };
});

// ==========================================================
//  页签：世界书（原「世界书管家」）
// ==========================================================
const Books = safeModule('世界书', () => {
  const DEFAULT_MARK = '↓↓↓'; // 默认的分隔标记
  const STORE_KEY = 'wb_category_toggle_v2'; // 设置和方案存在浏览器本地（沿用 v2 的存档）
  // ---------- 兼容酒馆助手新旧两套接口 ----------
  function getApi() {
    if (hasTH('getWorldbook') && hasTH('updateWorldbookWith')) {
      // 新版：getWorldbook / updateWorldbookWith，条目标题字段叫 name
      return {
        names: async () => (hasTH('getWorldbookNames') ? await TH.getWorldbookNames() : []),
        read: async (book) =>
          (await TH.getWorldbook(book)).map((e, i) => ({
            uid: e.uid, title: String(e.name ?? ''), enabled: !!e.enabled,
            constant: e.strategy?.type === 'constant', order: i, // 新版已按世界书里的顺序排好
          })),
        setEnabled: async (book, uidMap) => {
          await TH.updateWorldbookWith(book, (list) =>
            list.map((e) => (uidMap.has(e.uid) ? { ...e, enabled: uidMap.get(e.uid) } : e)),
          );
        },
        getGlobal: hasTH('getGlobalWorldbookNames') ? async () => await TH.getGlobalWorldbookNames() : null,
        setGlobal: hasTH('rebindGlobalWorldbooks') ? async (names) => await TH.rebindGlobalWorldbooks(names) : null,
        getChar: hasTH('getCharWorldbookNames') ? async () => await TH.getCharWorldbookNames('current') : null,
        setChar: hasTH('rebindCharWorldbooks') ? async (cw) => await TH.rebindCharWorldbooks('current', cw) : null,
        detail: async (book, uid) => {
          const e = (await TH.getWorldbook(book)).find((x) => x.uid === uid);
          return e ? detailFromNew(e) : null;
        },
        saveDetail: async (book, uid, patch) => {
          await TH.updateWorldbookWith(book, (list) => list.map((e) => (e.uid === uid ? patchNew(e, patch) : e)));
        },
      };
    }
    if (hasTH('getLorebookEntries') && hasTH('setLorebookEntries')) {
      // 旧版：getLorebookEntries / setLorebookEntries，条目标题字段叫 comment
      return {
        names: async () => (hasTH('getLorebooks') ? await TH.getLorebooks() : []),
        read: async (book) =>
          (await TH.getLorebookEntries(book)).map((e) => ({
            uid: e.uid, title: String(e.comment ?? ''), enabled: !!e.enabled,
            constant: e.type === 'constant', order: e.display_index ?? e.uid,
          })),
        setEnabled: async (book, uidMap) => {
          await TH.setLorebookEntries(book, [...uidMap].map(([uid, enabled]) => ({ uid, enabled })));
        },
        getGlobal: hasTH('getLorebookSettings')
          ? async () => (await TH.getLorebookSettings()).selected_global_lorebooks || []
          : null,
        setGlobal: hasTH('setLorebookSettings')
          ? async (names) => await TH.setLorebookSettings({ selected_global_lorebooks: names })
          : null,
        getChar: hasTH('getCharLorebooks') ? async () => await TH.getCharLorebooks({ type: 'all' }) : null,
        setChar: hasTH('setCurrentCharLorebooks') ? async (cw) => await TH.setCurrentCharLorebooks(cw) : null,
        detail: async (book, uid) => {
          const e = (await TH.getLorebookEntries(book)).find((x) => x.uid === uid);
          return e ? detailFromOld(e) : null;
        },
        saveDetail: async (book, uid, patch) => {
          await TH.setLorebookEntries(book, [{ uid, ...patchOld(patch) }]);
        },
      };
    }
    return null;
  }

  // ---------- 条目详情：新旧接口统一成同一种格式 ----------
  // posv 是插入位置；按深度插入时带上身份，比如 at_depth:system
  function detailFromNew(e) {
    const st = e.strategy || {}, k2 = st.keys_secondary || {}, po = e.position || {};
    const rc = e.recursion || {}, ef = e.effect || {};
    return {
      uid: e.uid, title: String(e.name ?? ''), enabled: !!e.enabled, type: st.type || 'selective',
      keys: (st.keys || []).map(String), keys2: (k2.keys || []).map(String), logic: k2.logic || 'and_any',
      posv: po.type === 'at_depth' ? 'at_depth:' + (po.role || 'system') : po.type || 'after_character_definition',
      depth: po.depth ?? 4, order: po.order ?? 100, prob: e.probability ?? 100, content: String(e.content ?? ''),
      sticky: ef.sticky ?? null, cooldown: ef.cooldown ?? null, delay: ef.delay ?? null,
      noIn: !!rc.prevent_incoming, noOut: !!rc.prevent_outgoing,
    };
  }
  // 新版接口读出来的正则关键词是 RegExp，写回去也用 RegExp，和它自己的格式保持一致
  function asRegExp(k) {
    const m = /^\/(.+)\/([a-z]*)$/.exec(k);
    if (!m) return k;
    try {
      return new RegExp(m[1], m[2]);
    } catch (e) {
      return k; // 写错的正则原样存成文字，酒馆里也能看到
    }
  }
  function patchNew(e, p) {
    const n = { ...e };
    const st = (n.strategy = { ...e.strategy, keys_secondary: { ...(e.strategy?.keys_secondary || {}) } });
    const po = (n.position = { ...e.position });
    n.recursion = { ...e.recursion };
    n.effect = { ...e.effect };
    if ('title' in p) n.name = p.title;
    if ('enabled' in p) n.enabled = p.enabled;
    if ('content' in p) n.content = p.content;
    if ('prob' in p) n.probability = p.prob;
    if ('type' in p) st.type = p.type;
    if ('keys' in p) st.keys = p.keys.map(asRegExp);
    if ('keys2' in p) st.keys_secondary.keys = p.keys2.map(asRegExp);
    if ('logic' in p) st.keys_secondary.logic = p.logic;
    if ('posv' in p) {
      const [type, role] = p.posv.split(':');
      po.type = type;
      if (role) po.role = role;
    }
    if ('depth' in p) po.depth = p.depth;
    if ('order' in p) po.order = p.order;
    for (const k of ['sticky', 'cooldown', 'delay']) if (k in p) n.effect[k] = p[k];
    if ('noIn' in p) n.recursion.prevent_incoming = p.noIn;
    if ('noOut' in p) n.recursion.prevent_outgoing = p.noOut;
    return n;
  }
  function detailFromOld(e) {
    const m = /^at_depth_as_(\w+)$/.exec(e.position || '');
    return {
      uid: e.uid, title: String(e.comment ?? ''), enabled: !!e.enabled, type: e.type || 'selective',
      keys: (e.keys || []).map(String), keys2: (e.filters || []).map(String), logic: e.logic || 'and_any',
      posv: m ? 'at_depth:' + m[1] : e.position || 'after_character_definition',
      depth: e.depth ?? 4, order: e.order ?? 100, prob: e.probability ?? 100, content: String(e.content ?? ''),
      sticky: e.sticky ?? null, cooldown: e.cooldown ?? null, delay: e.delay ?? null,
      noIn: !!e.exclude_recursion, noOut: !!e.prevent_recursion,
    };
  }
  function patchOld(p) {
    const map = {
      title: 'comment', enabled: 'enabled', type: 'type', keys: 'keys', keys2: 'filters', logic: 'logic',
      depth: 'depth', order: 'order', prob: 'probability', content: 'content', sticky: 'sticky',
      cooldown: 'cooldown', delay: 'delay', noIn: 'exclude_recursion', noOut: 'prevent_recursion',
    };
    const o = {};
    for (const [k, v] of Object.entries(p)) if (map[k]) o[map[k]] = v;
    if ('posv' in p) {
      const [type, role] = p.posv.split(':');
      o.position = type === 'at_depth' ? 'at_depth_as_' + (role || 'system') : type;
    }
    return o;
  }
  // 关键词：按英文逗号拆开（中文逗号、换行也当分隔）；/…/ 正则里面就算有逗号也不会被拆开
  // 存进世界书的是拆好的一个个关键词，不是带逗号的一整串字
  function parseKeys(text) {
    const out = [];
    const reKey = /\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\\[\n])+\/[a-z]*(?=\s*(?:[,，\n]|$))/y;
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /[\s,，]/.test(text[i])) i++;
      if (i >= text.length) break;
      reKey.lastIndex = i;
      const m = text[i] === '/' ? reKey.exec(text) : null;
      if (m) {
        out.push(m[0]);
        i = reKey.lastIndex;
        continue;
      }
      let j = i;
      while (j < text.length && !/[,，\n]/.test(text[j])) j++;
      const t = text.slice(i, j).trim();
      if (t) out.push(t);
      i = j;
    }
    return out;
  }

  function currentCharName() {
    try {
      const ctx = (P.SillyTavern && P.SillyTavern.getContext && P.SillyTavern.getContext()) || null;
      if (ctx && ctx.characterId !== undefined && ctx.characters && ctx.characters[ctx.characterId])
        return ctx.characters[ctx.characterId].name;
      return ctx && ctx.name2 ? ctx.name2 : '';
    } catch (e) {
      return '';
    }
  }

  // ---------- 分组：有标记按标记分，没有就整本平铺 ----------
  function groupEntries(entries, mark) {
    const sorted = [...entries].sort((a, b) => a.order - b.order);
    const hasMark = !!mark && sorted.some((e) => e.title.includes(mark));
    if (!hasMark) return { flat: true, groups: [{ name: '全部条目', items: sorted }] };
    const groups = [];
    let cur = null;
    for (const e of sorted) {
      if (e.title.includes(mark)) {
        cur = { name: e.title.split(mark).join('').trim() || '（无名分类）', items: [] };
        groups.push(cur);
        continue; // 分隔条目本身不参与开关
      }
      if (!cur) {
        cur = { name: '（未分类）', items: [] };
        groups.push(cur);
      }
      cur.items.push(e);
    }
    return { flat: false, groups: groups.filter((g) => g.items.length > 0) };
  }

  // ---------- 本地存储 ----------
  function loadStore() {
    try {
      return JSON.parse(P.localStorage.getItem(STORE_KEY)) || {};
    } catch (e) {
      return {};
    }
  }
  function saveStore(store) {
    try {
      P.localStorage.setItem(STORE_KEY, JSON.stringify(store));
    } catch (e) {
      toast('error', '保存失败：' + errText(e));
    }
  }

  // ---------- 小工具：在酒馆页面上建元素 ----------
  function el(tag, props = {}, children = []) {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'style') Object.assign(node.style, v);
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node[k] = v;
    }
    for (const c of [].concat(children)) if (c != null && c !== false) node.append(c);
    return node;
  }
  function btn(text, onClick, extraStyle = {}) {
    return el('div', {
      className: 'menu_button', textContent: text, onclick: onClick,
      style: { margin: '0', padding: '6px 10px', whiteSpace: 'nowrap', ...extraStyle },
    });
  }
  function checkbox(state) {
    const box = el('input', { type: 'checkbox', style: { width: '18px', height: '18px', margin: '0', flexShrink: '0' } });
    box.checked = state === true;
    box.indeterminate = state === 'mixed';
    return box;
  }
  // 绑定用的小标签：亮着 = 已绑定
  function chip(text, active, onClick, title) {
    return el('span', {
      textContent: text, title,
      onclick: (ev) => { ev.stopPropagation(); onClick(); },
      style: {
        fontSize: '0.78em', padding: '2px 7px', borderRadius: '999px', cursor: 'pointer', whiteSpace: 'nowrap',
        border: '1px solid var(--SmartThemeBorderColor, #666)', flexShrink: '0', userSelect: 'none',
        background: active ? 'var(--SmartThemeQuoteColor, #c8885a)' : 'transparent',
        color: active ? 'var(--wbm-on-accent, #fff)' : 'inherit', opacity: active ? '1' : '0.65',
      },
    });
  }
  const sectionTitle = (text) =>
    el('div', { textContent: text, style: { fontSize: '0.8em', opacity: '0.65', padding: '10px 2px 4px', fontWeight: 'bold' } });

  // 每页顶上一行用工作台共用的样式
  const header = (box, title, back, extra) => wbHeader(box, title, back, extra);

  // ==========================================================
  //  第一页：世界书列表
  // ==========================================================
  async function mount(card) {
    card.innerHTML = '';
    const api = getApi();
    if (!api) {
      header(card, '世界书');
      card.append(el('div', { textContent: '没找到酒馆助手的世界书接口，请把酒馆助手更新到新版本再试', style: { opacity: '0.7' } }));
      return;
    }
    await showBookList(card, api, '');
  }
  // 从别的页签直接打开某一本
  async function openBook(card, name, back) {
    const api = getApi();
    if (!api) return mount(card);
    await showCategories(card, api, name, '', back);
  }

  async function showBookList(card, api, initialQuery) {
    card.innerHTML = '';
    header(card, '世界书');

    const searchInput = el('input', {
      className: 'text_pole', type: 'search', placeholder: '搜索世界书…', value: initialQuery,
      style: { width: '100%', margin: '0', boxSizing: 'border-box' },
    });
    card.append(searchInput);
    const info = el('div', { style: { fontSize: '0.85em', opacity: '0.75' } });
    card.append(info);
    const list = el('div', { style: { overflowY: 'auto', flex: '1', minHeight: '160px' } });
    card.append(list);
    card.append(
      el('div', {
        textContent: '标签亮着表示已绑定：「全局」对所有卡生效；「主」「附加」只对当前角色卡生效。点书名进入分类开关。',
        style: { fontSize: '0.78em', opacity: '0.6' },
      }),
    );

    let names = [];
    let globals = [];
    let charWb = null; // { primary, additional } 或 null（没打开角色卡）
    const charName = currentCharName();

    async function load() {
      names = (await api.names()) || [];
      globals = api.getGlobal ? [...((await api.getGlobal()) || [])] : [];
      charWb = null;
      if (api.getChar) {
        try {
          const c = await api.getChar();
          if (c) charWb = { primary: c.primary || null, additional: [...(c.additional || [])] };
        } catch (e) {
          charWb = null;
        }
      }
    }

    async function toggleGlobal(name) {
      if (!api.setGlobal) return toast('warning', '你的酒馆助手版本不支持修改全局世界书');
      const next = globals.includes(name) ? globals.filter((n) => n !== name) : [...globals, name];
      try {
        await api.setGlobal(next);
        globals = next;
        toast('success', `${next.includes(name) ? '已设为全局' : '已取消全局'}：${name}`);
      } catch (e) {
        toast('error', '修改失败：' + errText(e));
      }
      render();
    }

    async function setCharRole(name, role) {
      if (!api.setChar) return toast('warning', '你的酒馆助手版本不支持修改角色世界书');
      if (!charWb) return toast('warning', '先打开一张角色卡');
      const cw = { primary: charWb.primary, additional: [...charWb.additional] };
      if (role === 'primary') {
        cw.primary = cw.primary === name ? null : name;
        cw.additional = cw.additional.filter((n) => n !== name);
      } else {
        cw.additional = cw.additional.includes(name) ? cw.additional.filter((n) => n !== name) : [...cw.additional, name];
        if (cw.primary === name) cw.primary = null;
      }
      try {
        await api.setChar(cw);
        charWb = cw;
        const msg =
          cw.primary === name ? '已设为本卡主世界书' : cw.additional.includes(name) ? '已设为本卡附加世界书' : '已从本卡解绑';
        toast('success', `${msg}：${name}`);
      } catch (e) {
        toast('error', '修改失败：' + errText(e));
      }
      render();
    }

    function bookRow(name) {
      const isGlobal = globals.includes(name);
      const isPrimary = !!charWb && charWb.primary === name;
      const isAdd = !!charWb && charWb.additional.includes(name);
      return el(
        'div',
        {
          onclick: () => showCategories(card, api, name, searchInput.value),
          style: {
            display: 'flex', alignItems: 'center', gap: '6px', padding: '9px 2px', cursor: 'pointer',
            borderBottom: '1px solid var(--SmartThemeBorderColor, #444)',
          },
        },
        [
          el('span', {
            textContent: name,
            style: { flex: '1', minWidth: '0', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
          }),
          api.setGlobal ? chip('全局', isGlobal, () => toggleGlobal(name), '对所有角色卡生效') : null,
          charWb && api.setChar ? chip('主', isPrimary, () => setCharRole(name, 'primary'), '本卡主世界书（只能有一本）') : null,
          charWb && api.setChar ? chip('附加', isAdd, () => setCharRole(name, 'additional'), '本卡附加世界书（可以多本）') : null,
          el('span', { textContent: '›', style: { opacity: '0.5', paddingLeft: '2px' } }),
        ],
      );
    }

    function render() {
      const q = searchInput.value.trim().toLowerCase();
      const match = (n) => !q || n.toLowerCase().includes(q);
      const charBooks = charWb ? [charWb.primary, ...charWb.additional].filter((n) => n && names.includes(n)) : [];
      const globalBooks = globals.filter((n) => names.includes(n) && !charBooks.includes(n));
      const others = names
        .filter((n) => !charBooks.includes(n) && !globalBooks.includes(n))
        .sort((a, b) => a.localeCompare(b, 'zh'));

      info.textContent =
        `共 ${names.length} 本世界书 · ` +
        (charWb ? `当前角色：${charName || '（未命名）'}` : '当前没有打开角色卡，只能设置全局');

      const scroll = list.scrollTop;
      list.innerHTML = '';
      const sections = [
        ['🎴 本角色卡绑定', charBooks],
        ['🌐 全局启用', globalBooks],
        ['📚 其他世界书', others],
      ];
      let shown = 0;
      for (const [title, books] of sections) {
        const vis = books.filter(match);
        if (!vis.length) continue;
        list.append(sectionTitle(`${title}（${vis.length}）`));
        for (const n of vis) list.append(bookRow(n));
        shown += vis.length;
      }
      if (!shown) list.append(el('div', { textContent: '没有匹配的世界书', style: { opacity: '0.7', padding: '8px 2px' } }));
      list.scrollTop = scroll;
    }

    searchInput.addEventListener('input', render);
    list.append(el('div', { textContent: '读取中…', style: { opacity: '0.7' } }));
    try {
      await load();
    } catch (e) {
      list.innerHTML = '';
      list.append(el('div', { textContent: '读取失败：' + errText(e) }));
      return;
    }
    render();
  }

  // ==========================================================
  //  第二页：某本世界书的分类开关
  // ==========================================================
  async function showCategories(card, api, book, backQuery, backFn) {
    card.innerHTML = '';
    const page = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
    card.append(page);
    const store = loadStore();
    store.presets = store.presets || {};
    store.marks = store.marks || {};
    store.lastBook = book;
    saveStore(store);

    let entries = [];
    let desired = new Map();
    let grouped = { flat: true, groups: [] };
    const expanded = new Set();
    let query = '';
    const markOf = () => (book in store.marks ? store.marks[book] : DEFAULT_MARK);

    header(page, book, backFn || (() => showBookList(card, api, backQuery)));

    const markInput = el('input', {
      className: 'text_pole', value: markOf(), placeholder: '分隔标记',
      title: '标题里含有这段文字的条目会被当作分类分隔线；留空就逐条显示',
      style: { width: '84px', margin: '0', flexShrink: '0' },
    });
    markInput.addEventListener('change', () => {
      store.marks[book] = markInput.value.trim();
      saveStore(store);
      regroup();
      render();
    });
    const searchInput = el('input', {
      className: 'text_pole', placeholder: '搜索条目标题…', type: 'search',
      style: { flex: '1', margin: '0', minWidth: '0' },
    });
    searchInput.addEventListener('input', () => {
      query = searchInput.value.trim();
      render();
    });
    page.append(
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        el('span', { textContent: '分隔', style: { fontSize: '0.85em', opacity: '0.75', flexShrink: '0' } }),
        markInput,
        searchInput,
      ]),
    );

    const presetSelect = el('select', { className: 'text_pole', style: { flex: '1', margin: '0', minWidth: '0' } });
    page.append(
      el('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } }, [
        presetSelect,
        btn('存为方案', savePreset),
        btn('删除', deletePreset),
      ]),
    );

    const info = el('div', { style: { fontSize: '0.85em', opacity: '0.75' } });
    page.append(info);
    const list = el('div', { style: { overflowY: 'auto', flex: '1', minHeight: '140px' } });
    page.append(list);

    const applyBtn = btn('应用', applyChanges, { fontWeight: 'bold' });
    page.append(
      el('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, [
        btn('全开', () => setMany(visibleItems(), true)),
        btn('全关', () => setMany(visibleItems(), false)),
        btn('还原', () => { desired = new Map(entries.map((e) => [e.uid, e.enabled])); render(); }),
        applyBtn,
      ]),
    );

    async function reload(keepPending = false, skipUid = null) {
      const prev = keepPending ? pendingChanges() : new Map();
      const scroll = list.scrollTop;
      list.innerHTML = '';
      list.append(el('div', { textContent: '读取中…', style: { opacity: '0.7' } }));
      try {
        entries = await api.read(book);
      } catch (e) {
        list.innerHTML = '';
        list.append(el('div', { textContent: '读取失败：' + errText(e) }));
        return;
      }
      desired = new Map(entries.map((e) => [e.uid, e.enabled]));
      for (const [uid, v] of prev) if (uid !== skipUid && desired.has(uid)) desired.set(uid, v);
      regroup();
      refreshPresetSelect();
      render();
      if (keepPending) list.scrollTop = scroll;
    }

    function regroup() {
      grouped = groupEntries(entries, markOf());
      if (grouped.flat) expanded.add('全部条目');
    }

    const stateOf = (items) => {
      const on = items.filter((i) => desired.get(i.uid)).length;
      return on === 0 ? false : on === items.length ? true : 'mixed';
    };
    const matches = (item) => !query || item.title.includes(query);
    const visibleItems = () => grouped.groups.flatMap((g) => g.items.filter(matches));

    function setMany(items, value) {
      for (const i of items) desired.set(i.uid, value);
      render();
    }

    function pendingChanges() {
      const map = new Map();
      for (const g of grouped.groups)
        for (const i of g.items) if (desired.get(i.uid) !== i.enabled) map.set(i.uid, desired.get(i.uid));
      return map;
    }

    function render() {
      const scroll = list.scrollTop;
      list.innerHTML = '';
      const total = grouped.groups.reduce((n, g) => n + g.items.length, 0);
      info.textContent = grouped.flat
        ? `没找到分隔标记，逐条显示，共 ${total} 条。`
        : `共 ${grouped.groups.length} 个分类、${total} 条。点 ▸ 展开单条；勾选后点「应用」才生效。`;

      for (const g of grouped.groups) {
        const items = g.items.filter(matches);
        if (query && !items.length) continue;
        const open = expanded.has(g.name) || !!query;

        if (!grouped.flat) {
          const on = g.items.filter((i) => desired.get(i.uid)).length;
          const box = checkbox(stateOf(items));
          box.addEventListener('change', () => setMany(items, box.checked));
          const toggleOpen = () => {
            if (expanded.has(g.name)) expanded.delete(g.name);
            else expanded.add(g.name);
            render();
          };
          list.append(
            el('div', {
              style: {
                display: 'flex', alignItems: 'center', gap: '8px', padding: '9px 2px',
                borderBottom: '1px solid var(--SmartThemeBorderColor, #444)',
              },
            }, [
              el('span', {
                textContent: open ? '▾' : '▸', onclick: toggleOpen,
                style: { width: '18px', textAlign: 'center', cursor: 'pointer', flexShrink: '0', opacity: '0.8' },
              }),
              box,
              el('span', { textContent: g.name, onclick: toggleOpen, style: { flex: '1', cursor: 'pointer' } }),
              el('span', { textContent: `已开 ${on}/${g.items.length}`, style: { fontSize: '0.85em', opacity: '0.7' } }),
            ]),
          );
        }

        if (!open) continue;
        for (const i of items) {
          const box = checkbox(desired.get(i.uid));
          box.addEventListener('change', () => { desired.set(i.uid, box.checked); render(); });
          const changed = desired.get(i.uid) !== i.enabled;
          list.append(
            el('label', {
              style: {
                display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.92em',
                padding: '6px 2px 6px ' + (grouped.flat ? '2px' : '28px'),
                borderBottom: '1px dashed var(--SmartThemeBorderColor, #444)',
              },
            }, [
              box,
              el('span', { textContent: i.title || `（无标题 #${i.uid}）`, style: { flex: '1' } }),
              i.constant ? el('span', { textContent: '常驻', style: { fontSize: '0.8em', opacity: '0.7' } }) : null,
              changed
                ? el('span', { textContent: '•', title: '有未应用的改动', style: { color: 'var(--SmartThemeQuoteColor, orange)' } })
                : null,
              el('span', {
                textContent: '详', title: '查看和修改这条条目',
                onclick: (ev) => { ev.preventDefault(); ev.stopPropagation(); openDetail(i.uid); },
                style: {
                  fontSize: '0.8em', padding: '2px 8px', borderRadius: '6px', flexShrink: '0', cursor: 'pointer',
                  border: '1px solid var(--SmartThemeBorderColor, #666)', opacity: '0.85',
                },
              }),
            ]),
          );
        }
      }
      if (!list.childElementCount)
        list.append(el('div', { textContent: query ? '没有匹配的条目' : '这本世界书里没有条目', style: { opacity: '0.7' } }));

      const n = pendingChanges().size;
      applyBtn.textContent = n ? `应用（${n}）` : '应用';
      list.scrollTop = scroll;
    }

    async function applyChanges() {
      const map = pendingChanges();
      if (!map.size) return toast('info', '没有改动');
      try {
        await api.setEnabled(book, map);
        toast('success', `已更新 ${map.size} 条条目`);
        await reload();
      } catch (e) {
        console.error(e);
        toast('error', '更新失败：' + errText(e));
      }
    }

    // 方案：按条目标题记录开关状态
    function refreshPresetSelect() {
      presetSelect.innerHTML = '';
      presetSelect.append(el('option', { value: '', textContent: '— 选择一个方案 —' }));
      for (const name of Object.keys(store.presets[book] || {}))
        presetSelect.append(el('option', { value: name, textContent: name }));
    }
    presetSelect.addEventListener('change', () => {
      const preset = (store.presets[book] || {})[presetSelect.value];
      if (!preset) return;
      for (const g of grouped.groups) for (const i of g.items) if (i.title in preset) desired.set(i.uid, !!preset[i.title]);
      render();
      toast('info', `已载入方案「${presetSelect.value}」，点「应用」生效`);
    });

    function savePreset() {
      const name = (P.prompt('给这个方案起个名字：', '') || '').trim();
      if (!name) return;
      const snapshot = {};
      for (const g of grouped.groups) for (const i of g.items) snapshot[i.title] = !!desired.get(i.uid);
      store.presets[book] = store.presets[book] || {};
      store.presets[book][name] = snapshot;
      saveStore(store);
      refreshPresetSelect();
      presetSelect.value = name;
      toast('success', `方案「${name}」已保存`);
    }

    function deletePreset() {
      const name = presetSelect.value;
      if (!name) return toast('warning', '先在下拉框里选一个方案');
      if (!P.confirm(`删除方案「${name}」？`)) return;
      delete store.presets[book][name];
      saveStore(store);
      refreshPresetSelect();
      toast('success', '已删除');
    }

    // 第三页：条目详情（盖在分类页上面，返回时分类页的展开、滚动位置和没应用的勾选都还在）
    async function openDetail(uid) {
      page.style.display = 'none';
      const dpage = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px', flex: '1', minHeight: '0' } });
      card.append(dpage);
      const back = async (saved, enabledSaved) => {
        dpage.remove();
        page.style.display = 'flex';
        if (saved) await reload(true, enabledSaved ? uid : null);
      };
      await showDetail(dpage, api, book, uid, back);
    }

    await reload();
  }

  // ==========================================================
  //  第三页：条目详情，可以直接修改并保存
  // ==========================================================
  const POS_OPTIONS = [
    ['before_character_definition', '角色定义之前'],
    ['after_character_definition', '角色定义之后'],
    ['before_example_messages', '示例消息之前'],
    ['after_example_messages', '示例消息之后'],
    ['before_author_note', '作者注释之前'],
    ['after_author_note', '作者注释之后'],
    ['at_depth:system', '@D ⚙ 系统'],
    ['at_depth:user', '@D 👤 用户'],
    ['at_depth:assistant', '@D 🤖 AI'],
  ];
  const TYPE_OPTIONS = [['constant', '🔵 常驻'], ['selective', '🟢 关键词'], ['vectorized', '🔗 向量']];
  const LOGIC_OPTIONS = [['and_any', '与任意'], ['and_all', '与所有'], ['not_any', '非任何'], ['not_all', '非所有']];

  function selectBox(options, value) {
    const s = el('select', { className: 'text_pole', style: { margin: '0', width: '100%', minWidth: '0' } });
    const opts = options.some(([v]) => v === value) ? options : [...options, [value, value]]; // 认不出的值原样保留
    for (const [v, t] of opts) s.append(el('option', { value: v, textContent: t }));
    s.value = value;
    return s;
  }
  function field(label, control, hint) {
    return el('label', { style: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: '0' } }, [
      el('span', { textContent: label, style: { fontSize: '0.82em', opacity: '0.75' } }),
      control,
      hint ? el('span', { textContent: hint, style: { fontSize: '0.75em', opacity: '0.55' } }) : null,
    ]);
  }
  const row = (cols, children) =>
    el('div', { style: { display: 'grid', gridTemplateColumns: cols, gap: '8px', alignItems: 'end' } }, children);
  const textInput = (value, extra = {}) =>
    el('input', {
      className: 'text_pole', value, ...extra,
      style: { margin: '0', width: '100%', boxSizing: 'border-box', minWidth: '0' },
    });
  const numInput = (value, placeholder = '') => textInput(value, { type: 'text', inputMode: 'numeric', placeholder });
  function textArea(value, rows) {
    const t = el('textarea', {
      className: 'text_pole', rows,
      style: { margin: '0', width: '100%', boxSizing: 'border-box', resize: 'vertical', lineHeight: '1.5', fontFamily: 'inherit' },
    });
    t.value = value;
    return t;
  }
  function tick(label, checked) {
    const box = checkbox(checked);
    const node = el('label', { style: { display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', fontSize: '0.9em' } }, [
      box,
      el('span', { textContent: label }),
    ]);
    return { box, node };
  }

  async function showDetail(dpage, api, book, uid, back) {
    let dirtyCount = 0;
    header(dpage, '条目详情', () => {
      if (dirtyCount && !P.confirm('有修改还没保存，直接返回吗？')) return;
      back(false);
    });
    const form = el('div', {
      style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '10px', padding: '2px' },
    });
    dpage.append(form);
    const saveBtn = btn('保存', save, { fontWeight: 'bold' });
    dpage.append(
      el('div', { style: { display: 'flex', gap: '6px', justifyContent: 'flex-end' } }, [btn('还原', () => fill()), saveBtn]),
    );

    form.append(el('div', { textContent: '读取中…', style: { opacity: '0.7' } }));
    let d;
    try {
      d = await api.detail(book, uid);
    } catch (e) {
      form.innerHTML = '';
      form.append(el('div', { textContent: '读取失败：' + errText(e) }));
      return;
    }
    if (!d) {
      form.innerHTML = '';
      form.append(el('div', { textContent: '找不到这条条目，可能已经被删掉了' }));
      return;
    }

    // 表单里的显示格式：数字变成文字，没设置是空字符串，关键词一行一个
    const orig = {
      title: d.title, enabled: d.enabled, type: d.type, keys: d.keys.join(', '), keys2: d.keys2.join(', '),
      logic: d.logic, posv: d.posv, depth: String(d.depth), order: String(d.order), prob: String(d.prob),
      sticky: d.sticky == null ? '' : String(d.sticky), cooldown: d.cooldown == null ? '' : String(d.cooldown),
      delay: d.delay == null ? '' : String(d.delay), noIn: d.noIn, noOut: d.noOut, content: d.content,
    };
    let c = {}; // 各个输入框

    const current = () => ({
      title: c.title.value, enabled: c.enabled.box.checked, type: c.type.value, keys: c.keys.value,
      keys2: c.keys2.value, logic: c.logic.value, posv: c.posv.value, depth: c.depth.value.trim(),
      order: c.order.value.trim(), prob: c.prob.value.trim(), sticky: c.sticky.value.trim(),
      cooldown: c.cooldown.value.trim(), delay: c.delay.value.trim(), noIn: c.noIn.box.checked,
      noOut: c.noOut.box.checked, content: c.content.value,
    });
    const changedKeys = () => {
      const cur = current();
      return Object.keys(orig).filter((k) => cur[k] !== orig[k]);
    };
    function refresh() {
      dirtyCount = changedKeys().length;
      saveBtn.textContent = dirtyCount ? `保存（${dirtyCount}）` : '保存';
      const atDepth = c.posv.value.startsWith('at_depth');
      c.depth.disabled = !atDepth;
      c.depth.style.opacity = atDepth ? '1' : '0.45';
      c.count.textContent = `${c.content.value.length} 字`;
    }

    function fill() {
      form.innerHTML = '';
      c = {
        title: textInput(orig.title),
        enabled: tick('启用', orig.enabled),
        type: selectBox(TYPE_OPTIONS, orig.type),
        keys: textArea(orig.keys, 3),
        keys2: textArea(orig.keys2, 1),
        logic: selectBox(LOGIC_OPTIONS, orig.logic),
        posv: selectBox(POS_OPTIONS, orig.posv),
        depth: numInput(orig.depth),
        order: numInput(orig.order),
        prob: numInput(orig.prob),
        sticky: numInput(orig.sticky, '不设'),
        cooldown: numInput(orig.cooldown, '不设'),
        delay: numInput(orig.delay, '不设'),
        noIn: tick('不可被递归激活', orig.noIn),
        noOut: tick('防止进一步递归', orig.noOut),
        content: textArea(orig.content, 10),
        count: el('span', { style: { fontSize: '0.75em', opacity: '0.55', alignSelf: 'flex-end' } }),
      };
      form.append(
        field('标题', c.title),
        row('auto 1fr', [c.enabled.node, field('触发方式', c.type)]),
        field('主要关键词', c.keys, '用英文逗号隔开；不小心打成中文逗号也能认出来'),
        row('1fr 96px', [field('次要关键词', c.keys2), field('逻辑', c.logic)]),
        row('1fr 64px', [field('插入位置', c.posv), field('深度', c.depth)]),
        row('1fr 1fr', [field('顺序', c.order), field('触发概率 %', c.prob)]),
        row('1fr 1fr 1fr', [field('粘性', c.sticky), field('冷却', c.cooldown), field('延迟', c.delay)]),
        el('div', { style: { display: 'flex', gap: '14px', flexWrap: 'wrap' } }, [c.noIn.node, c.noOut.node]),
        field('内容', c.content),
        c.count,
      );
      refresh();
    }
    form.addEventListener('input', refresh);
    form.addEventListener('change', refresh);

    async function save() {
      const keys = changedKeys();
      if (!keys.length) return toast('info', '没有改动');
      const cur = current();
      const patch = {};
      for (const k of keys) {
        const v = cur[k];
        if (k === 'keys' || k === 'keys2') patch[k] = parseKeys(v);
        else if (['depth', 'order', 'prob'].includes(k)) {
          if (!/^-?\d+$/.test(v)) return toast('warning', '深度、顺序、触发概率要填整数');
          patch[k] = Number(v);
        } else if (['sticky', 'cooldown', 'delay'].includes(k)) {
          if (v && !/^\d+$/.test(v)) return toast('warning', '粘性、冷却、延迟要填整数，或者留空');
          patch[k] = v ? Number(v) : null;
        } else patch[k] = v;
      }
      try {
        await api.saveDetail(book, uid, patch);
        toast('success', `已保存 ${keys.length} 处修改`);
      } catch (e) {
        console.error(e);
        return toast('error', '保存失败：' + errText(e));
      }
      back(true, 'enabled' in patch);
    }

    fill();
  }

  return { mount, openBook, api: getApi };
});

// ==========================================================
//  「当前」：这个聊天正在用什么
// ==========================================================
async function activeBooks() {
  const out = new Map();
  const add = (name, role) => {
    if (!name) return;
    if (!out.has(name)) out.set(name, []);
    if (!out.get(name).includes(role)) out.get(name).push(role);
  };
  const api = Books.api?.();
  const c = ctx();
  if (api?.getChar && Cards.currentCardAvatar?.()) {
    try {
      const w = await api.getChar();
      add(w?.primary, '本卡主');
      for (const n of w?.additional || []) add(n, '本卡附加');
    } catch (e) { /* 读不到就不列 */ }
  }
  try {
    const pAv = await Personas.currentAvatar?.();
    add(c.powerUserSettings?.persona_descriptions?.[pAv]?.lorebook, '人设');
  } catch (e) { /* 同上 */ }
  add(c.chatMetadata?.world_info, '聊天');
  if (api?.getGlobal) {
    try {
      for (const n of (await api.getGlobal()) || []) add(n, '全局');
    } catch (e) { /* 同上 */ }
  }
  return [...out].map(([name, roles]) => ({ name, roles }));
}

function boxRow({ face, title, sub, go, onClick, right }) {
  return el('div', { className: 'xfw-boxrow', onclick: onClick }, [
    face || null,
    el('div', { style: { flex: '1', minWidth: '0' } }, [
      el('div', { textContent: title, style: { fontWeight: 'bold', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }),
      sub ? el('div', { textContent: sub, style: { fontSize: '0.8em', opacity: '0.6', marginTop: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }) : null,
    ]),
    right || null,
    go ? el('span', { className: 'xfw-go', textContent: go }) : null,
  ]);
}
const block = (label, children, extra) =>
  el('div', { className: 'xfw-block' }, [
    el('div', { style: { display: 'flex', alignItems: 'baseline', gap: '8px' } }, [
      el('span', { className: 'xfw-label', textContent: label, style: { flex: '1' } }),
      extra || null,
    ]),
    ...children,
  ]);
const linkText = (text, onClick) =>
  el('span', {
    textContent: text, onclick: (ev) => { ev.stopPropagation(); onClick(); },
    style: { fontSize: '0.8em', color: 'var(--SmartThemeQuoteColor, #d6282f)', cursor: 'pointer', whiteSpace: 'nowrap' },
  });

async function showNow(pane) {
  pane.innerHTML = '';
  wbHeader(pane, '工作台');
  const box = el('div', { style: { overflowY: 'auto', flex: '1', minHeight: '0', display: 'flex', flexDirection: 'column', gap: '18px', padding: '4px 0 8px' } });
  pane.append(box);
  const back = () => showTab('now');
  const c = ctx();

  // 正在聊的卡
  const cards = Cards.cardList?.() || [];
  const curAv = Cards.currentCardAvatar?.();
  const cur = cards.find((x) => x.avatar === curAv);
  box.append(block('正在聊', [
    c.groupId
      ? muted('现在是群聊', { padding: '4px 2px' })
      : cur
        ? boxRow({
          face: img(Cards.thumbUrl('avatar', cur.avatar), '48px'),
          title: cur.name,
          sub: `${cur.fav ? '⭐ 在追 · ' : ''}上次聊天：${Cards.ago(cur.last)}`,
          go: '档案 ›',
          onClick: () => jumpCard(cur.avatar, back),
        })
        : muted('还没打开角色卡，下面「最近聊过」点「打开」就能开始', { padding: '4px 2px' }),
  ]));

  // 正在用的人设
  let pAv = null;
  try {
    pAv = await Personas.currentAvatar?.();
  } catch (e) { /* 读不到就当没有 */ }
  const p = (Personas.personaList?.() || []).find((x) => x.avatar === pAv);
  const lockAv = Personas.lockedAvatar?.();
  const mine = cur ? (Cards.personasOfCard?.(cur.avatar) || []).length : 0;
  box.append(block('正在用的人设', [
    p
      ? boxRow({
        face: img(Personas.thumbUrl('persona', p.avatar), '48px'),
        title: p.title ? `${p.name} · ${p.title}` : p.name,
        sub: lockAv === p.avatar ? '🔒 已锁定在这个聊天' : Personas.chatOpen?.() ? '没有锁定在这个聊天' : '当前没有打开聊天',
        go: '详情 ›',
        onClick: () => jumpPersona(p.avatar, back),
      })
      : muted('还没有选择人设', { padding: '4px 2px' }),
  ], linkText(cur && mine ? `本卡可用 ${mine} 个 · 换一个 ›` : '换一个 ›', () => showTab('personas', { fresh: true }))));

  // 生效中的世界书
  const wbBox = el('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, [muted('读取中…', { padding: '4px 2px' })]);
  box.append(block('生效中的世界书', [wbBox], linkText('全部世界书 ›', () => showTab('books', { fresh: true }))));

  // 最近聊过
  const recent = cards.filter((x) => x.avatar !== curAv && x.last).sort((a, b) => b.last - a.last).slice(0, 4);
  if (recent.length) {
    box.append(block('最近聊过', recent.map((r) =>
      boxRow({
        face: img(Cards.thumbUrl('avatar', r.avatar), '38px'),
        title: r.name,
        sub: Cards.ago(r.last),
        onClick: () => jumpCard(r.avatar, back),
        right: chip('打开', false, () => Cards.openCard(r.avatar).catch((e) => toast('error', '打开失败：' + errText(e)))),
      })), linkText('全部角色卡 ›', () => showTab('cards', { fresh: true }))));
  }

  const books = await activeBooks();
  if (!pane.isConnected) return;
  wbBox.innerHTML = '';
  if (!books.length) wbBox.append(muted('现在没有生效的世界书', { padding: '4px 2px' }));
  for (const b of books) {
    wbBox.append(boxRow({
      face: el('div', {
        style: { width: '34px', height: '34px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: '0',
          borderRadius: '10px', fontSize: '1.05em', color: 'var(--SmartThemeQuoteColor, #d6282f)', border: '1px solid var(--SmartThemeBorderColor, #555)' },
      }, [el('i', { className: 'fa-solid fa-book' })]),
      title: b.name,
      right: el('div', { style: { display: 'flex', gap: '4px', flexShrink: '0' } }, b.roles.map((r) => el('span', { className: 'xfw-role', textContent: r }))),
      go: '›',
      onClick: () => jumpBook(b.name, back),
    }));
  }
}
MODS.now = showNow;
MODS.cards = (pane) => Cards.mount(pane);
MODS.personas = (pane) => Personas.mount(pane);
MODS.books = (pane) => Books.mount(pane);

// ==========================================================
//  入口：☰ 菜单（放在「管理聊天文件」下面）+ 扩展设置里的一块
// ==========================================================
function hideOptionsMenu() {
  const o = doc.getElementById('options');
  if (!o) return;
  const $ = P.jQuery || P.$;
  if ($) $(o).hide();
  else o.style.display = 'none';
}
function injectMenu() {
  const content = doc.querySelector('#options .options-content');
  if (!content) return false;
  content.querySelectorAll('.xfw-menu-ext').forEach((n) => n.remove());
  const item = el('a', {
    className: 'xfw-menu-ext',
    onclick: (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      hideOptionsMenu();
      openPanel();
    },
  }, [el('i', { className: 'fa-lg fa-solid fa-toolbox' }), el('span', { textContent: MENU_LABEL })]);
  const anchor = doc.getElementById('option_select_chat');
  if (anchor && anchor.parentElement === content) anchor.after(item);
  else content.append(item);
  return true;
}

async function readManifest() {
  try {
    const res = await P.fetch(new URL('manifest.json', EXT_URL), { cache: 'no-cache' });
    return res.ok ? await res.json() : {};
  } catch (e) {
    return {};
  }
}

// 扩展设置（三个方块 → 右栏）里的一块：版本号、打开按钮、酒馆助手在不在
function buildSettings(version) {
  const host = doc.getElementById('extensions_settings2') || doc.getElementById('extensions_settings');
  if (!host) return;
  host.querySelectorAll('.xfw-ext-settings').forEach((n) => n.remove());
  const status = el('div', { className: 'xfw-ext-status' });
  const paintStatus = () => {
    const ok = !!P.TavernHelper;
    status.textContent = ok ? '✓ 酒馆助手已连接，世界书页可以用' : '✕ 没找到酒馆助手：世界书页和换头像会用不了，其他页签照常';
    status.classList.toggle('xfw-bad', !ok);
  };
  paintStatus();
  const wrap = el('div', { className: 'xfw-ext-settings' }, [
    el('div', { className: 'inline-drawer' }, [
      el('div', { className: 'inline-drawer-toggle inline-drawer-header' }, [
        el('b', { textContent: `工作台 v${version || '?'}` }),
        el('div', { className: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' }),
      ]),
      el('div', { className: 'inline-drawer-content' }, [
        el('div', { className: 'xfw-ext-row' }, [
          el('div', {
            className: 'menu_button menu_button_icon',
            onclick: () => {
              paintStatus();
              openPanel();
            },
          }, [el('i', { className: 'fa-solid fa-toolbox' }), el('span', { textContent: '打开工作台' })]),
        ]),
        status,
        el('div', {
          className: 'xfw-ext-hint',
          textContent: '平时从聊天框左边的 ☰ 菜单进；有更新时：管理扩展 → 工作台旁边的更新按钮，点完刷新一下酒馆。',
        }),
      ]),
    ]),
  ]);
  host.append(wrap);
}

// 脚本版还开着的话，☰ 菜单里会有两个「工作台」：提醒一次去关掉
function warnOldScript() {
  let warned = false;
  const check = () => {
    if (warned || !doc.querySelector('#options .xfw-menu')) return;
    warned = true;
    const t = P.toastr;
    const msg = '酒馆助手里的旧版「工作台」脚本还开着，☰ 菜单里会出现两个。去 酒馆助手 → 脚本库 把它关掉就好（数据是同一份，关掉不会丢）。';
    if (t) t.warning(msg, '工作台', { timeOut: 15000, extendedTimeOut: 5000 });
    else console.warn('[工作台]', msg);
  };
  setTimeout(check, 4000);
  setTimeout(check, 15000);
}

async function init() {
  let tries = 0;
  const attempt = () => {
    if (injectMenu()) return;
    if (++tries < 10) setTimeout(attempt, 1000);
    else toast('warning', '☰ 菜单里没找到位置，可以在 扩展 → 工作台 里点「打开工作台」');
  };
  attempt();
  try {
    Cards.init?.();
  } catch (e) { /* 只影响版本夹跟着改名 */ }
  const manifest = await readManifest();
  buildSettings(manifest.version);
  warnOldScript();
  console.log(`[工作台] v${manifest.version || '?'} 已加载`);
}

const $ready = P.jQuery || P.$;
if ($ready) $ready(() => init());
else if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => init());
else init();
