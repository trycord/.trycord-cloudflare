// Settings: notifications.
// What reaches you, and when it stays quiet: do-not-disturb, the quiet hours,
// and the channels the reader has muted from their column.

import { el } from '../../packages/dom.js';
import { icon } from '../../packages/icons.js';
import Api from '../../packages/api.js';
import { State, refreshMutes, serverById } from '../../packages/store.js';
import { switchControl, setSwitch, fieldRow } from '../ui/primitives.js';
import { head, card, row, blank, fault, fold } from '../ui/page.js';
import { errorToast } from '../ui/overlays.js';

function channelLabel(channelId) {
  for (const [serverId, tree] of State.serverTree) {
    const channel = (tree.channels || []).find((c) => c.id === channelId);
    if (channel) {
      const server = serverById(serverId);
      return (server ? server.name + ' · ' : '') + '#' + channel.name;
    }
  }
  return 'A channel';
}

const NOTIFICATION_CATEGORIES = [
  ['dm', 'Direct messages'], ['mention', 'Mentions'], ['friend', 'Friends'],
  ['group', 'Group conversations'], ['community', 'Community'], ['moderation', 'Moderation'],
  ['announcement', 'Announcements'],
];

export function notificationsView() {
  const status = el('p', { class: 'form-error', role: 'status' });
  const mutedList = el('div', { class: 'rowlist' });
  const communityBody = el('div', { class: 'fold' });

  const startSelect = el('select', { class: 'input', 'aria-label': 'When quiet hours begin' });
  const endSelect = el('select', { class: 'input', 'aria-label': 'When quiet hours end' });
  for (let h = 0; h < 24; h += 1) {
    const label = String(h).padStart(2, '0') + ':00';
    startSelect.appendChild(el('option', { value: String(h * 60) }, label));
    endSelect.appendChild(el('option', { value: String(h * 60) }, label));
  }

  const dndToggle = switchControl(false, async (on) => {
    try {
      await Api.setWellbeing({ dndEnabled: on });
      status.textContent = on ? 'Do not disturb is on.' : 'Do not disturb is off.';
    } catch (e) { errorToast(e); }
  }, 'Do not disturb');

  // Per-community preferences: choose a community, set which kinds reach you
  // there; anything unset falls back to your overall preferences. 
  let communityPrefs = {};
  let communityCategories = NOTIFICATION_CATEGORIES.map(([key]) => key);
  const communityPick = el('select', { class: 'input', 'aria-label': 'Community' });

  const paintCommunityPrefs = async () => {
    const serverId = communityPick.value;
    if (!serverId) {
      communityBody.replaceChildren(el('p', { class: 'form-note' }, 'No communities yet.'));
      return;
    }
    communityBody.replaceChildren(el('p', { class: 'holdline' }, 'Reading preferences…'));
    try {
      const answer = await Api.notificationPrefs(serverId);
      communityPrefs = (answer && (answer.server || answer.effective)) || {};
      if (answer && Array.isArray(answer.categories)) communityCategories = answer.categories;
      const on = (key) => communityPrefs[key] === false ? false : true;
      const controls = communityCategories.map((key) => {
        const [k, fallback] = NOTIFICATION_CATEGORIES.find(([c]) => c === key) || [key, key];
        const label = fallback || key;
        return fieldRow(label, '', switchControl(on(key), async (value) => {
          try { await Api.setNotificationPrefs({ [key]: value, serverId }); }
          catch (e) { errorToast(e); }
        }, label));
      });
      communityBody.replaceChildren(...controls);
    } catch (e) {
      communityBody.replaceChildren(fold([fault(e, paintCommunityPrefs)]));
    }
  };
  communityPick.addEventListener('change', paintCommunityPrefs);

  const paintMuted = () => {
    refreshMutes().then(() => {
      const muted = Array.from(State.mutedChannels || []);
      const unmute = async (channelId) => {
        try {
          await Api.unmuteChannel(channelId);
          paintMuted();
        } catch (e) { errorToast(e); }
      };
      mutedList.replaceChildren(...(muted.length ? muted.map((channelId) => row({
        lead: el('span', { class: 'role-dot' }, icon('volume-off', { size: 15 })),
        title: channelLabel(channelId),
        side: el('button', {
          class: 'btn btn--ghost btn--sm', type: 'button',
          'aria-label': 'Unmute this channel',
          onClick: () => unmute(channelId),
        }, 'Unmute'),
        // The same thing, raised by a right-click on the row.
        menu: () => [
          { label: 'Unmute', icon: 'bell', onSelect: () => unmute(channelId) },
        ],
      })) : [blank({
        glyph: 'volume-off', title: 'Nothing muted',
        text: 'Right-click a channel in the column to give it a rest.',
      })]));
    }).catch((e) => {
      mutedList.replaceChildren(fold([fault(e, null)]));
    });
  };

  return {
    node: fold([
      head({
        kicker: 'Safety',
        title: 'Notifications',
        lede: 'What reaches you, and when it stays quiet.',
      }),
      card({
        label: 'Peace', glyph: 'bell',
        rows: [
          fieldRow('Do not disturb', 'The badge goes dark; nothing arrives pinging.', dndToggle),
          fieldRow('Quiet hours begin', 'Notifications fall silent from this hour.', startSelect),
          fieldRow('Quiet hours end', '…until this hour.', endSelect),
          el('div', { class: 'cardfoot' },
            el('button', {
              class: 'btn btn--primary btn--sm', type: 'button',
              onClick: async () => {
                try {
                  await Api.setWellbeing({
                    quietHoursOn: true,
                    quietStart: Number(startSelect.value || 0),
                    quietEnd: Number(endSelect.value || 0),
                  });
                  status.textContent = 'The quiet hours are set.';
                } catch (e) { errorToast(e); }
              },
            }, 'Save quiet hours')),
        ],
        foot: status,
      }),
      card({
        label: 'Community notifications', glyph: 'bell',
        body: fold([communityPick, communityBody]),
      }),
      card({ label: 'Muted channels', glyph: 'volume-off', body: mutedList, flush: true }),
    ]),
    onMount: async () => {
      try {
        const wellbeing = await Api.wellbeing();
        if (wellbeing) {
          setSwitch(dndToggle, !!wellbeing.dndEnabled);
          startSelect.value = String(Number(wellbeing.quietStart || 0));
          endSelect.value = String(Number(wellbeing.quietEnd || 0));
        }
      } catch (e) { errorToast(e); }
      paintMuted();
      // Fill the community picker and read that community's preferences.
      try {
        const communities = State.servers || [];
        communityPick.replaceChildren(
          ...(communities.length ? communities.map((s) => el('option', { value: s.id }, s.name || s.id))
            : [el('option', { value: '' }, 'No communities')]),
        );
        if (communities.length) { communityPick.value = communities[0].id; await paintCommunityPrefs(); }
        else await paintCommunityPrefs();
      } catch (e) { errorToast(e); }
    },
    cleanup() {},
  };
}
