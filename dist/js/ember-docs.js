'use strict';

(function addCopyButtons() {
  const commands = document.querySelectorAll('pre[data-copy-command]');
  const checkLines = () => {
    for (const block of commands) {
      if (block.scrollWidth > block.clientWidth) {
        block.tabIndex = 0;
        block.setAttribute('role', 'region');
        block.setAttribute('aria-label', 'Command example, scroll horizontally to read long lines');
      } else {
        block.removeAttribute('tabindex');
        block.removeAttribute('role');
        block.removeAttribute('aria-label');
      }
    }
  };
  checkLines();
  if (typeof ResizeObserver === 'function') {
    const observer = new ResizeObserver(checkLines);
    for (const block of commands) observer.observe(block);
  }
  if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return;
  for (const block of commands) {
    const code = block.querySelector('code');
    if (!code) continue;
    const toolbar = document.createElement('div');
    toolbar.className = 'ember-copy';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Copy commands';
    button.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code.textContent.trim());
        status.textContent = 'Commands copied.';
      } catch {
        status.textContent = 'Copy is unavailable. You can select the commands below.';
      }
    });
    toolbar.append(status, button);
    block.before(toolbar);
  }
})();
