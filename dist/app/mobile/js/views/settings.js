// The account studio on the phone.
//
// The desk keeps nine addresses behind one rail; the phone answers each
// address with its own screen, through the same API. Nothing here is a stub:
// the sessions really end, the password really changes, the quiet hours
// really hold, and the data really exports.

import {
  el, clear, icon, Api, confirm, toast, failed, hold, failure, emptyState,
  items, when, statusWord, row, cardOf, fact, wordsSheet, formSheet, consoleScreen,
  describeValue,
} from './kit.js';
import { navigate, path } from '../../../packages/nav.js';
import { nameOf, refreshMutes, State, applyToken, signOut } from '../../../packages/store.js';
import { request } from '../../../packages/api.js';
import { MAX_GLASS_TRANSPARENCY, readPrefs, resetPrefs, rememberSurface, rememberGlassTransparency } from '../prefs.js';
import { changeSettingsPresentation, readSettingsPresentation, watchSettingsPresentation } from './settings-presentation.js';

// -- the index ----------------------------------------------------------------

const GROUPS = [
  ['Account', [
    ['settings.security', 'Security', 'shield', 'Recovery email, password, sessions and two-step sign-in'],
    ['settings.privacy', 'Privacy', 'lock', 'Contact controls, blocked accounts and your data'],
    ['settings.encryption', 'Encryption', 'key', 'Encryption keys and trusted devices'],
  ]],
  ['Preferences', [
    ['settings.notifications', 'Notifications', 'bell', 'Quiet hours and muted channels'],
    ['settings.appearance', 'Appearance', 'palette', 'Theme, glass and motion'],
    ['settings.language', 'Language', 'globe', 'Choose the language Trycord displays'],
  ]],
  ['This installation', [
    ['settings.backend', 'Connection', 'server', 'See which Trycord instance you are using'],
    ['settings.updates', 'Updates', 'package', 'Check the current build and update status'],
  ]],
];
const DETAILS = new Map(GROUPS.flatMap(([, entries]) => entries.map(([id, ...detail]) => [id, detail])));

const BASIC_SECTIONS = new Set([
  'settings.security', 'settings.privacy', 'settings.notifications', 'settings.appearance', 'settings.backend',
]);
const KEYWORDS = {
  'settings.security': 'password passkey email sign in session authentication authenticator mfa 2fa',
  'settings.privacy': 'block reports appeals delete export data contact presence',
  'settings.encryption': 'e2ee end to end key device verification restore recovery',
  'settings.notifications': 'alerts sound mentions mute do not disturb',
  'settings.appearance': 'color colour glass dark light contrast reduced motion',
  'settings.language': 'locale translate translation',
  'settings.backend': 'instance server address hosting self hosted connection',
  'settings.updates': 'version build upgrade release download',
};
const PROFILE = ['profile', 'Your profile', 'users', 'Name, avatar and profile details'];
const ALL_GROUPS = [[null, [PROFILE]], ...GROUPS];

function settingsHome() {
  const me = State.user || {};
  const host = el('div', { class: 'm-settings-directory m-stack' });
  const result = el('div', { class: 'm-stack', 'aria-label': 'Settings directory' });
  const modeNote = el('p', { class: 'm-settings-mode-note' });
  const search = el('input', { id: 'm-settings-filter', class: 'm-input',
    type: 'search', maxlength: 100, placeholder: 'Search password, notifications, language…' });
  search.value = '';
  const status = el('p', { class: 'm-settings-mode-note', role: 'status' });
  const reset = el('button', { type: 'button', class: 'm-go m-go--quiet', hidden: true, onClick: () => {
    search.value = ''; paint(); search.focus();
  } }, 'Clear search');
  host.append(
    el('div', { class: 'm-settings-presentation' }, modeNote,
      el('a', { class: 'm-link', href: path('/settings/appearance') }, 'Change settings view in Appearance')),
    el('div', { class: 'm-settings-search' },
      el('label', { for: 'm-settings-filter' }, 'Find a setting'), search, status, reset),
    result,
  );

  function paint() {
    const mode = readSettingsPresentation();
    const words = search.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    modeNote.textContent = mode === 'basic' ? 'Basic view · Everyday settings.' : 'Advanced view · All settings.';
    result.replaceChildren();
    let count = 0;
    for (const [label, entries] of ALL_GROUPS) {
      const shown = entries.filter(([id, title, , description]) => {
        if (!words.length) return mode === 'advanced' || id === 'profile' || BASIC_SECTIONS.has(id);
        const index = [title, description, label, KEYWORDS[id]].join(' ').toLowerCase();
        return words.every(word => index.includes(word));
      });
      if (!shown.length) continue;
      count += shown.length;
      result.appendChild(cardOf(label || 'Your profile', shown.map(([pageId, title, iconName, sub]) => row({
        lead: el('span', { class: 'm-settings__glyph' }, icon(iconName, { size: 17 })),
        title: pageId === 'profile' ? nameOf(me) || me.username || 'You' : title,
        sub: pageId === 'profile' ? (me.username ? '@' + me.username : '') : sub,
        chevron: true,
        onClick: () => navigate(path(pageId === 'profile'
          ? (me.id ? '/users/' + encodeURIComponent(me.id) : '/you')
          : '/' + ROUTES[pageId])),
      }))));
    }
    status.textContent = !words.length ? '' : count === 0 ? 'No matching settings.'
      : count === 1 ? '1 matching section.' : count + ' matching sections.';
    reset.hidden = !words.length || count > 0;
  }
  search.addEventListener('input', paint);
  // Paint again on mount in case another same-origin tab changed the preference.
  paint();
  let stop = () => {};
  return {
    node: host,
    onMount() { stop(); stop = watchSettingsPresentation(paint); paint(); },
    cleanup() { stop(); },
  };
}

const ROUTES = {
  'settings': 'settings',
  'settings.security': 'settings/security',
  'settings.privacy': 'settings/privacy',
  'settings.notifications': 'settings/notifications',
  'settings.encryption': 'settings/encryption',
  'settings.appearance': 'settings/appearance',
  'settings.language': 'settings/language',
  'settings.backend': 'settings/backend',
  'settings.updates': 'settings/updates',
};

// -- security -----------------------------------------------------------------

async function security(host) {
  const sessionsCard = cardOf('Sessions', []);
  const factorsCard = cardOf('Two-step sign-in', []);
  const passwordCard = cardOf('The password', []);
  const recoveryCard = cardOf('Recovery email', []);
  const deleteCard = cardOf('Leaving', []);
  host.append(recoveryCard, sessionsCard, factorsCard, passwordCard, deleteCard);

  const paintRecovery = async () => {
    const heading = el('div', { class: 'm-kicker' }, 'Recovery email');
    recoveryCard.replaceChildren(heading, hold());
    try {
      const account = await Api.me();
      recoveryCard.replaceChildren(heading,
        fact('Current recovery email', account.email
          ? account.email + (account.emailVerified ? ' · Verified' : ' · Not verified')
          : account.email === null ? 'Not set' : 'Not reported by this instance'),
        row({ title: account.emailVerified ? 'Change recovery email' : 'Set or verify recovery email', chevron: true,
          onClick: () => {
            const email = el('input', { class: 'm-input', type: 'email', autocomplete: 'email', maxlength: 254,
              'aria-label': 'New recovery email', required: true });
            const password = el('input', { class: 'm-input', type: 'password', autocomplete: 'current-password',
              'aria-label': 'Current password', required: true });
            formSheet({ title: 'Recovery email', confirmLabel: 'Send verification link' }, [
              ['New recovery email', email], ['Current password', password],
            ], async () => {
              if (!email.checkValidity() || !password.value) throw new Error('Enter a valid email address and your current password.');
              try {
                const result = await Api.changeRecoveryEmail({ newEmail: email.value.trim(), currentPassword: password.value });
                if (!result.ok) throw new Error('The instance did not confirm the request. Try again.');
                recoveryCard.querySelector('[data-recovery-result]')?.remove();
                recoveryCard.appendChild(el('p', { role: 'status', class: 'm-row__note', 'data-recovery-result': '' },
                  'Check the requested inbox for a verification link. Your recovery email stays the same until you open it.'));
              } finally { password.value = ''; }
            });
          },
        }),
        el('button', { type: 'button', class: 'm-go m-go--quiet', onClick: paintRecovery }, 'Refresh address'));
    } catch (error) {
      recoveryCard.replaceChildren(heading, failure(error, paintRecovery));
    }
  };

  const paintSessions = async () => {
    sessionsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Sessions'), hold());
    try {
      const payload = await Api.sessions();
      const rows = Array.isArray(payload) ? payload
        : ((payload && (payload.items || payload.sessions)) || []);
      sessionsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Sessions'),
        ...(rows.length ? rows.map((session) => row({
          title: session.label || session.userAgent || 'A device',
          sub: (session.current ? 'This device · ' : '') + (session.createdAt ? 'since ' + when(session.createdAt) : ''),
          side: el('button', {
            class: 'm-go m-go--quiet', type: 'button', 'aria-label': 'End this session',
            onClick: async () => {
              try {
                await Api.revokeSession(session.jti);
                toast('The session is ended');
                await paintSessions();
              } catch (error) { failed(error); }
            },
          }, 'End'),
        })) : [emptyState('shield', 'No other sessions', 'The devices reading this account appear here.')]),
        el('button', { class: 'm-go m-go--quiet m-go--block', type: 'button', onClick: revokeOthers }, 'Sign out other sessions'),
        el('button', { class: 'm-go m-go--danger m-go--block', type: 'button', onClick: revokeAll }, 'Sign out everywhere'));
    } catch (error) {
      sessionsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Sessions'), failure(error, paintSessions));
    }
  };

  const revokeOthers = async () => {
    if (!(await confirm({ title: 'Sign out other sessions?', text: 'Every other session is ended. This device stays.', confirmLabel: 'Sign out others' }))) return;
    try {
      const answer = await Api.revokeOthers();
      if (answer && answer.token) applyToken(answer.token, answer.user);
      toast('Other sessions are out');
      await paintSessions();
    } catch (error) { failed(error); }
  };
  const revokeAll = async () => {
    if (!(await confirm({ title: 'Sign out everywhere?', text: 'Every session, including this device, is ended.', confirmLabel: 'Sign out everywhere', danger: true }))) return;
    try { await Api.revokeAllSessions(); signOut(); } catch (error) { failed(error); }
  };

  const paintFactors = async () => {
    factorsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Two-step sign-in'), hold());
    try {
      const status = await Api.twoFactorStatus();
      const enabled = !!(status && (status.enabled || status.twoFactorEnabled));
      factorsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Two-step sign-in'),
        fact('State', enabled ? 'On — a code is asked at sign-in' : 'Off'));
      if (!enabled) {
        factorsCard.appendChild(row({
          title: 'Turn it on', lead: el('span', { class: 'm-row__chevron' }, icon('shield', { size: 16 })), chevron: true,
          onClick: () => enableFactors(factorsCard, paintFactors),
        }));
      } else {
        factorsCard.appendChild(row({
          title: 'Read the recovery codes', lead: el('span', { class: 'm-row__chevron' }, icon('key', { size: 16 })), chevron: true,
          onClick: async () => {
            const answer = await new Promise((done) => wordsSheet({
              title: 'The password, to read the codes', fieldLabel: 'Password', confirmLabel: 'Show the codes',
              placeholder: 'Your password', required: false,
            }, done));
            try {
              const out = await Api.twoFactorRecoveryCodes({ password: answer });
              const codes = items(out.codes ? { items: out.codes } : out);
              host.appendChild(cardOf('Recovery codes', codes.length
                ? codes.map((code) => row({ title: typeof code === 'string' ? code : (code.code || 'A code'), sub: 'Each code signs in once.' }))
                : [emptyState('key', 'No codes', 'The instance did not return any codes.')]));
            } catch (error) { failed(error); }
          },
        }));
        factorsCard.appendChild(row({
          title: 'Turn it off', danger: true, lead: el('span', { class: 'm-row__chevron' }, icon('x', { size: 16 })), chevron: true,
          onClick: async () => {
            const answer = await new Promise((done) => wordsSheet({
              title: 'Turn two-step off?', fieldLabel: 'Password and code', confirmLabel: 'Turn it off', danger: true,
              placeholder: 'password + 6-digit code', required: false,
            }, done));
            const parts = String(answer || '').trim().split(/\s+/);
            try {
              await Api.twoFactorDisable({ password: parts[0] || '', code: parts[1] || '' });
              toast('Two-step sign-in is off');
              await paintFactors();
            } catch (error) { failed(error); }
          },
        }));
      }
    } catch (error) {
      factorsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Two-step sign-in'), failure(error, paintFactors));
    }
  };

  const enableFactors = (card, repaint) => {
    card.appendChild(row({
      title: 'Begin the setup', lead: el('span', { class: 'm-row__chevron' }, icon('plus', { size: 16 })), chevron: true,
      onClick: async () => {
        const password = await new Promise((done) => wordsSheet({
          title: 'The password, to begin', fieldLabel: 'Password', confirmLabel: 'Begin',
          placeholder: 'Your password', required: false,
        }, done));
        if (!password) return;
        try {
          const setup = await Api.twoFactorSetup({ password });
          const secret = (setup && (setup.secret || setup.otpauth_url || setup.uri)) || '';
          const code = await new Promise((done) => wordsSheet({
            title: 'The code your app shows',
            note: secret ? 'Add this secret to your authenticator app: ' + String(secret).slice(0, 60) : null,
            fieldLabel: 'The 6-digit code', confirmLabel: 'Turn it on', placeholder: '123456', required: false,
          }, done));
          if (!code) return;
          await Api.twoFactorEnable({ password, code: code.trim() });
          toast('Two-step sign-in is on');
          repaint();
        } catch (error) { failed(error); }
      },
    }));
  };

  const changePassword = () => {
    const layer = formSheet({ title: 'A new password', confirmLabel: 'Change the password' }, [
      ['The current password', el('input', { class: 'm-input', type: 'password', autocomplete: 'current-password', 'aria-label': 'The current password' })],
      ['The new password', el('input', { class: 'm-input', type: 'password', autocomplete: 'new-password', 'aria-label': 'The new password' })],
    ], async (body) => {
      const picks = body.querySelectorAll('input');
      await Api.changePassword({ currentPassword: picks[0].value, newPassword: picks[1].value });
      toast('The password is changed');
    });
    return layer;
  };

  passwordCard.appendChild(row({
    title: 'Change the password', lead: el('span', { class: 'm-row__chevron' }, icon('key', { size: 16 })), chevron: true,
    onClick: changePassword,
  }));

  deleteCard.appendChild(row({
    title: 'Ask for the account to be erased', danger: true,
    lead: el('span', { class: 'm-row__chevron' }, icon('trash', { size: 16 })), chevron: true,
    onClick: async () => {
      if (!(await confirm({
        title: 'Ask to be erased?',
        text: 'The operators of this instance are asked to remove the account and its data. It can be cancelled until it is carried out.',
        confirmLabel: 'Ask', danger: true,
      }))) return;
      try {
        await Api.requestDeletion({ confirm: true });
        toast('The request is filed');
      } catch (error) { failed(error); }
    },
  }));

  await Promise.all([paintRecovery(), paintSessions(), paintFactors()]);
}

// -- privacy ------------------------------------------------------------------

async function privacy(host) {
  const reachCard = cardOf('Who may reach you', []);
  const blocksCard = cardOf('Blocked', []);
  const reportsCard = cardOf('Your reports', []);
  const appealsCard = cardOf('Appeals against action', []);
  const dataCard = cardOf('Your data', []);
  host.append(reachCard, blocksCard, reportsCard, appealsCard, dataCard);

  const SCOPES = [['friendRequests', 'Friend requests'], ['dms', 'Messages'], ['presence', 'Presence']];
  const VALUES = [['everyone', 'Everyone'], ['friends', 'Friends'], ['nobody', 'Nobody']];
  try {
    const privacy = await Api.privacy();
    for (const [key, label] of SCOPES) {
      reachCard.appendChild(row({
        title: label,
        sub: 'Currently: ' + String(privacy[key] || 'everyone'),
        side: el('button', {
          class: 'm-go m-go--quiet', type: 'button',
          onClick: () => formSheet({ title: label, confirmLabel: 'Save' }, [
            ['Who may', el('select', { class: 'm-input', 'aria-label': label },
              VALUES.map(([value, word]) => el('option', { value, selected: privacy[key] === value ? '' : null }, word)))],
          ], async () => {
            const pick = document.querySelector('.m-sheet select');
            const body = {};
            body[key] = pick.value;
            await Api.setPrivacy(body);
            toast('Saved');
            host.replaceChildren();
            await privacy(host);
          }),
        }, 'Change'),
      }));
    }
  } catch (error) {
    reachCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Who may reach you'), failure(error, () => { host.replaceChildren(); return privacy(host); }));
  }

  const paintBlocks = async () => {
    try {
      const rows = items(await Api.blocks());
      blocksCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Blocked'),
        ...(rows.length ? rows.map((blocked) => row({
          title: nameOf(blocked) || blocked.username || 'An account',
          sub: '@' + (blocked.username || ''),
          side: el('button', {
            class: 'm-go m-go--quiet', type: 'button', 'aria-label': 'Unblock',
            onClick: async () => {
              try {
                await Api.unblockUser(blocked.id);
                toast('No longer blocked');
                await paintBlocks();
              } catch (error) { failed(error); }
            },
          }, 'Unblock'),
        })) : [emptyState('lock', 'Nobody blocked', 'A person you block stops reaching you here.')]));
    } catch (error) {
      blocksCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Blocked'), failure(error, paintBlocks));
    }
  };

  const actionWord = (value) => String(value || 'A moderation action').toLowerCase().replace(/_/g, ' ');

  const submitAppeal = (item) => {
    // Reason + evidence are optional; blank reasons are recorded by the server
    // as "No reason given". Evidence is an existing image / attachment id.
    const reason = el('textarea', {
      class: 'm-area', rows: '3', maxlength: '4000',
      'aria-label': 'Why you think this is wrong (optional)',
      placeholder: 'Optional: what you want a reviewer to see',
    });
    const evidence = el('input', {
      class: 'm-input', type: 'text', maxlength: '64',
      'aria-label': 'Image or attachment id (optional)',
      placeholder: 'Optional image or attachment id',
    });
    return formSheet({
      title: 'Appeal: ' + actionWord(item.actionType),
      confirmLabel: 'Submit appeal',
      note: 'A reviewer checks the original evidence + your words. What happens stays active until a decision is made.',
    }, [
      ['Your reason (optional)', reason],
      ['Image / evidence id (optional)', evidence],
    ], async () => {
      const reference = String(evidence.value || '').trim();
      await Api.appeals({
        actionId: item.actionId,
        reason: String(reason.value || '').trim(),
        ...(reference ? { kind: 'ATTACHMENT', referenceId: reference } : {}),
      });
      toast('Appeal sent');
      await paintAppeals();
    });
  };

  async function paintAppeals() {
    try {
      const [eligibleRaw, mineRaw] = await Promise.all([
        Api.eligibleAppeals(),
        Api.myAppeals(),
      ]);
      const eligible = items(eligibleRaw);
      const mine = items(mineRaw);
      const canAppeal = eligible.filter((item) => {
        const status = item.appeal && item.appeal.status;
        return !(status === 'OPEN' || status === 'UNDER_REVIEW' || status === 'APPROVED');
      });
      const appealsBody = [];
      if (!eligible.length) {
        appealsBody.push(emptyState('flag', 'Nothing you can appeal', 'Appeals open on an active action against you.'));
      } else if (!canAppeal.length) {
        appealsBody.push(el('div', { class: 'm-row__note' }, 'Your active actions already have an appeal, or a reviewer has finished.'));
      } else {
        for (const item of canAppeal) {
          appealsBody.push(row({
            title: actionWord(item.actionType) + (item.reason ? ' · ' + item.reason : ''),
            sub: (item.serverName ? item.serverName + ' · ' : '')
              + (item.createdAt ? when(item.createdAt) : '')
              + (item.appeal ? ' · appeal ' + String(item.appeal.status).toLowerCase() : ''),
            side: el('button', {
              class: 'm-go m-go--quiet', type: 'button', 'aria-label': 'Appeal ' + actionWord(item.actionType),
              onClick: () => submitAppeal(item),
            }, 'Appeal'),
          }));
        }
      }
      const mineNodes = mine.length ? mine.map((a) => row({
        title: 'Appeal: ' + actionWord(a.actionType || a.targetType),
        sub: statusWord(a.status)
          + (a.createdAt ? ' · ' + when(a.createdAt) : '')
          + (a.reason ? ' · ' + a.reason : ''),
        side: el('span', { class: 'm-row__note' },
          a.status === 'APPROVED' ? 'Upheld' : a.status === 'DENIED' ? 'Denied' : statusWord(a.status)),
      })) : [el('div', { class: 'm-row__note' }, 'No appeals sent yet.')];
      appealsCard.replaceChildren(
        el('div', { class: 'm-kicker' }, 'Appeals against action'),
        el('div', { class: 'm-row__note' }, 'Can appeal now'),
        ...appealsBody,
        el('div', { class: 'm-row__note' }, 'Your appeals'),
        ...mineNodes);
    } catch (error) {
      appealsCard.replaceChildren(
        el('div', { class: 'm-kicker' }, 'Appeals against action'), failure(error, paintAppeals));
    }
  }

  const paintReports = async () => {
    try {
      const rows = items(await Api.myReports());
      reportsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Your reports'),
        ...(rows.length ? rows.map((entry) => row({
          title: entry.reason || 'A report',
          sub: statusWord(entry.targetType || entry.target_type) + (entry.createdAt ? ' · ' + when(entry.createdAt) : ''),
          side: el('span', { class: 'm-row__note' }, statusWord(entry.status)),
        })) : [emptyState('flag', 'Nothing filed', 'Reports you send show up here.')]));
    } catch (error) {
      reportsCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Your reports'), failure(error, paintReports));
    }
  };

  dataCard.appendChild(row({
    title: 'Export your data', lead: el('span', { class: 'm-row__chevron' }, icon('download', { size: 16 })), chevron: true,
    onClick: async () => {
      try {
        const answer = await Api.exportMyData();
        const text = typeof answer === 'string' ? answer : JSON.stringify(answer, null, 2);
        const blob = new Blob([text], { type: 'application/json' });
        const link = el('a', {
          href: URL.createObjectURL(blob), download: 'trycord-data.json',
          'aria-label': 'Download the data export',
        });
        document.body.appendChild(link);
        link.click();
        link.remove();
        toast('The export is downloaded');
      } catch (error) { failed(error); }
    },
  }));

  await Promise.all([paintBlocks(), paintReports(), paintAppeals()]);
}

// -- notifications ------------------------------------------------------------

async function notifications(host) {
  const wellbeingCard = cardOf('Do not disturb', []);
  const quietCard = cardOf('Quiet hours', []);
  const mutedCard = cardOf('Muted channels', []);
  host.append(wellbeingCard, quietCard, mutedCard);

  try {
    const wellbeing = await Api.wellbeing() || {};
    const dnd = !!wellbeing.dndEnabled;
    wellbeingCard.appendChild(row({
      title: dnd ? 'On — nothing pings you' : 'Off — notifications come as they happen',
      side: el('button', {
        class: 'm-go' + (dnd ? ' m-go--quiet' : ''), type: 'button',
        onClick: async () => {
          try {
            await Api.setWellbeing({ dndEnabled: !dnd });
            toast(dnd ? 'Do not disturb is off' : 'Do not disturb is on');
            host.replaceChildren();
            await notifications(host);
          } catch (error) { failed(error); }
        },
      }, dnd ? 'Turn off' : 'Turn on'),
    }));

    const hours = [[0, 'Midnight'], [8, 'Morning'], [21, 'Evening']];
    quietCard.appendChild(fact('State', wellbeing.quietHoursOn ? 'Holding' : 'Not set'));
    quietCard.appendChild(row({
      title: wellbeing.quietHoursOn
        ? 'From ' + describeValue(wellbeing.quietStart) + ' to ' + describeValue(wellbeing.quietEnd) + ' minutes past midnight'
        : 'Set a span in which nothing arrives',
      side: el('button', {
        class: 'm-go m-go--quiet', type: 'button',
        onClick: () => formSheet({ title: 'Quiet hours', confirmLabel: 'Save' }, [
          ['From', el('select', { class: 'm-input', 'aria-label': 'Quiet hours begin' },
            hours.map(([value, label]) => el('option', { value: String(value) }, label + ' (' + value + ')')))],
          ['Until', el('select', { class: 'm-input', 'aria-label': 'Quiet hours end' },
            hours.map(([value, label]) => el('option', { value: String(value) }, label + ' (' + value + ')')))],
        ], async () => {
          const picks = document.querySelectorAll('.m-sheet select');
          await Api.setWellbeing({
            quietHoursOn: true,
            quietStart: Number(picks[0].value || 0),
            quietEnd: Number(picks[1].value || 0),
          });
          toast('The quiet hours are set');
          host.replaceChildren();
          await notifications(host);
        }),
      }, 'Set'),
    }));
    quietCard.appendChild(row({
      title: 'Lift the quiet hours', chevron: true,
      onClick: async () => {
        try {
          await Api.setWellbeing({ quietHoursOn: false });
          toast('Nothing is held back');
          host.replaceChildren();
          await notifications(host);
        } catch (error) { failed(error); }
      },
    }));
  } catch (error) {
    wellbeingCard.replaceChildren(failure(error, () => { host.replaceChildren(); return notifications(host); }));
  }

  try {
    await refreshMutes();
    const muted = Array.from(State.mutedChannels || []);
    mutedCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Muted channels'),
      ...(muted.length ? muted.map((channelId) => row({
        title: 'A muted channel',
        sub: channelId,
        side: el('button', {
          class: 'm-go m-go--quiet', type: 'button', 'aria-label': 'Unmute the channel',
          onClick: async () => {
            try {
              await Api.unmuteChannel(channelId);
              toast('Unmuted');
              host.replaceChildren();
              await notifications(host);
            } catch (error) { failed(error); }
          },
        }, 'Unmute'),
      })) : [emptyState('volume-off', 'Nothing muted', 'Muted channels stay quiet.')]));
  } catch (error) {
    mutedCard.replaceChildren(failure(error, () => { host.replaceChildren(); return notifications(host); }));
  }
}

// -- encryption ---------------------------------------------------------------

async function encryption(host) {
  const devicesCard = cardOf('Devices', []);
  host.appendChild(cardOf('Where the keys are', [
    el('p', { class: 'm-sheet__note' },
      'Private keys never leave the browser that made them. The server holds the public keys and a copy sealed under your recovery key, so a lost device can be replaced but not read.'),
  ]));
  host.appendChild(devicesCard);

  const paint = async () => {
    devicesCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Devices'), hold());
    try {
      const answer = await request('GET', '/api/e2ee/devices');
      const rows = items(answer.devices || answer);
      devicesCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Devices'),
        ...(rows.length ? rows.map((device) => row({
          lead: el('span', { class: 'm-row__chevron' }, icon('lock', { size: 16 })),
          title: device.label || 'A device',
          sub: (device.createdAt ? 'registered ' + when(device.createdAt) : '') + (device.last_seen_at ? ' · seen ' + when(device.last_seen_at) : ''),
          side: el('button', {
            class: 'm-go m-go--quiet', type: 'button', 'aria-label': 'Revoke the device',
            onClick: async () => {
              if (!(await confirm({
                title: 'Revoke this device?',
                text: 'It loses its keys and can no longer read sealed messages.',
                confirmLabel: 'Revoke', danger: true,
              }))) return;
              try {
                await request('DELETE', '/api/e2ee/devices/' + encodeURIComponent(device.id));
                toast('The device is revoked');
                await paint();
              } catch (error) { failed(error); }
            },
          }, 'Revoke'),
        })) : [emptyState('lock', 'No devices', 'A device registers the first time it sends a sealed message.')]));
    } catch (error) {
      devicesCard.replaceChildren(el('div', { class: 'm-kicker' }, 'Devices'), failure(error, paint));
    }
  };
  await paint();
}

// -- appearance ---------------------------------------------------------------

function currentTheme() {
  try { return localStorage.getItem('trycord.theme') || 'trycord'; } catch { return 'trycord'; }
}

async function appearance(host) {
  const themeCard = cardOf('The theme', []);
  const motionCard = cardOf('Motion', []);
  const glassCard = cardOf('Surface style', []);
  host.append(themeCard, glassCard, motionCard);

  try {
    const themes = items(await Api.themes());
    const current = currentTheme();
    themeCard.replaceChildren(el('div', { class: 'm-kicker' }, 'The theme'),
      ...(themes.length ? themes.map((theme) => row({
        title: theme.name || theme.id,
        sub: theme.id === current ? 'In use' : (theme.description || ''),
        side: theme.id === current ? el('span', { class: 'm-row__note' }, 'On') : el('button', {
          class: 'm-go m-go--quiet', type: 'button',
          onClick: () => {
            try {
              localStorage.setItem('trycord.theme', theme.id);
              document.documentElement.setAttribute('data-theme', theme.id);
              toast('The theme is on');
              host.replaceChildren();
              return appearance(host);
            } catch { toast('This device will not keep the choice.', { type: 'danger' }); }
          },
        }, 'Use'),
      })) : [emptyState('palette', 'No themes offered', 'The instance offers none, so the default stays.')]));
  } catch (error) {
    themeCard.replaceChildren(el('div', { class: 'm-kicker' }, 'The theme'), failure(error, () => { host.replaceChildren(); return appearance(host); }));
  }

  const surfaceOptions = [
    ['solid', 'Solid', 'Opaque panels.'],
    ['frosted', 'Frosted glass', 'A soft tint with 14% transparency. The default.'],
    ['custom', 'Custom glass', 'Set how much of the background shows through.'],
  ];
  const transparency = el('input', { id: 'm-glass-transparency', type: 'range', min: 0, max: MAX_GLASS_TRANSPARENCY, step: 1 });
  const value = el('output', { for: 'm-glass-transparency' });
  const custom = el('div', { class: 'm-surface-transparency' },
    el('div', {}, el('label', { for: 'm-glass-transparency' }, 'Transparency'), value), transparency);
  function paintTransparency(prefs) {
    custom.hidden = prefs.surface !== 'custom';
    transparency.value = String(prefs.glassTransparency);
    transparency.setAttribute('aria-valuetext', prefs.glassTransparency + '% transparent');
    value.textContent = prefs.glassTransparency + '%';
  }
  transparency.addEventListener('input', () => paintTransparency(rememberGlassTransparency(Number(transparency.value))));
  const themes = el('fieldset', { class: 'm-surface-options' },
    el('legend', {}, 'Panel material'),
    surfaceOptions.map(([id, name, note]) => el('label', { class: 'm-surface-option' },
      el('input', { type: 'radio', name: 'mobile-surface', value: id, checked: readPrefs().surface === id,
        'aria-label': name, onChange: () => paintTransparency(rememberSurface(id)) }),
      el('span', {}, el('strong', {}, name), el('small', {}, note)))));
  paintTransparency(readPrefs());
  glassCard.append(themes, custom, el('p', { class: 'm-settings-mode-note' },
    'Readability and data-saving preferences can make glass surfaces solid.'));

  let motion = '';
  try { motion = localStorage.getItem('trycord.motion') || ''; } catch { /* session-only */ }
  const reduced = motion === 'reduced';
  motionCard.appendChild(row({
    title: reduced ? 'Reduced — transitions are cut' : 'Full — the interface moves',
    side: el('button', {
      class: 'm-go' + (reduced ? '' : ' m-go--quiet'), type: 'button',
      onClick: () => {
        try {
          localStorage.setItem('trycord.motion', reduced ? '' : 'reduced');
          document.documentElement.setAttribute('data-motion', reduced ? '' : 'reduced');
          toast(reduced ? 'Motion is back' : 'Motion is reduced');
          host.replaceChildren();
          return appearance(host);
        } catch { toast('This device will not keep the choice.', { type: 'danger' }); }
      },
    }, reduced ? 'Restore' : 'Reduce'),
  }));

  const prefs = readPrefs();
  host.appendChild(cardOf('The phone\'s own choices', [
    fact('Density', describeValue(prefs.density)),
    row({
      title: 'Reset the phone\'s stored choices', chevron: true,
      onClick: async () => {
        if (!(await confirm({ title: 'Reset the stored choices?', text: 'Tabs and density go back to what a new device would see.', confirmLabel: 'Reset' }))) return;
        resetPrefs();
        toast('Reset');
      },
    }),
  ]));
}

// -- language -----------------------------------------------------------------

async function language(host) {
  const card = cardOf('The words', []);
  host.appendChild(card);
  try {
    const [locales, preference] = await Promise.all([
      Api.localisationLocales(),
      Api.localisationPreference(),
    ]);
    const rows = items(locales.locales || locales);
    const current = preference && (preference.locale || preference.language);
    card.replaceChildren(el('div', { class: 'm-kicker' }, 'The words'),
      ...(rows.length ? rows.map((locale) => row({
        title: (locale.label || locale.name || locale.locale || locale.code || 'A language')
          + (locale.nativeName && locale.nativeName !== (locale.label || locale.name) ? ' · ' + locale.nativeName : ''),
        sub: locale.code === current ? 'In use' : (locale.code || ''),
        side: locale.code === current ? el('span', { class: 'm-row__note' }, 'On') : el('button', {
          class: 'm-go m-go--quiet', type: 'button',
          onClick: async () => {
            try {
              await Api.setLocalisationPreference({ locale: locale.code });
              toast('The words are set');
              host.replaceChildren();
              await language(host);
            } catch (error) { failed(error); }
          },
        }, 'Use'),
      })) : [emptyState('globe', 'One language', 'This instance serves its own words only.')]));
  } catch (error) {
    card.replaceChildren(failure(error, () => { host.replaceChildren(); return language(host); }));
  }
}

// -- backend / updates --------------------------------------------------------

async function backend(host) {
  host.appendChild(hold());
  try {
    const [instance, status] = await Promise.all([
      Api.instance(),
      Api.instanceSettingsStatus().catch(() => null),
    ]);
    clear(host);
    host.appendChild(cardOf('The instance', [
      fact('Name', instance.name),
      fact('Version', instance.version),
      fact('Address', instance.instanceId || ''),
      fact('Description', instance.description || '—'),
      instance.supportUrl ? fact('Support', instance.supportUrl) : null,
    ]));
    if (status) {
      host.appendChild(cardOf('What is forced by the deployment', [
        fact('Environment authority', status.envAuthority ? 'Some values are set by the deployment' : 'Everything is saved here'),
      ]));
    }
    host.appendChild(row({
      title: 'Open the public site', lead: el('span', { class: 'm-row__chevron' }, icon('external', { size: 16 })), chevron: true,
      onClick: () => { window.open(location.origin, '_blank', 'noopener,noreferrer'); },
    }));
  } catch (error) {
    clear(host);
    host.appendChild(failure(error, () => { host.replaceChildren(); return backend(host); }));
  }
}

async function updates(host) {
  host.appendChild(hold());
  try {
    const instance = await Api.instance();
    clear(host);
    host.appendChild(cardOf('The build', [
      fact('Version', instance.version),
      fact('Instance', instance.name),
    ]));
    host.appendChild(el('p', { class: 'm-sheet__note' },
      'Trycord is self-hosted: updates are carried by whoever runs this instance, not by an app store. This page says what is running, so a question to the operators can name it.'));
  } catch (error) {
    clear(host);
    host.appendChild(failure(error, () => { host.replaceChildren(); return updates(host); }));
  }
}

const SECTIONS = {
  'settings.security': security,
  'settings.privacy': privacy,
  'settings.notifications': notifications,
  'settings.encryption': encryption,
  'settings.appearance': appearance,
  'settings.language': language,
  'settings.backend': backend,
  'settings.updates': updates,
};

function appearanceSettingsView() {
  const hint = 'When off, Settings shows everyday sections. Search still finds every section.';
  const toggle = el('input', { class: 'm-settings__check', type: 'checkbox', role: 'switch',
    'aria-label': 'Advanced settings', 'aria-describedby': 'm-settings-view-hint' });
  const sync = () => { toggle.checked = readSettingsPresentation() === 'advanced'; };
  toggle.addEventListener('change', () => {
    changeSettingsPresentation(toggle.checked ? 'advanced' : 'basic');
    sync();
  });
  sync();
  return {
    node: cardOf('Settings view', [el('label', { class: 'm-surface-option' }, toggle,
      el('span', {}, el('strong', {}, 'Advanced settings'), el('small', { id: 'm-settings-view-hint' }, hint)))]),
    watch: () => { sync(); return watchSettingsPresentation(sync); },
  };
}

export function renderSettings(ctx) {
  const home = ctx.page.id === 'settings';
  const screen = home ? settingsHome() : consoleScreen(ctx.page.id, SECTIONS, ctx);
  const view = ctx.page.id === 'settings.appearance' ? appearanceSettingsView() : null;
  const [title, glyph, summary] = DETAILS.get(ctx.page.id)
    || ['Settings', 'settings', 'Manage your account, preferences and this installation.'];
  const header = el('header', { class: 'm-settings__intro' },
    el('button', { type: 'button', class: 'm-settings__back',
      onClick: () => navigate(path(home ? '/you' : '/settings')) },
      icon('arrow-left', { size: 16 }), home ? 'You' : 'All settings'),
    el('div', { class: 'm-settings__heading' },
      el('span', { class: 'm-settings__glyph' }, icon(glyph, { size: 20 })),
      el('div', {}, el('h1', {}, title), el('p', {}, summary))),
  );
  const node = el('div', { class: 'm-settings m-stack' }, header, view?.node, screen.node);
  if (!view) return { ...screen, door: '/you', head: { title: 'Settings' }, node };
  let stop = () => {};
  return {
    ...screen, door: '/you', head: { title: 'Settings' }, node,
    onMount() { stop(); stop = view.watch(); return screen.onMount?.(); },
    cleanup() { stop(); screen.cleanup?.(); },
  };
}
