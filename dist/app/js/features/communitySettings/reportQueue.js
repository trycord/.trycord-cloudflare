// The community's own report queue.
//
// Members report messages, people and channels to the community, and the
// server freezes what was reported into a case. The platform console has a
// queue; this is the same work at community scope, where the moderators who
// know the place can read the report and decide it.
//
// Every field below is one the server sends and every action goes through the
// community moderation routes. A decision that fails is reported, never
// shown as done.

import { el } from '../../../packages/dom.js';
import Api from '../../../packages/api.js';
import { icon } from '../../../packages/icons.js';
import { card, row, blank, fault, hold, fold, facts, stamp } from '../../ui/page.js';
import { openDialog, confirmDialog, errorToast } from '../../ui/overlays.js';

const FILTERS = [
  { id: '', label: 'All' },
  { id: 'OPEN', label: 'Open' },
  { id: 'UNDER_REVIEW', label: 'In review' },
  { id: 'RESOLVED', label: 'Upheld' },
  { id: 'DISMISSED', label: 'Dismissed' },
];

const TARGETS = {
  user: 'A member', server: 'A community', message: 'A message',
  channel: 'A channel', dm: 'A conversation', attachment: 'An attachment',
};

function words(value) {
  const text = String(value || '').toLowerCase().replace(/_/g, ' ');
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Unknown';
}

function targetWord(type) {
  return TARGETS[type] || words(type);
}

function reportedBy(item) {
  return item.reporterDisplay || item.reporterName || 'a member';
}

export function reportQueue({ serverId, report, canWork }) {
  const host = el('div', { class: 'fold' });
  let items = [];
  let filter = '';
  let query = '';
  let summary = null;

  const load = async () => {
    if (!canWork()) {
      host.replaceChildren(blank({
        glyph: 'flag',
        title: 'No report queue here',
        text: 'Working the reports in this community takes a moderation permission this account does not hold.',
      }));
      return;
    }
    host.replaceChildren(hold('Reading the report queue'));
    try {
      const opts = { limit: '100' };
      if (filter) opts.status = filter;
      if (query) opts.q = query;
      const [answer, overview] = await Promise.all([
        Api.moderationReports(serverId, opts),
        Api.moderationOverview(serverId),
      ]);
      items = Array.isArray(answer) ? answer : (answer && answer.items) || [];
      summary = overview;
      paint();
    } catch (error) {
      host.replaceChildren(fault(error, load));
    }
  };

  const paint = () => {
    const list = el('div', { class: 'rowlist' });
    if (!items.length) {
      list.appendChild(blank({
        glyph: 'flag',
        title: filter || query ? 'Nothing matches' : 'No reports yet',
        text: 'A report filed in this community arrives here with what the reporter saw.',
      }));
    } else {
      for (const item of items) {
        list.appendChild(row({
          lead: el('span', { class: 'role-dot' }, icon('flag', { size: 15 })),
          title: item.reason || words(item.category),
          sub: targetWord(item.targetType) + ' · reported by ' + reportedBy(item)
            + (item.createdAt ? ' · ' + stamp(item.createdAt) : ''),
          side: el('span', { class: 'chip chip--quiet' }, words(item.status)),
          onClick: () => openReport(item.id),
        }));
      }
    }

    const search = el('input', {
      class: 'input', type: 'search', value: query,
      placeholder: 'Search reports', 'aria-label': 'Search reports',
    });
    search.addEventListener('change', () => {
      query = String(search.value || '').trim();
      load();
    });

    const chips = el('div', { class: 'rowtools' }, ...FILTERS.map((option) => el('button', {
      class: 'btn btn--ghost btn--sm', type: 'button',
      'aria-pressed': filter === option.id ? 'true' : 'false',
      onClick: () => { filter = option.id; load(); },
    }, option.label)));

    host.replaceChildren(fold([
      summary ? card({
        label: 'At a glance', glyph: 'activity',
        body: facts([
          { value: summary.openReports, label: 'Open reports' },
          { value: summary.openCases, label: 'Open cases' },
          { value: summary.openAppeals, label: 'Open appeals' },
          { value: summary.activeWarnings, label: 'Active warnings' },
        ]),
      }) : null,
      card({ label: 'Report queue', glyph: 'flag', body: fold([chips, search, list]) }),
    ]));
  };

  // The frozen view the server kept when the report was filed. The original
  // may have been edited or deleted since.
  const snapshotView = (snapshot) => {
    const body = el('div', { class: 'fold fold--tight' });
    if (snapshot && snapshot.title) {
      body.appendChild(el('p', { class: 'form-note' }, snapshot.title));
    }
    const frozen = (snapshot && snapshot.snapshot) || snapshot || {};
    for (const [key, label] of [
      ['content', 'What was said'], ['authorName', 'Author'],
      ['channelName', 'Channel'], ['filename', 'File'], ['createdAt', 'When'],
    ]) {
      if (frozen[key] !== undefined && frozen[key] !== null && frozen[key] !== '') {
        body.appendChild(el('p', { class: 'form-note' }, label + ': ' + String(frozen[key]).slice(0, 2000)));
      }
    }
    if (Array.isArray(frozen.attachments) && frozen.attachments.length) {
      body.appendChild(el('p', { class: 'form-note' },
        'Attachments: ' + frozen.attachments.map((a) => a.filename || a.id).join(', ')));
    }
    if (!body.childNodes.length) {
      body.appendChild(el('p', { class: 'form-note' }, 'No snapshot was stored with this report.'));
    }
    return body;
  };

  const addNote = async (id, done) => {
    const body = el('textarea', {
      class: 'textarea', rows: '3', maxlength: '2000',
      'aria-label': 'The note', placeholder: 'What the next moderator should know',
    });
    const yes = await confirmDialog({
      title: 'Add a note',
      body: el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Note'), body),
      confirmLabel: 'Add the note',
    });
    if (!yes) return;
    const clean = String(body.value || '').trim();
    if (!clean) {
      errorToast({ message: 'Write the note before adding it.' });
      body.focus();
      return;
    }
    try {
      await Api.addModerationReportNote(serverId, id, clean);
      report.answered('The server answered: the note was added to the case.');
      await done();
    } catch (error) {
      report.fail(error);
    }
  };

  const addEvidence = async (id, done) => {
    const body = el('textarea', {
      class: 'textarea', rows: '3', maxlength: '2000',
      'aria-label': 'The evidence (optional)', placeholder: 'What you saw, in your own words (optional)',
    });
    const imageRef = el('input', {
      class: 'input', type: 'text', maxlength: '64',
      'aria-label': 'Attachment id for image evidence (optional)',
      placeholder: 'Optional image/attachment id',
    });
    const yes = await confirmDialog({
      title: 'Add evidence',
      body: fold([
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Evidence (optional)'), body),
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Image / attachment id (optional)'), imageRef),
      ]),
      confirmLabel: 'Add the evidence',
    });
    if (!yes) return;
    const clean = String(body.value || '').trim();
    const reference = String(imageRef.value || '').trim();
    // Evidence itself is optional; confirming with nothing adds nothing rather
    // than blocking. Anything given - words, an image reference, or both - is
    // sent. An image reference needs no separate prose.
    if (!clean && !reference) return;
    try {
      await Api.addModerationReportEvidence(serverId, id, {
        kind: reference ? 'ATTACHMENT' : 'NOTE',
        ...(clean ? { content: clean } : {}),
        ...(reference ? { referenceId: reference } : {}),
      });
      report.answered('The server answered: the evidence was added to the case.');
      await done();
    } catch (error) {
      report.fail(error);
    }
  };

  const openReport = async (id) => {
    let detail;
    try {
      detail = await Api.moderationReport(serverId, id);
    } catch (error) {
      report.fail(error);
      return;
    }

    const notesBody = el('div', { class: 'fold fold--tight' });
    const evidenceBody = el('div', { class: 'fold fold--tight' });

    const paintRecord = () => {
      const caseRow = detail.case || null;
      const notes = (caseRow && caseRow.notes) || [];
      const evidence = (caseRow && caseRow.evidence) || [];
      notesBody.replaceChildren(
        ...(notes.length
          ? notes.map((note) => row({
            title: note.body,
            sub: (note.authorDisplay || note.authorName || 'a moderator')
              + (note.createdAt ? ' · ' + stamp(note.createdAt) : ''),
          }))
          : [el('p', { class: 'form-note' }, 'No notes on this case yet.')]),
        el('button', {
          class: 'btn btn--ghost btn--sm', type: 'button',
          onClick: () => addNote(detail.id, refresh),
        }, 'Add a note'),
      );
      evidenceBody.replaceChildren(
        ...(evidence.length
          ? evidence.map((entry) => row({
            title: entry.content ? String(entry.content).slice(0, 400) : (entry.referenceId || 'Evidence'),
            sub: words(entry.kind) + (entry.creatorName ? ' · ' + entry.creatorName : ''),
          }))
          : [el('p', { class: 'form-note' }, 'No evidence added yet.')]),
        el('button', {
          class: 'btn btn--ghost btn--sm', type: 'button',
          onClick: () => addEvidence(detail.id, refresh),
        }, 'Add evidence'),
      );
    };

    const refresh = async () => {
      try {
        detail = await Api.moderationReport(serverId, id);
        paintRecord();
        await load();
      } catch (error) {
        report.fail(error);
      }
    };

    const decide = async (status) => {
      let note = '';
      if (status === 'RESOLVED' || status === 'DISMISSED') {
        const reason = el('textarea', {
          class: 'textarea', rows: '3', maxlength: '2000',
          'aria-label': 'Reason (optional)',
          placeholder: 'Optional reason',
        });
        const yes = await confirmDialog({
          title: status === 'RESOLVED' ? 'Uphold this report?' : 'Dismiss this report?',
          body: fold([
            el('p', { class: 'form-note' },
              status === 'RESOLVED'
                ? 'The report is upheld and the case is closed. The reporter is told the outcome.'
                : 'The report is dismissed and the case is closed. The reporter is told the outcome.'),
            el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Reason (optional)'), reason),
          ]),
          confirmLabel: status === 'RESOLVED' ? 'Uphold' : 'Dismiss',
          danger: true,
        });
        if (!yes) return;
        note = String(reason.value || '').trim();
      } else {
        const yes = await confirmDialog({
          title: 'Investigate this report?',
          body: 'Its status becomes “in review” so the next moderator knows it is being worked.',
          confirmLabel: 'Investigate',
        });
        if (!yes) return;
      }
      try {
        await Api.updateModerationReport(serverId, id, { status, note: note || undefined });
        report.answered('The server answered: the report is now ' + words(status).toLowerCase() + '.');
        dialog.close();
        await load();
      } catch (error) {
        report.fail(error);
      }
    };

    const actions = el('div', { class: 'rowtools' });
    if (detail.status !== 'UNDER_REVIEW') {
      actions.appendChild(el('button', {
        class: 'btn btn--default btn--sm', type: 'button',
        onClick: () => decide('UNDER_REVIEW'),
      }, 'Investigate'));
    }
    if (detail.status !== 'RESOLVED') {
      actions.appendChild(el('button', {
        class: 'btn btn--default btn--sm', type: 'button',
        onClick: () => decide('RESOLVED'),
      }, 'Uphold'));
    }
    if (detail.status !== 'DISMISSED') {
      actions.appendChild(el('button', {
        class: 'btn btn--ghost btn--sm', type: 'button',
        onClick: () => decide('DISMISSED'),
      }, 'Dismiss'));
    }

    const caseRow = detail.case || null;
    paintRecord();
    const dialog = openDialog({
      title: 'Report: ' + (detail.reason || words(detail.category)),
      sub: targetWord(detail.targetType) + ' · reported by ' + reportedBy(detail)
        + (detail.createdAt ? ' · ' + stamp(detail.createdAt) : ''),
      wide: true,
      body: fold([
        facts([
          { value: words(detail.status), label: 'Status' },
          { value: words(detail.category), label: 'Category' },
          { value: words(detail.severity), label: 'Severity' },
          { value: words(detail.priority), label: 'Priority' },
        ]),
        el('div', { class: 'fold fold--tight' },
          el('p', { class: 'form-note' }, 'What the reporter wrote'),
          el('p', { class: 'form-note' }, detail.description || 'The reporter gave no further words.')),
        el('div', { class: 'fold fold--tight' },
          el('p', { class: 'form-note' }, 'What was reported'),
          snapshotView(detail.targetSnapshot)),
        caseRow ? el('div', { class: 'fold fold--tight' },
          el('p', { class: 'form-note' }, 'Case ' + words(caseRow.status)),
          notesBody, evidenceBody) : el('p', { class: 'form-note' }, 'This report has no case record yet.'),
        actions,
      ]),
    });
  };

  return { node: host, load };
}
