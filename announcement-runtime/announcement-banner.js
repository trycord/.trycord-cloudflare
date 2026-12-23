// DOM-only renderer shared by the public homepage, native phone and hosted
// runtime. Never interpolates operator text or links into HTML.
export const ANNOUNCEMENT_CHANGED = 'trycord:announcements-changed';
export function safeAnnouncementPath(value) {
  if (typeof value !== 'string' || value.length > 512 || !value.startsWith('/') || value.startsWith('//') || /[\\\u0000-\u0020\u007f]/.test(value)) return null;
  try { return new URL(value, 'https://trycord.invalid').origin === 'https://trycord.invalid' ? value : null; }
  catch { return null; }
}
const LABELS = { info: 'Information', warning: 'Warning', critical: 'Critical' };
export function paintAnnouncements(node, values, resolveLink = value => value) {
  const rows = Array.isArray(values) ? values.filter(row => row && (row.active === undefined || row.active === true) &&
    typeof row.body === 'string' && (!row.expiresAt || Date.parse(row.expiresAt) > Date.now())).slice(0,20) : [];
  const children = rows.map(row => {
    const item = document.createElement('div'); item.className = 'tc-system-banner'; item.dataset.level = Object.hasOwn(LABELS,row.level) ? row.level : 'info';
    const title = document.createElement('strong'); title.textContent = LABELS[item.dataset.level];
    const text = document.createElement('span'); text.textContent = row.body;
    item.append(title,text);
    const href = safeAnnouncementPath(row.linkHref);
    const resolved = href && safeAnnouncementPath(resolveLink(href));
    if (resolved) {
      const link = document.createElement('a'); link.href = resolved; link.textContent = row.linkLabel || 'Open'; item.append(link);
    }
    return item;
  });
  node.replaceChildren(...children);
  node.hidden = !children.length;
}
export function startAnnouncementBanner(node, { load, identity, resolveLink, interval = 60000 }) {
  let rows = [], last = '', inFlight = false, disposed = false, needsRefresh = true;
  function paint() { if (!disposed) paintAnnouncements(node, rows, resolveLink); }
  async function refresh() {
    const current = identity();
    if (current !== last) { last = current; rows = []; paint(); needsRefresh = true; }
    if (!current || disposed || document.visibilityState === 'hidden' || inFlight) return;
    inFlight = true;
    needsRefresh = false;
    try {
      const answer = await load();
      if (current === identity() && current === last) rows = Array.isArray(answer) ? answer : [];
    } catch { if (current === last) rows = []; }
    finally { inFlight = false; if (current !== last) needsRefresh = true; paint(); }
  }
  refresh();
  const refreshTimer = setInterval(refresh, interval);
  const localTimer = setInterval(() => {
    if (identity() !== last || needsRefresh) { void refresh(); return; }
    const current = rows.filter(row => !row?.expiresAt || Date.parse(row.expiresAt) > Date.now());
    if (current.length !== rows.length) { rows = current; paint(); }
  }, 1000);
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener(ANNOUNCEMENT_CHANGED, refresh);
  return () => { disposed = true; clearInterval(refreshTimer); clearInterval(localTimer); document.removeEventListener('visibilitychange', refresh); window.removeEventListener(ANNOUNCEMENT_CHANGED, refresh); node.replaceChildren(); node.hidden = true; };
}
