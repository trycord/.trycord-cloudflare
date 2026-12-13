// Community Memory: the facts a community decided to keep.
//
// Chat history moves on; an entry here is deliberately written down and
// revisioned. Any member may read it. Writing needs the server's MEMORIZE
// permission, so the controls are only drawn for somebody the server will
// actually obey.

import { el } from '../../../packages/dom.js';
import Api from '../../../packages/api.js';
import { icon } from '../../../packages/icons.js';
import { head, card, row, blank, fault, hold, fold, stamp } from '../../ui/page.js';
import { openDialog, confirmDialog, errorToast } from '../../ui/overlays.js';
import { can, isOwner } from '../../../packages/store.js';
import { reporter } from './parts.js';

function mayWrite(serverId) {
  return isOwner(serverId) || can(serverId, 'MEMORIZE') || can(serverId, 'MANAGE_SERVER');
}

export function memorySection(ctx) {
  const serverId = ctx.serverId;
  const report = reporter();
  const host = el('div', { class: 'fold' });
  let entries = [];

  const load = async () => {
    host.replaceChildren(hold('Reading the community memory'));
    try {
      const answer = await Api.communityMemory(serverId);
      entries = Array.isArray(answer) ? answer : (answer && answer.items) || [];
      paint();
    } catch (error) {
      host.replaceChildren(fold([fault(error, load)]));
    }
  };

  const form = (entry, done) => {
    const title = el('input', {
      class: 'input', type: 'text', maxlength: '255', value: entry ? entry.title : '',
      'aria-label': 'The title', placeholder: 'The fact worth keeping',
    });
    const body = el('textarea', {
      class: 'textarea', rows: '6', value: entry ? entry.body : '',
      'aria-label': 'The entry', placeholder: 'Write it so somebody arriving later can use it.',
    });
    const dialog = openDialog({
      title: entry ? 'Edit this entry' : 'Write something down',
      sub: 'Every change keeps the earlier words as a revision.',
      body: el('form', {
        class: 'fold',
        onSubmit: async (event) => {
          event.preventDefault();
          const cleanTitle = String(title.value || '').trim();
          const cleanBody = String(body.value || '').trim();
          if (!cleanTitle || !cleanBody) {
            errorToast({ message: 'An entry needs both a title and words. Write both before saving.' });
            return;
          }
          try {
            if (entry) await Api.updateCommunityMemory(serverId, entry.id, { title: cleanTitle, body: cleanBody });
            else await Api.createCommunityMemory(serverId, { title: cleanTitle, body: cleanBody });
            report.answered('The server answered: the entry was saved.');
            dialog.close();
            await done();
          } catch (error) {
            report.fail(error);
          }
        },
      },
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Title'), title),
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Entry'), body),
        el('div', { class: 'rowtools' },
          el('button', { class: 'btn btn--primary btn--sm', type: 'submit' },
            entry ? 'Save the revision' : 'Add the entry'))),
    });
    title.focus();
  };

  const openEntry = async (entry) => {
    let detail = entry;
    let revisions = [];
    const body = el('div', { class: 'fold fold--tight' });
    const paintDetail = () => {
      body.replaceChildren(
        el('p', { class: 'form-note' }, detail.body),
        el('p', { class: 'form-note' },
          (detail.authorName || 'a member')
          + (detail.updatedAt ? ' · updated ' + stamp(detail.updatedAt) : '')
          + (detail.revisionCount ? ' · ' + detail.revisionCount + ' revision(s)' : '')),
        el('p', { class: 'form-note' }, 'Earlier words'),
        ...(revisions.length
          ? revisions.map((revision) => row({
            title: revision.title,
            sub: 'Revision ' + revision.revision
              + (revision.createdAt ? ' · ' + stamp(revision.createdAt) : ''),
            body: el('span', { class: 'form-note' }, revision.body),
          }))
          : [el('p', { class: 'form-note' }, 'No earlier revisions are stored.')]),
      );
    };
    body.replaceChildren(hold('Reading the entry'));
    const dialog = openDialog({ title: detail.title, wide: true, body });
    try {
      detail = await Api.getCommunityMemory(serverId, entry.id);
      revisions = await Api.communityMemoryRevisions(serverId, entry.id);
      paintDetail();
    } catch (error) {
      body.replaceChildren(fault(error, () => { dialog.close(); openEntry(entry); }));
    }
  };

  const paint = () => {
    const list = el('div', { class: 'rowlist' });
    if (!entries.length) {
      list.appendChild(blank({
        glyph: 'book',
        title: 'Nothing written down yet',
        text: 'A memory entry keeps a fact this community decided was worth keeping.',
      }));
    } else {
      for (const entry of entries) {
        list.appendChild(row({
          lead: el('span', { class: 'role-dot' }, icon('book', { size: 15 })),
          title: entry.title,
          sub: (entry.authorName || 'a member')
            + (entry.updatedAt ? ' · ' + stamp(entry.updatedAt) : '')
            + (entry.revisionCount > 1 ? ' · ' + entry.revisionCount + ' revisions' : ''),
          side: mayWrite(serverId) ? el('span', { class: 'rowtools' },
            el('button', {
              class: 'btn btn--ghost btn--sm', type: 'button',
              'aria-label': 'Edit ' + entry.title,
              onClick: () => form(entry, load),
            }, icon('edit', { size: 14 })),
            el('button', {
              class: 'btn btn--danger btn--sm', type: 'button',
              'aria-label': 'Delete ' + entry.title,
              onClick: async () => {
                const yes = await confirmDialog({
                  title: 'Delete this entry?',
                  body: 'The entry goes away. Its earlier revisions go with it.',
                  confirmLabel: 'Delete',
                  danger: true,
                });
                if (!yes) return;
                try {
                  await Api.deleteCommunityMemory(serverId, entry.id);
                  report.answered('The server answered: the entry was deleted.');
                  await load();
                } catch (error) {
                  report.fail(error);
                }
              },
            }, icon('trash', { size: 14 }))) : null,
          onClick: () => openEntry(entry),
        }));
      }
    }

    host.replaceChildren(fold([
      head({
        kicker: 'Community',
        title: 'Memory',
        lede: 'The things this community wrote down so they would not be lost in chat.',
        actions: mayWrite(serverId) ? el('button', {
          class: 'btn btn--primary btn--sm', type: 'button',
          onClick: () => form(null, load),
        }, icon('plus', { size: 14 }), 'New entry') : null,
      }),
      report.node,
      card({ label: 'Entries', glyph: 'book', body: list, flush: true }),
    ]));
  };

  return { node: host, onMount: load };
}

export default { memorySection };
