import { backendUrl } from '../../../packages/config.js';
import { State, on } from '../../../packages/store.js';
import { currentRoute, navigate, path } from '../../../packages/nav.js';

const drafts = new Map();
let identity = '';
let generation = 0;
let savedTop = 0;
let target = null;
const marker = 'trycordMobileDmInbox';

function account() {
  const next = State.user?.id ? JSON.stringify([backendUrl(), State.user.id]) : '';
  if (next !== identity) {
    identity = next; generation++; savedTop = 0; target = null; drafts.clear();
  }
  return identity;
}
on('signed-out', account);
on('user', account);

export function openDmFromInbox(id, top) {
  const scoped = account();
  const fromInbox = currentRoute() === '/dms';
  if (scoped && fromInbox) { savedTop = top; target = id; }
  navigate(path('/dms/' + encodeURIComponent(id)));
  if (scoped && fromInbox) history.replaceState({ ...history.state, [marker]: generation }, '');
}

export function standaloneDmPosition() {
  if (!account()) return { top: 0, target: null };
  const entry = { top: savedTop, target };
  target = null;
  return entry;
}

export function returnToStandaloneDms() {
  if (account() && history.state?.[marker] === generation) history.back();
  else navigate(path('/dms'), { replace: true });
}

export function standaloneDmDraft(id) {
  const owner = account();
  return {
    value: owner ? drafts.get(id) || '' : '',
    update(text) {
      if (!owner || account() !== owner) return;
      drafts.delete(id);
      if (text) drafts.set(id, text);
      if (drafts.size > 64) drafts.delete(drafts.keys().next().value);
    },
    sent(text) {
      if (owner && account() === owner && drafts.get(id)?.trim() === text) drafts.delete(id);
    },
  };
}
