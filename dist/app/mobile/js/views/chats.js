// Chats: the people you talk to.
//
// The dedicated inbox leaves the friend directory to its own route.

import { el, clear } from '../../../packages/dom.js';
import { icon } from '../../../packages/icons.js';
import Api, { request } from '../../../packages/api.js';
import {
  State, nameOf, normalizeUser, refreshDms, refreshFriends, refreshDmInvites, on as onStore,
} from '../../../packages/store.js';
import realtime, { EVENTS } from '../../../packages/realtime.js';
import { navigate, path } from '../../../packages/nav.js';
import { avatar } from '../../../js/ui/primitives.js';
import { sheet, attachLongPress, failed, emptyState, hold, failure, section } from '../ui.js';
import { openDmFromInbox, standaloneDmPosition } from './dm-inbox-memory.js';
import { lastWordsOf, timeAgo } from './time.js';

export function renderChats(ctx) {
  const host = el('div', { class: 'm-stack m-dm-inbox' });

  let version = 0;
  let ready = false;
  let restored = false;
  function box() { return host.closest('.m-screen'); }
  async function load() {
    const mine = ++version;
    try {
      await Promise.all([refreshDms(), Promise.allSettled([refreshFriends(), refreshDmInvites()])]);
      if (mine !== version) return;
      ready = true;
      paint();
    } catch (e) {
      if (mine !== version) return;
      clear(host); host.appendChild(failure(e, load));
    }
  }

  async function save(dm, change) {
    try {
      const confirmed = await request('PATCH', '/api/dms/' + encodeURIComponent(dm.id) + '/preferences', { body: change });
      if (typeof confirmed?.pinned !== 'boolean' || typeof confirmed?.muted !== 'boolean') throw new Error('Trycord couldn’t confirm the change.');
      await refreshDms();
    } catch (e) { failed(e); }
  }
  function actions(dm) {
    const list = [];
    if (typeof dm.pinned === 'boolean' && typeof dm.muted === 'boolean') {
      list.push({ label: dm.pinned ? 'Unpin conversation' : 'Pin conversation', icon: 'pin', onClick: () => save(dm, { pinned: !dm.pinned }) },
        { label: dm.muted ? 'Unmute conversation' : 'Mute conversation', icon: 'bell-off', onClick: () => save(dm, { muted: !dm.muted }) });
    }
    list.push({ label: 'Open conversation', icon: 'message', onClick: () => openDmFromInbox(dm.id, box()?.scrollTop || 0) });
    return list;
  }
  function openActions(dm, name) {
    const popup = sheet({ title: name });
    for (const entry of actions(dm)) popup.body.appendChild(el('button', {
      class: 'm-go m-go--quiet m-go--block', type: 'button', onClick: () => { popup.close(); entry.onClick(); },
    }, icon(entry.icon, { size: 18 }), entry.label));
  }

  function dmRow(dm) {
    const others = (dm.people || dm.members || (dm.peer ? [dm.peer] : [])).filter((p) => !State.user || String(p.id) !== String(State.user.id));
    const who = dm.isGroup || dm.is_group
      ? (dm.name || (others.length ? others.map(nameOf).join(', ') : 'A group'))
      : nameOf(normalizeUser(others[0] || {}));
    const face = dm.isGroup || dm.is_group
      ? avatar({ id: dm.id, displayName: who, avatarUrl: dm.avatarUrl || null }, { size: 'md', rounded: true })
      : avatar(normalizeUser(others[0] || {}), { size: 'md' });
    const unread = Number(dm.unreadCount ?? dm.unread ?? 0);
    const last = dm.lastMessage || dm.last_message;
    const when = last && (last.createdAt || last.created_at || dm.lastMessageAt || dm.last_message_at || dm.updatedAt);
    let held = false;
    const row = el('a', {
      class: 'm-row' + (unread ? ' m-row--unread' : ''), href: path('/dms/' + encodeURIComponent(dm.id)), 'data-dm-peer': dm.id,
      onClick: (event) => {
        if (held) { held = false; event.preventDefault(); return; }
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        openDmFromInbox(dm.id, box()?.scrollTop || 0);
      },
    },
      face,
      el('div', { class: 'm-row__body' },
        el('div', { class: 'm-row__name' }, who,
          dm.pinned ? el('span', { class: 'm-dm-flag', role: 'img', 'aria-label': 'Pinned' }, icon('pin', { size: 13 })) : null,
          dm.muted ? el('span', { class: 'm-dm-flag', role: 'img', 'aria-label': 'Muted' }, icon('bell-off', { size: 13 })) : null),
        el('div', { class: 'm-row__note' }, lastWordsOf(dm))),
      el('div', { class: 'm-row__meta' },
        when && Number.isFinite(new Date(when).valueOf())
          ? el('time', { class: 'm-row__time', datetime: new Date(when).toISOString() }, timeAgo(when)) : null,
        unread ? el('span', { class: 'm-dm-unread-dot', role: 'img', 'aria-label': unread + ' unread' }) : null));
    row.addEventListener('touchstart', () => { held = false; }, { passive: true });
    row.addEventListener('contextmenu', event => { event.preventDefault(); if (!held) openActions(dm, who); });
    attachLongPress(row, () => { held = true; openActions(dm, who); return []; });
    return el('li', { class: 'm-dm-inbox-item' }, row,
      el('button', { type: 'button', class: 'm-bar__btn m-dm-menu-button', 'aria-label': 'Actions for ' + who,
        'aria-haspopup': 'dialog', onClick: () => openActions(dm, who) }, icon('more', { size: 18 })));
  }

  function requestsStrip() {
    const requests = State.friendRequests || State.friend_requests || [];
    if (!requests.length) return null;
    return section('Requests', el('div', { class: 'm-card' },
      requests.map((request) => el('div', { class: 'm-row' },
        avatar(normalizeUser(request.from || request.user || {}), { size: 'sm' }),
        el('div', { class: 'm-row__body' },
          el('div', { class: 'm-row__name' }, nameOf(normalizeUser(request.from || request.user || {}))),
          el('div', { class: 'm-row__note' }, 'wants to be friends')),
        el('button', { class: 'm-send__attach', type: 'button', 'aria-label': 'Accept', onClick: () => answer(request, true) }, icon('check', { size: 18 })),
        el('button', { class: 'm-send__attach', type: 'button', 'aria-label': 'Decline', onClick: () => answer(request, false) }, icon('x', { size: 18 }))))));
  }

  async function answer(request, accept) {
    try {
      if (accept) await Api.acceptFriendRequest(request.id);
      else await Api.cancelFriendRequest(request.id);
      await refreshFriends();
      paint();
    } catch (e) { failed(e); }
  }

  async function answerInvite(invite, accept) {
    try {
      const out = accept ? await Api.acceptDmInvite(invite.id) : await Api.declineDmInvite(invite.id);
      await refreshDms();
      await refreshDmInvites();
      paint();
      if (accept) {
        const conversation = out && out.conversation;
        const id = (conversation && conversation.id) || invite.conversationId;
        if (id) navigate(path('/dms/' + id));
      }
    } catch (e) { failed(e); }
  }

  function invitationsStrip() {
    const invitations = (State.dmInvites || []).slice();
    if (!invitations.length) return null;
    return section('Group invitations', el('div', { class: 'm-card' }, invitations.map((invite) => {
      const inviter = invite.inviter || {};
      const title = invite.displayName || invite.name || 'Group conversation';
      const memberCount = Number(invite.memberCount || 0);
      return el('div', { class: 'm-row' },
        el('div', { class: 'm-row__body' },
          el('div', { class: 'm-row__name' }, title),
          el('div', { class: 'm-row__note' },
            (inviter.displayName || inviter.username || 'Someone') + ' invited you'
              + (memberCount ? ' · ' + memberCount + ' people' : ''))),
        el('button', {
          class: 'm-send__attach', type: 'button', 'aria-label': 'Accept',
          onClick: () => answerInvite(invite, true),
        }, icon('check', { size: 18 })),
        el('button', {
          class: 'm-send__attach', type: 'button', 'aria-label': 'Decline',
          onClick: () => answerInvite(invite, false),
        }, icon('x', { size: 18 })));
    })));
  }

  function paint() {
    if (!ready) return;
    const scroller = box();
    const previous = scroller?.scrollTop || 0;
    clear(host);
    const dms = (State.dms || []).slice().sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true)
      || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

    const requests = requestsStrip();
    if (requests) host.appendChild(requests);
    const invitations = invitationsStrip();
    if (invitations) host.appendChild(invitations);

    if (dms.length) host.appendChild(el('ul', { class: 'm-dm-inbox-list', 'aria-label': 'Conversations' }, dms.map(dmRow)));
    else host.appendChild(emptyState('message', 'No chats yet', 'Open a friend to start a conversation.'));
    if (scroller) {
      if (!restored) {
        restored = true;
        const saved = standaloneDmPosition();
        scroller.scrollTop = saved.top;
        if (saved.target) Array.from(host.querySelectorAll('[data-dm-peer]'))
          .find(node => node.dataset.dmPeer === saved.target)?.focus({ preventScroll: true });
      } else scroller.scrollTop = previous;
    }
  }

  host.appendChild(hold());
  let timer;
  let interval;
  let stop = [];
  function refreshVisible() {
    if (!stop.length || document.visibilityState !== 'visible') return;
    clearTimeout(timer);
    timer = setTimeout(() => refreshDms().catch(() => {}), 450);
  }
  function mount() {
    if (!stop.length) {
      stop = [
        onStore('dm-invites', paint),
        onStore('dms', paint),
        realtime.on(EVENTS.DM_MESSAGE, refreshVisible),
        realtime.on(EVENTS.DM_CONVERSATION_UPDATED, refreshVisible),
        realtime.on('open', refreshVisible),
      ];
      interval = setInterval(refreshVisible, 20_000);
      document.addEventListener('visibilitychange', refreshVisible);
    }
    return load();
  }
  return {
    node: host,
    head: { title: 'Messages', actions: [el('a', { class: 'm-bar__btn', href: path('/friends'), 'aria-label': 'Friends' }, icon('user-plus', { size: 21 }))] },
    door: '/dms',
    onMount: mount,
    cleanup() {
      version += 1; ready = false;
      clearTimeout(timer); clearInterval(interval);
      for (const unsubscribe of stop) unsubscribe();
      stop = [];
      document.removeEventListener('visibilitychange', refreshVisible);
    },
  };
}
