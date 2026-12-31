// Floating system announcements shared by the homepage and all app shells.
// The API is still the source of truth; display state is local and never
// modifies an announcement or persists its private text.
export const ANNOUNCEMENT_CHANGED = 'trycord:announcements-changed';
export const ANNOUNCEMENT_DELAY_MS = 4000;
export const ANNOUNCEMENT_VISIBLE_MS = 5000;
export const ANNOUNCEMENT_FADE_MS = 200;
export function safeAnnouncementPath(value) {
  if (typeof value !== 'string' || value.length > 512 || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(value)) return null;
  try { return new URL(value, 'https://trycord.invalid').origin === 'https://trycord.invalid' ? value : null; }
  catch { return null; }
}
const LABELS = { info: 'Information', warning: 'Warning', critical: 'Critical' };
const valid = row => row && typeof row.id === 'string' && typeof row.body === 'string' &&
  (row.active === undefined || row.active === true) && (!row.expiresAt || Date.parse(row.expiresAt) > Date.now());
const keyOf = row => JSON.stringify([row.id,row.body,row.level,row.linkHref,row.linkLabel,row.expiresAt,row.updatedAt]);
const MAX_VISIBLE = 3;

export function startAnnouncementBanner(node, { load, identity, resolveLink = value => value, onLink, interval = 60000 }) {
  const entries = new Map(), seen = new Set();
  let last = '', inFlight = false, disposed = false, needsRefresh = true, controller = null;
  node.hidden = true;
  function remember(key) { seen.add(key); if (seen.size > 256) seen.delete(seen.values().next().value); }
  function updateVisibility() { node.hidden = !node.childElementCount; }
  function remove(key) {
    const entry = entries.get(key); if (!entry) return;
    clearTimeout(entry.timer); entry.element?.remove(); entries.delete(key); updateVisibility();
  }
  function clear() { for (const key of entries.keys()) remove(key); }
  function dismiss(key, animate = true) {
    const entry = entries.get(key); if (!entry || entry.exiting) return;
    remember(key); clearTimeout(entry.timer);
    if (!animate || !entry.element) { remove(key); return; }
    entry.exiting = true; entry.element.dataset.phase = 'exit';
    entry.timer = setTimeout(() => remove(key), ANNOUNCEMENT_FADE_MS);
  }
  function autoDismiss(key) {
    const entry = entries.get(key); if (!entry?.element || entry.exiting) return;
    // Do not remove a keyboard-focused control or link while it is being used.
    if (entry.element.contains(document.activeElement)) {
      entry.timer = setTimeout(() => autoDismiss(key), 500); return;
    }
    dismiss(key);
  }
  function show(key) {
    const entry = entries.get(key);
    if (!entry || disposed || !valid(entry.row) || !last || identity() !== last) { remove(key); return; }
    if (document.visibilityState === 'hidden' || [...entries.values()].filter(e=>e.element).length >= MAX_VISIBLE) {
      entry.timer = setTimeout(() => show(key), 500); return;
    }
    const row = entry.row;
    const item = document.createElement('div'); item.className = 'tc-system-banner'; item.dataset.level = Object.hasOwn(LABELS,row.level) ? row.level : 'info';
    item.dataset.phase = 'enter'; item.setAttribute('role','status');
    const copy = document.createElement('div'); copy.className = 'tc-announcement-copy';
    const title = document.createElement('strong'); title.textContent = LABELS[item.dataset.level];
    const message = document.createElement('span'); message.className = 'tc-announcement-message'; message.textContent = row.body;
    copy.append(title,message);
    const href = safeAnnouncementPath(row.linkHref), resolved = href && safeAnnouncementPath(resolveLink(href));
    if (resolved) {
      const link = document.createElement('a'); link.href = resolved; link.textContent = row.linkLabel || 'Open';
      if (onLink) link.addEventListener('click', event => onLink(event, href));
      copy.append(link);
    }
    const close = document.createElement('button'); close.type = 'button'; close.className = 'tc-announcement-close';
    close.setAttribute('aria-label','Dismiss announcement'); close.textContent = '×';
    close.addEventListener('click', () => dismiss(key,false));
    item.append(copy,close); node.append(item); entry.element = item; remember(key); updateVisibility();
    entry.timer = setTimeout(() => autoDismiss(key), ANNOUNCEMENT_VISIBLE_MS);
  }
  function reconcile(values) {
    const rows = Array.isArray(values) ? values.filter(valid).slice(0,20) : [];
    const incoming = new Set(rows.map(keyOf));
    for (const key of entries.keys()) if (!incoming.has(key)) remove(key);
    for (const row of rows) {
      const key = keyOf(row);
      if (seen.has(key) || entries.has(key)) continue;
      const entry = { row, element:null, timer:null, exiting:false };
      entries.set(key,entry); entry.timer = setTimeout(() => show(key), ANNOUNCEMENT_DELAY_MS);
    }
  }
  function syncIdentity() {
    const current = identity() || '';
    if (current !== last) {
      last = current; controller?.abort(); clear(); seen.clear(); needsRefresh = true;
    }
    return current;
  }
  async function refresh() {
    if (disposed) return;
    const current = syncIdentity();
    if (!current || document.visibilityState === 'hidden' || inFlight) return;
    inFlight = true; needsRefresh = false;
    const request = new AbortController(); controller = request;
    try {
      const answer = await load(request.signal);
      if (!disposed && !request.signal.aborted && current === identity() && current === last) reconcile(answer);
    } catch { if (!disposed && !request.signal.aborted && current === last) clear(); }
    finally { inFlight = false; if (controller === request) controller = null; if (current !== last) needsRefresh = true; }
  }
  refresh();
  const refreshTimer = setInterval(refresh, interval);
  const localTimer = setInterval(() => {
    if (disposed) return;
    const current = syncIdentity();
    if (current && needsRefresh) { void refresh(); return; }
    for (const [key,entry] of entries) if (!valid(entry.row)) remove(key);
  }, 1000);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener(ANNOUNCEMENT_CHANGED, refresh);
  return () => {
    disposed = true; controller?.abort(); clearInterval(refreshTimer); clearInterval(localTimer);
    document.removeEventListener('visibilitychange', refresh); window.removeEventListener(ANNOUNCEMENT_CHANGED, refresh);
    clear(); node.hidden = true;
  };
}
