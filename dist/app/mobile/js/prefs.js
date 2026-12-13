// The Mobile module's preferences.
//
// The phone has its own composition and its own choices: how dense the lists
// are, and which destinations the bottom bar carries. They are the phone's
// business, so they live here and not in the desktop module's preferences -
// the two modules never share a store, and a reader who uses both gets an
// arrangement for each.
//
// The key is the phone's own, scoped by the account, so signing in as somebody
// else brings their phone arrangement with them.

import { State } from '../../packages/store.js';

const KEY_PREFIX = 'trycord.mobile';

export const SURFACE_PRESETS = ['solid', 'frosted', 'custom'];
export const DEFAULT_GLASS_TRANSPARENCY = 14;
export const MAX_GLASS_TRANSPARENCY = 25;

export const DENSITIES = ['compact', 'cozy', 'comfortable'];

// The destinations the bottom bar may carry. The list is the registry's; this
// is the order they are shown in and which of them the reader keeps.
// The bar carries three places: the conversations, the communities, and the
// reader. Alerts live in the app bar's bell, and the finder is one tap away
// on the communities screen.
export const TABS = ['dms', 'communities', 'you'];

const DEFAULTS = {
  density: 'cozy',
  surface: 'frosted',
  glassTransparency: DEFAULT_GLASS_TRANSPARENCY,
  tabs: TABS.slice(),
};

let cache = null;
let cacheScope = null;
const listeners = new Set();

function scopeId() {
  const user = State.user;
  return user && user.id ? String(user.id) : 'guest';
}

function storageKey() {
  return KEY_PREFIX + '.' + scopeId();
}

function readStorage() {
  try {
    const raw = localStorage.getItem(storageKey());
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function normalise(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const wanted = Array.isArray(source.tabs) ? source.tabs : DEFAULTS.tabs;
  const tabs = TABS.filter((id) => wanted.indexOf(id) !== -1);
  // A stored legacy false is an explicit Solid choice; absent surface data
  // is the only case where a fresh install takes the Frosted default.
  const surface = SURFACE_PRESETS.includes(source.surface) ? source.surface
    : source.glass === false ? 'solid' : DEFAULTS.surface;
  const amount = source.glassTransparency;
  const glassTransparency = typeof amount === 'number' && Number.isFinite(amount)
    ? Math.max(0, Math.min(MAX_GLASS_TRANSPARENCY, Math.round(amount)))
    : DEFAULTS.glassTransparency;
  return {
    density: DENSITIES.indexOf(source.density) !== -1 ? source.density : DEFAULTS.density,
    surface, glassTransparency,
    glass: surface !== 'solid',
    // A bar with no destination on it is not a bar; the first one is always
    // there.
    tabs: tabs.length ? tabs : DEFAULTS.tabs.slice(),
  };
}

export function readPrefs() {
  const scope = scopeId();
  if (!cache || cacheScope !== scope) {
    cache = normalise(readStorage());
    cacheScope = scope;
  }
  return cache;
}

export function patchPrefs(patch) {
  const next = normalise(Object.assign({}, readPrefs(), patch));
  cache = next;
  cacheScope = scopeId();
  try { localStorage.setItem(storageKey(), JSON.stringify(next)); } catch { /* session-only */ }
  for (const handler of Array.from(listeners)) {
    try { handler(next); } catch { /* a listener must not break the writer */ }
  }
  return next;
}

// Put this account's phone back the way a new device would see it. The
// settings screen offers this as a real action, so the write has to be real.
export function resetPrefs() {
  return patchPrefs({ density: DEFAULTS.density, tabs: DEFAULTS.tabs.slice() });
}

export function onPrefsChange(handler) {
  listeners.add(handler);
  return () => listeners.delete(handler);
}

export function rememberDensity(density) {
  return patchPrefs({ density });
}

// Which destinations the bottom bar carries, and in what order.
export function rememberTabs(tabs) {
  return patchPrefs({ tabs });
}

export function rememberGlass(on) {
  return rememberSurface(on ? 'frosted' : 'solid');
}

export function rememberSurface(surface) {
  return SURFACE_PRESETS.includes(surface) ? patchPrefs({ surface }) : readPrefs();
}

export function rememberGlassTransparency(glassTransparency) {
  return patchPrefs({ glassTransparency });
}

// The document carries the choice so the stylesheet can answer with one
// attribute; every surface changes without a repaint of the screen.
export function applyGlass() {
  try {
    const root = document.documentElement;
    const { surface, glassTransparency } = readPrefs();
    root.dataset.mobileSurface = surface;
    if (globalThis.navigator?.connection?.saveData) root.dataset.mobileGlassQuality = 'low';
    else delete root.dataset.mobileGlassQuality;
    root.style.setProperty('--m-custom-glass-coverage', (100 - glassTransparency) + '%');
  } catch { /* no document */ }
}

export function applyDensity() {
  const { density } = readPrefs();
  try {
    if (density === DEFAULTS.density) delete document.documentElement.dataset.density;
    else document.documentElement.dataset.density = density;
  } catch { /* no document */ }
  return density;
}

export default {
  readPrefs, patchPrefs, onPrefsChange, rememberDensity, rememberTabs, rememberGlass,
  rememberSurface, rememberGlassTransparency,
  applyDensity, applyGlass,
  DENSITIES, TABS,
};
