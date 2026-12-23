// Shared native and hosted mobile/desktop operator workflow. The supplied API
// performs real permission checks; no editor exists until both capabilities
// and the administrative list have been returned successfully.
import { safeAnnouncementPath, ANNOUNCEMENT_CHANGED } from './announcement-banner.js';
function el(tag, attrs = {}, text) {
  const node = document.createElement(tag);
  for (const [key,value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value;
    else if (key === 'checked') node.checked = value;
    else node.setAttribute(key,value);
  }
  if (text !== undefined) node.textContent = text;
  return node;
}
function button(text, fn, danger = false) {
  const node = el('button', { type:'button', class: danger ? 'tc-announcement-action tc-announcement-danger' : 'tc-announcement-action' }, text);
  node.addEventListener('click', fn);
  return node;
}
function field(name,input) { const wrap = el('label',{class:'tc-announcement-field'}); wrap.append(el('span',{},name),input); return wrap; }
function expiryInput(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? new Date(date.valueOf() - date.getTimezoneOffset()*60_000).toISOString().slice(0,16) : '';
}

export async function mountAnnouncementManager(root, api, { onChange = () => {}, allowLegacy = false } = {}) {
  const shell = el('section',{class:'tc-announcement-manager','aria-label':'System announcements'});
  const header = el('div',{class:'tc-announcement-heading'});
  header.append(el('h2',{},'System-wide announcements'), el('p',{},'Post information, maintenance warnings or critical notices. Choose whether visitors can also see them at the top of the public homepage.'));
  const status = el('p',{role:'status',class:'tc-announcement-status'},'Checking publishing access…');
  const list = el('div',{class:'tc-announcement-list'});
  const editor = el('div',{class:'tc-announcement-editor'});
  shell.append(header,status,editor,list);
  root.append(shell);
  let rows = [], publicSupported = false, current = null, busy = false;
  function changed() { window.dispatchEvent(new Event(ANNOUNCEMENT_CHANGED)); onChange(); }
  function report(error) { status.textContent = String(error?.message || 'Announcement request failed.'); }
  async function load() {
    const result = await api.all();
    if (!Array.isArray(result)) throw new Error('The backend did not return an announcement list.');
    rows = result;
    renderList();
  }
  function renderList() {
    list.replaceChildren();
    if (!rows.length) { list.append(el('p',{},'No announcements yet.')); return; }
    for (const row of rows) {
      const card = el('article',{class:'tc-announcement-card'});
      const top = el('div',{class:'tc-announcement-card-top'});
      const expired = !!row.expiresAt && Date.parse(row.expiresAt) <= Date.now();
      top.append(el('strong',{},row.level === 'critical' ? 'Critical' : row.level === 'warning' ? 'Warning' : 'Information'),
        el('span',{},expired ? 'Expired' : row.active ? 'Live' : 'Retired'));
      card.append(top,el('p',{class:'tc-announcement-body'},row.body),el('p',{class:'tc-announcement-meta'},row.showOnHomepage ? 'App + public homepage' : 'Signed-in app only'));
      if (row.expiresAt) card.append(el('p',{class:'tc-announcement-meta'},'Expires: '+new Date(row.expiresAt).toLocaleString()));
      const controls = el('div',{class:'tc-announcement-controls'});
      const active = button(row.active ? 'Retire' : 'Reactivate',async()=>mutate(()=>api.update(row.id,{active:!row.active})));
      active.disabled = !row.active && expired;
      if (active.disabled) active.title = 'Edit the expired notice and change its expiry first.';
      controls.append(button('Edit',()=>compose(row)),active);
      controls.append(button('Delete',()=> {
        if (busy) return;
        const confirm = el('div',{class:'tc-announcement-confirm',role:'group','aria-label':'Confirm deletion'});
        const existing = card.querySelector('.tc-announcement-confirm');
        if (existing) { existing.remove(); return; }
        confirm.append(el('p',{},'Delete this announcement permanently from the entire instance?'),
          button('Cancel',()=>confirm.remove()),button('Delete permanently',()=>mutate(()=>api.remove(row.id)),true));
        card.append(confirm);
      },true));
      card.append(controls);list.append(card);
    }
  }
  async function mutate(fn) {
    if (busy) return;
    busy = true;
    shell.setAttribute('aria-busy','true');
    try { await fn(); await load(); changed(); status.textContent = 'Saved.'; }
    catch (error) { report(error); }
    finally { busy = false; shell.removeAttribute('aria-busy'); }
  }
  function compose(row = null) {
    if (busy) return;
    current = row;
    editor.replaceChildren();
    const form = el('form',{class:'tc-announcement-form'});
    const body = el('textarea',{rows:'4',maxlength:'500',required:'required'}); body.value = row?.body || '';
    const level = el('select');
    for (const [value,name] of [['info','Information'],['warning','Warning'],['critical','Critical']]) level.append(el('option',{value},name));
    level.value = row?.level || 'info';
    const href = el('input',{type:'text',maxlength:'512',placeholder:'/status'}); href.value = row?.linkHref || '';
    const label = el('input',{type:'text',maxlength:'64',placeholder:'Details'}); label.value = row?.linkLabel || '';
    const expiry = el('input',{type:'datetime-local'}); expiry.value = expiryInput(row?.expiresAt);
    const homepage = el('input',{type:'checkbox',checked:row?.showOnHomepage === true}); homepage.disabled = !publicSupported;
    const visibility = el('label',{class:'tc-announcement-audience'}); visibility.append(homepage,el('span',{},'Also show on the public homepage'));
    const controls = el('div',{class:'tc-announcement-controls'});
    const submit = el('button',{type:'submit',class:'tc-announcement-action tc-announcement-primary'},row ? 'Save changes' :'Publish announcement');
    controls.append(submit,button('Cancel',()=>{ current=null; editor.replaceChildren(newButton); }));
    form.append(el('h3',{},row ? 'Edit announcement' : 'New announcement'),field('Announcement text',body),field('Severity',level),
      field('Link path (optional)',href),field('Link label (optional)',label),field('Expires at (optional)',expiry),visibility,
      el('small',{},publicSupported ? 'Anyone visiting the website, including signed-out visitors, can read public notices.' : 'The public homepage needs an updated backend.'),controls);
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if (busy) return;
      const linkHref = href.value.trim() ? safeAnnouncementPath(href.value.trim()) : null;
      if (href.value.trim() && !linkHref) { status.textContent = 'Use a safe same-instance path, for example /status.'; return; }
      const expiresAt = expiry.value ? new Date(expiry.value).toISOString() : null;
      const data = { body:body.value.trim(),level:level.value,linkHref,linkLabel:linkHref ? label.value.trim() || null : null,expiresAt,
        ...(publicSupported ? {showOnHomepage:homepage.checked} : {}) };
      if (!data.body) return;
      submit.disabled = true;
      await mutate(async()=>{
        const saved = current ? await api.update(current.id,data) : await api.create(data);
        if (!saved?.id || (homepage.checked && saved.showOnHomepage !== true)) throw new Error('The backend did not confirm the requested announcement. Reload before retrying.');
        current = null;
        editor.replaceChildren(newButton);
      });
      submit.disabled = false;
    });
    editor.append(form);
    body.focus();
  }
  const newButton = button('New announcement',()=>compose());
  newButton.classList.add('tc-announcement-primary');
  try {
    await load();
    try { publicSupported = (await api.capabilities())?.showOnHomepage === true; } catch { /* old backend */ }
    if (publicSupported || allowLegacy) editor.append(newButton);
    else { list.replaceChildren(); throw new Error('The installed backend does not support this announcement manager. Update the backend first.'); }
    status.textContent = publicSupported ? 'Ready to publish.' : 'App publishing available; public homepage requires a backend update.';
  } catch (error) { report(error); }
}
