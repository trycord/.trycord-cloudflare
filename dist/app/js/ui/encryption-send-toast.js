import { el } from '../../packages/dom.js';

let cancelCurrent = null;

export function dismissEncryptionSendToast() { cancelCurrent?.(); }

/** Ask about one captured draft, without covering or disabling the chat UI. */
export function confirmEncryptionSend({ warning, preference, composer }) {
  dismissEncryptionSendToast();
  if (typeof document === 'undefined' || !document.body) return Promise.resolve(false);
  const scope = composer?.isConnected ? composer : document.activeElement?.closest?.('.tb-message-composer');
  const storageKey = 'trycord.encryption.inline-warning.' + preference;
  let inline = false;
  try { inline = localStorage.getItem(storageKey) === '1'; } catch { /* storage disabled */ }

  return new Promise(resolve => {
    let settled = false;
    function finish(answer) {
      if (settled) return;
      settled = true;
      for (const event of ['trycord:navigate', 'popstate', 'pagehide']) window.removeEventListener(event, cancel);
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('input', onEdit, true);
      node.remove();
      if (cancelCurrent === cancel) cancelCurrent = null;
      resolve(answer);
    }
    const cancel = () => finish(false);
    const onKey = event => { if (event.key === 'Escape') cancel(); };
    const onEdit = event => {
      if (event.target?.closest?.('.tb-message-composer') && !node.contains(event.target)) cancel();
    };
    const option = el('input', { type: 'checkbox', onChange: () => {
      try {
        if (option.checked) localStorage.setItem(storageKey, '1');
        else localStorage.removeItem(storageKey);
      } catch { /* the choice never changes delivery semantics */ }
    } });
    option.checked = inline;
    const node = el('aside', {
      class: 'tc-encryption-send' + (inline && scope ? ' tc-encryption-send--inline' : ''),
      role: 'region', 'aria-label': 'Encryption warning',
    },
    el('div', { 'aria-live': 'polite' },
      el('strong', null, 'This conversation is not fully encrypted'),
      el('p', null, warning)),
    el('label', { class: 'tc-encryption-send-option' }, option, 'Keep future warnings inline in this chat'),
    el('div', { class: 'tc-encryption-send-actions' },
      el('button', { type: 'button', class: 'ui-button ui-button--quiet', onClick: cancel }, 'Keep draft'),
      el('button', { type: 'button', class: 'ui-button ui-button--danger', onClick: () => finish(true) }, 'Send without encryption')));
    cancelCurrent = cancel;
    for (const event of ['trycord:navigate', 'popstate', 'pagehide']) window.addEventListener(event, cancel);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('input', onEdit, true);
    if (inline && scope) scope.prepend(node);
    else document.body.appendChild(node);
  });
}
