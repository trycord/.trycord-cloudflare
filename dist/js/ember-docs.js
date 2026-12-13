'use strict';

(function addCopyButtons() {
  if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return;
  for (const block of document.querySelectorAll('pre[data-copy-command]')) {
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
