// Community moderation review: warnings, appeals, cases, audit, settings.
//
// The server already runs this; this surfaces it at community scope for the
// people who hold the grant. Every field is one the server sends. Reason +
// evidence are optional; server checks everything. Honest refusal + retry.

import { el } from '../../../packages/dom.js';
import Api from '../../../packages/api.js';
import { icon } from '../../../packages/icons.js';
import { card, row, blank, fault, hold, fold, stamp } from '../../ui/page.js';
import { openDialog, confirmDialog, errorToast } from '../../ui/overlays.js';

function words(value) {
  const text = String(value || '').toLowerCase().replace(/_/g, ' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Unknown';
}

function who(row, ...keys) {
  for (const key of keys) if (row && row[key]) return row[key];
  return 'Someone';
}

export function communityModerationReview({ serverId, report, canWork, canManage, reload }) {
  const host = el('div', { class: 'fold' });
  let view = 'warnings';
  let members = [];

  const memberName = (m) => m.nickname || m.display_name || m.displayName || m.username || 'Someone';
  const memberId = (m) => m.id || m.user_id || m.userId;

  const memberList = async () => {
    try {
      const page = await Api.serverMembers(serverId, { limit: 200 });
      members = (page && page.items) || [];
    } catch { members = []; }
  };

  const tabs = () => {
    const bar = el('div', { class: 'rowtools' });
    for (const [id, label] of [['warnings', 'Warnings'], ['appeals', 'Appeals'], ['cases', 'Cases'], ['audit', 'Audit']].concat(canManage() ? [['settings', 'Settings']] : [])) {
      bar.appendChild(el('button', {
        class: 'btn btn--ghost btn--sm', type: 'button',
        'aria-pressed': view === id ? 'true' : 'false',
        onClick: () => { view = id; paint(); },
      }, label));
    }
    return bar;
  };

  const loadWarnings = async () => {
    const list = el('div', { class: 'rowlist' });
    list.replaceChildren(hold('Reading warnings'));
    try {
      const rowsRaw = await Api.moderationWarnings(serverId, { active: '1' });
      const rows = Array.isArray(rowsRaw) ? rowsRaw : (rowsRaw && rowsRaw.items) || [];
      const active = rows.filter((w) => w.status === 'ACTIVE' || !w.status);
      list.replaceChildren(
        ...(active.length ? active.map((w) => row({
          lead: el('span', { class: 'role-dot' }, icon('alert', { size: 15 })),
          title: who(w, 'target_display', 'target_name', 'targetDisplay', 'targetName'),
          sub: (w.reason || 'No reason given')
            + (w.actor_name ? ' · by ' + w.actor_name : '')
            + (w.created_at ? ' · ' + stamp(w.created_at) : '')
            + (w.expires_at ? ' · until ' + stamp(w.expires_at) : ''),
          side: el('button', {
            class: 'btn btn--ghost btn--sm', type: 'button',
            'aria-label': 'Lift warning on ' + who(w, 'target_display', 'target_name'),
            onClick: async () => {
              const yes = await confirmDialog({ title: 'Lift this warning?', body: 'The warning no longer stands.', confirmLabel: 'Lift' });
              if (!yes) return;
              try { await Api.liftMemberWarning(serverId, w.id, ''); report.answered('Warning lifted.'); await paint(); }
              catch (error) { report.fail(error); }
            },
          }, 'Lift'),
        })) : [blank({ glyph: 'alert', title: 'No active warnings', text: 'A warning recorded against a member appears here.' })]),
        el('button', {
          class: 'btn btn--default btn--sm', type: 'button',
          onClick: () => warnDialog(),
        }, icon('plus', { size: 14 }), 'Warn a member'),
      );
    } catch (error) {
      list.replaceChildren(fault(error, loadWarnings));
    }
    return list;
  };

  const warnDialog = async () => {
    await memberList();
    const whoSel = el('select', { class: 'input', 'aria-label': 'Who to warn' },
      el('option', { value: '' }, 'Choose a member'), ...members.map((m) => el('option', { value: memberId(m) }, memberName(m))));
    const reason = el('textarea', { class: 'textarea', rows: '3', 'aria-label': 'Reason (optional)', placeholder: 'Optional reason' });
    const days = el('input', { class: 'input', type: 'number', min: '1', max: '365', 'aria-label': 'Days (optional)' });
    const yes = await confirmDialog({
      title: 'Warn a member',
      body: fold([
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Member'), whoSel),
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Reason (optional)'), reason),
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Days (optional)'), days),
      ]),
      confirmLabel: 'Warn',
    });
    if (!yes) return;
    if (!whoSel.value) { errorToast({ message: 'Choose a member.' }); return; }
    const body = { userId: whoSel.value, reason: String(reason.value || '').trim() };
    if (days.value) body.expiresInDays = Number(days.value);
    try { await Api.warnMember(serverId, body); report.answered('Warning recorded.'); await paint(); }
    catch (error) { report.fail(error); }
  };

  const loadAppeals = async () => {
    const list = el('div', { class: 'rowlist' });
    try {
      const rowsRaw = await Api.moderationAppeals(serverId);
      const rows = Array.isArray(rowsRaw) ? rowsRaw : (rowsRaw && rowsRaw.items) || [];
      list.replaceChildren(...(rows.length ? rows.map((a) => {
        const open = a.status === 'OPEN' || a.status === 'UNDER_REVIEW';
        return row({
          lead: el('span', { class: 'role-dot' }, icon('flag', { size: 15 })),
          title: 'Appeal: ' + words(a.actionType || a.action_type || a.targetType),
          sub: (a.userName || a.userDisplay || a.user_name || 'a member')
            + (a.reason ? ' · ' + a.reason : '')
            + (a.actionReason ? ' · ' + a.actionReason : '')
            + (a.createdAt ? ' · ' + stamp(a.createdAt) : ''),
          side: open ? el('span', { class: 'rowtools' },
            el('button', { class: 'btn btn--default btn--sm', type: 'button', onClick: () => decide(a, 'APPROVED') }, 'Uphold'),
            el('button', { class: 'btn btn--ghost btn--sm', type: 'button', onClick: () => decide(a, 'DENIED') }, 'Deny'),
            el('button', { class: 'btn btn--ghost btn--sm', type: 'button', onClick: () => addNote(a) }, 'Note'))
            : el('span', { class: 'chip chip--quiet' }, a.status === 'APPROVED' ? 'Uphold' : words(a.status)),
        });
      }) : [blank({ glyph: 'flag', title: 'No appeals', text: 'An appeal against a warning or enforcement in this community arrives here.' })]));
    } catch (error) { list.replaceChildren(fault(error, loadAppeals)); }
    return list;
  };

  const decide = async (a, decision) => {
    const note = el('textarea', { class: 'textarea', rows: '3', maxlength: '2000', 'aria-label': 'Reason (optional)', placeholder: 'Optional reason' });
    const yes = await confirmDialog({
      title: decision === 'APPROVED' ? 'Uphold this appeal?' : 'Deny this appeal?',
      body: el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Reason (optional)'), note),
      confirmLabel: decision === 'APPROVED' ? 'Uphold' : 'Deny',
      danger: decision !== 'APPROVED',
    });
    if (!yes) return;
    try {
      await Api.updateModerationAppeal(serverId, a.id, { decision, note: String(note.value || '').trim() || undefined });
      report.answered(decision === 'APPROVED' ? 'Appeal upheld.' : 'Appeal denied.');
      await paint();
    } catch (error) { report.fail(error); }
  };

  const addNote = async (a) => {
    const body = el('textarea', { class: 'textarea', rows: '3', maxlength: '2000', 'aria-label': 'Note' });
    const yes = await confirmDialog({ title: 'Add a note', body, confirmLabel: 'Add' });
    if (!yes || !String(body.value || '').trim()) return;
    try { await Api.addModerationAppealNote(serverId, a.id, String(body.value).trim()); await paint(); }
    catch (error) { report.fail(error); }
  };

  const loadCases = async () => {
    const list = el('div', { class: 'rowlist' });
    try {
      const rowsRaw = await Api.moderationCases(serverId, { limit: '50' });
      const rows = Array.isArray(rowsRaw) ? rowsRaw : (rowsRaw && rowsRaw.items) || [];
      list.replaceChildren(...(rows.length ? rows.map((c) => row({
        lead: el('span', { class: 'role-dot' }, icon('book', { size: 15 })),
        title: c.title || 'A case',
        sub: words(c.status) + (c.category ? ' · ' + words(c.category) : '') + (c.summary ? ' · ' + String(c.summary).slice(0, 120) : ''),
        side: el('span', { class: 'chip chip--quiet' }, words(c.status)),
        onClick: () => openCase(c),
      })) : [blank({ glyph: 'book', title: 'No cases', text: 'Cases from reports + enforcement in this community appear here.' })]));
    } catch (error) { list.replaceChildren(fault(error, loadCases)); }
    return list;
  };

  const openCase = async (c) => {
    try {
      const d = await Api.moderationCase(serverId, c.id);
      const notes = d.notes || [];
      const evidence = d.evidence || [];
      openDialog({
        title: d.title || 'Case',
        wide: true,
        body: fold([
          el('p', { class: 'form-note' }, words(d.status) + ' · ' + words(d.category) + ' · ' + words(d.severity)),
          d.summary ? el('p', { class: 'form-note' }, d.summary) : null,
          el('p', { class: 'form-note' }, 'Notes'),
          ...(notes.length ? notes.map((n) => row({ title: n.body, sub: (n.authorDisplay || n.authorName || 'a moderator') })) : [el('p', { class: 'form-note' }, 'No notes.')]),
          el('p', { class: 'form-note' }, 'Evidence'),
          ...(evidence.length ? evidence.map((e) => row({ title: e.content ? String(e.content).slice(0, 300) : (e.referenceId || 'Evidence'), sub: words(e.kind) })) : [el('p', { class: 'form-note' }, 'No evidence.')]),
        ]),
      });
    } catch (error) { report.fail(error); }
  };

  const loadAudit = async () => {
    const list = el('div', { class: 'rowlist' });
    try {
      const rowsRaw = await Api.moderationAudit(serverId, { limit: '100' });
      const rows = Array.isArray(rowsRaw) ? rowsRaw : (rowsRaw && rowsRaw.items) || [];
      list.replaceChildren(...(rows.length ? rows.slice(0, 100).map((a) => row({
        lead: el('span', { class: 'role-dot' }, icon('clock', { size: 15 })),
        title: a.action || 'An action',
        sub: (a.actor_name ? a.actor_name + ' · ' : '') + (a.target_name ? a.target_name + ' · ' : '')
          + (a.reason ? String(a.reason).slice(0, 120) + ' · ' : '') + stamp(a.created_at),
      })) : [blank({ glyph: 'clock', title: 'No audit entries', text: 'Everything that happens here is recorded.' })]));
    } catch (error) { list.replaceChildren(fault(error, loadAudit)); }
    return list;
  };

  const loadSettings = async () => {
    const list = el('div', { class: 'fold fold--tight' });
    if (!canManage()) return blank({ glyph: 'shield', title: 'Not for you', text: 'Moderation settings need a grant this account does not hold.' });
    let current = {};
    try { current = await Api.moderationSettings(serverId); } catch (error) { return fault(error, loadSettings); }
    const warningDays = el('input', { class: 'input', type: 'number', min: '1', max: '365', value: String(current.warningExpiryDays || 14), 'aria-label': 'Warning expiry in days' });
    const timeoutMinutes = el('input', { class: 'input', type: 'number', min: '1', max: '40320', value: String(current.defaultTimeoutMinutes || 60), 'aria-label': 'Default timeout minutes' });
    const notifyOnReport = el('input', { type: 'checkbox', checked: current.notifyOnReport === false ? null : 'checked', 'aria-label': 'Notify when a report arrives' });
    list.replaceChildren(
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Warning expiry (days, 1-365)'), warningDays),
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Default timeout (minutes, 1-40320)'), timeoutMinutes),
      el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Notify when a report arrives'), notifyOnReport),
      el('div', { class: 'rowtools' }, el('button', {
        class: 'btn btn--primary btn--sm', type: 'button',
        onClick: async () => {
          const body = {
            warningExpiryDays: Number(warningDays.value),
            defaultTimeoutMinutes: Number(timeoutMinutes.value),
            notifyOnReport: !!notifyOnReport.checked,
          };
          try { await Api.setModerationSettings(serverId, body); report.answered('Settings saved.'); await paint(); }
          catch (error) { report.fail(error); }
        },
      }, 'Save settings')),
    );
    return list;
  };

  const paint = async () => {
    host.replaceChildren(fold([tabs(), hold('Reading')]));
    const body = view === 'warnings' ? await loadWarnings()
      : view === 'appeals' ? await loadAppeals()
        : view === 'cases' ? await loadCases()
          : view === 'audit' ? await loadAudit() : await loadSettings();
    host.replaceChildren(fold([tabs(), body]));
  };

  return { node: host, load: paint };
}
