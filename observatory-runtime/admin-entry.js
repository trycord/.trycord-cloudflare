/* Navigation only. No session access, network calls, or change to the running app. */
(() => {
  const ID = 'tc-observatory-entry';
  const selector = 'section[aria-label="Limits and performance"], section[aria-label="Configuration workspace"]';
  let scheduled = false;
  function sync() {
    scheduled = false;
    const existing = document.getElementById(ID);
    if (!/^\/app(?:\/mobile)?\/admin(?:\/settings)?(?:\/|$)/.test(location.pathname)) {
      existing?.remove(); return;
    }
    const root = document.querySelector('#root, #app');
    const target = root?.querySelector(selector);
    if (!target) { existing?.remove(); return; }
    if (existing?.parentElement === target) return;
    existing?.remove();
    const link = document.createElement('a');
    link.id = ID;
    link.href = '/app/admin/observatory/';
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
  queue();
})();
