/* Navigation only. Uses the rendered, permission-filtered admin tool rail.
 * No session access, network calls, or change to the running app. */
(() => {
  const ID = 'tc-observatory-entry';
  const TOOL = 'tc-observatory-tool';
  const QUICK = 'tc-observatory-quick';
  const selector = 'section[aria-label="Limits and performance"], section[aria-label="Configuration workspace"]';
  let scheduled = false;
  function sync() {
    scheduled = false;
    const existing = document.getElementById(ID);
    const oldTool = document.getElementById(TOOL);
    const oldQuick = document.getElementById(QUICK);
    if (!/^\/app(?:\/mobile)?\/admin(?:\/|$)/.test(location.pathname)) {
      existing?.remove(); oldTool?.remove(); oldQuick?.remove(); return;
    }
    const mobile = /^\/app\/mobile\//.test(location.pathname);
    const href = mobile ? '/app/mobile/admin/observatory/' : '/app/admin/observatory/';
    const root = document.querySelector('#root, #app');
    // The responsive admin landing shows only categories, not their tools.
    // Use the existing permission-filtered Infrastructure category as proof;
    // keep the normal nested link and add exactly one direct entry here.
    const categoryList = root?.querySelector('nav[aria-label="Administration sections"] .ta-category-list');
    const infrastructure = categoryList && Array.from(categoryList.querySelectorAll(':scope > li > a')).find(link => {
      const address = new URL(link.href, location.href);
      return address.origin === location.origin && address.searchParams.get('tools') === 'infrastructure';
    });
    const categoryItem = infrastructure?.closest('li');
    if (!categoryItem || !categoryList) oldQuick?.remove();
    else if (!categoryList.querySelector('a[data-observatory-native-quick]') && oldQuick?.parentElement !== categoryList) {
      oldQuick?.remove();
      const quick = categoryItem.cloneNode(true);
      quick.id = QUICK;
      const link = quick.querySelector('a');
      link.href = href;
      link.dataset.external = 'true';
      link.setAttribute('aria-label', 'Observatory');
      link.removeAttribute('aria-current');
      const label = link.querySelector('strong');
      if (label) label.textContent = 'Observatory';
      categoryList.prepend(quick);
    } else if (categoryList.querySelector('a[data-observatory-native-quick]')) oldQuick?.remove();
    // Diagnostics is rendered by the desktop tool index only for platform
    // administrators. Never make this a generic public navigation link.
    const diagnostic = Array.from(root?.querySelectorAll('nav[aria-label="Administration sections"] a') || []).find(link => link.getAttribute('aria-label') === 'Diagnostics' || link.querySelector('strong')?.textContent?.trim() === 'Diagnostics');
    const sibling = diagnostic?.closest('li');
    const native = root?.querySelector('a[data-observatory-native="true"]');
    if (native) oldTool?.remove();
    if (native || !sibling || !sibling.parentElement) oldTool?.remove();
    else if (oldTool?.parentElement !== sibling.parentElement) {
      oldTool?.remove();
      const item = sibling.cloneNode(true);
      item.id = TOOL;
      const link = item.querySelector('a');
      link.href = href;
      link.dataset.external = 'true';
      link.setAttribute('aria-label', 'Observatory');
      link.removeAttribute('aria-current');
      const name = link.querySelector('strong');
      if (name) name.textContent = 'Observatory';
      const desc = link.querySelector('small');
      if (desc) desc.textContent = 'Live graphs, worker budgets and backend performance';
      sibling.before(item);
    }
    const target = root?.querySelector(selector);
    if (!target) { existing?.remove(); return; }
    if (existing?.parentElement === target && existing.href === location.origin + href) return;
    existing?.remove();
    const link = document.createElement('a');
    link.id = ID;
    link.href = href;
    link.dataset.external = 'true';
    link.className = 'ui-button ui-button--quiet';
    link.textContent = 'Open live Observatory';
    link.style.margin = '0.5rem';
    target.prepend(link);
  }
  function queue() {
    if (!scheduled) { scheduled = true; requestAnimationFrame(sync); }
  }
  const root = document.querySelector('#root, #app');
  if (root) new MutationObserver(queue).observe(root, {childList:true,subtree:true});
  window.addEventListener('popstate',queue);
  window.addEventListener('trycord:navigate',queue);
  queue();
})();
