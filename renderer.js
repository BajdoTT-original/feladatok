/* Feladatok – felület */
'use strict';

// ---------- böngészős teszt-mód (Electron nélkül) ----------
if (!window.api) {
  const KEY = 'feladatok-dev';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  window.api = {
    load: async () => { const d = read(); return { tasks: d.tasks || [], settings: d.settings || { reminders: { d1: true, h3: false, h1: true, m15: true }, closeToTray: true } }; },
    save: async tasks => { const d = read(); d.tasks = tasks; localStorage.setItem(KEY, JSON.stringify(d)); },
    saveSettings: async s => { const d = read(); d.settings = { ...(d.settings || {}), ...s }; localStorage.setItem(KEY, JSON.stringify(d)); return d.settings; },
    getAutostart: async () => false, setAutostart: async () => true,
    exportData: async () => false, spellCheck: async () => [], spellAdd: async () => true, importData: async () => null, openFolder: async () => {},
    onUpdated() {}, onFocusTask() {}, onQuickAdd() {}, onAlert() {},
  };
}

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CATS = [
  { id: 'fo', name: 'Fő feladat', empty: 'A nap legfontosabb dolga. Egy-kettő bőven elég.' },
  { id: 'napi', name: 'Napi feladat', empty: 'Rutin, apróságok, amiket ma le kell tudni.' },
  { id: 'kiosztott', name: 'Kiosztott munka', empty: 'Amit másnak adtál ki – írd mellé, kinek.' },
];
const CAT_COLOR = { fo: 'var(--fo)', napi: 'var(--napi)', kiosztott: 'var(--kio)' };
const MONTHS = ['JANUÁR', 'FEBRUÁR', 'MÁRCIUS', 'ÁPRILIS', 'MÁJUS', 'JÚNIUS', 'JÚLIUS', 'AUGUSZTUS', 'SZEPTEMBER', 'OKTÓBER', 'NOVEMBER', 'DECEMBER'];
const MON_SHORT = ['JAN', 'FEBR', 'MÁRC', 'ÁPR', 'MÁJ', 'JÚN', 'JÚL', 'AUG', 'SZEPT', 'OKT', 'NOV', 'DEC'];
const DAYS = ['VASÁRNAP', 'HÉTFŐ', 'KEDD', 'SZERDA', 'CSÜTÖRTÖK', 'PÉNTEK', 'SZOMBAT'];
const DAY_SHORT = ['V', 'H', 'K', 'SZE', 'CS', 'P', 'SZO'];

// ---------- dátum ----------
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseYmd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const dayDiff = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
const todayStr = () => ymd(new Date());
const nextMonday = s => { const d = parseYmd(s); const dow = d.getDay(); d.setDate(d.getDate() + ((8 - dow) % 7 || 7)); return ymd(d); };
const shortDate = s => { const d = parseYmd(s); return `${MON_SHORT[d.getMonth()]} ${d.getDate()}.`; };

function relLabel(s) {
  const n = dayDiff(todayStr(), s);
  if (n === 0) return 'MA'; if (n === 1) return 'HOLNAP'; if (n === 2) return 'HOLNAPUTÁN'; if (n === -1) return 'TEGNAP';
  return null;
}

// ---------- állapot ----------
const S = {
  tasks: [], settings: {}, today: todayStr(), view: todayStr(),
  draftCat: 'fo', calMonth: null, editId: null, dragId: null,
};

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function rollover() {
  const today = todayStr();
  let changed = false;
  for (const t of S.tasks) {
    if (!t.done && t.date < today) {
      t.rolledDays = (t.rolledDays || 0) + dayDiff(t.date, today);
      t.origDate = t.origDate || t.date;
      t.date = today; changed = true;
    }
  }
  return changed;
}

let saveTimer = null;
function persist() {
  rollover();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => window.api.save(S.tasks), 120);
}

// ---------- határidő ----------
function dueOf(t) {
  if (!t.deadlineDate) return null;
  const [h, m] = (t.deadlineTime || '23:59').split(':').map(Number);
  const d = parseYmd(t.deadlineDate); d.setHours(h, m, t.deadlineTime ? 0 : 59, 0); return d;
}
function leftText(ms) {
  const min = Math.round(Math.abs(ms) / 60000);
  if (min < 60) return `${Math.max(1, min)} P`;
  if (min < 24 * 60) { const h = Math.floor(min / 60), m = min % 60; return m && h < 6 ? `${h} Ó ${m} P` : `${h} Ó`; }
  return `${Math.round(min / 1440)} NAP`;
}
function deadlineState(t) {
  const due = dueOf(t); if (!due) return null;
  const rel = relLabel(t.deadlineDate);
  const dateTxt = (rel || shortDate(t.deadlineDate)) + (t.deadlineTime ? ' ' + t.deadlineTime : '');
  if (t.done) return { cls: 'dl-done', text: '⚑ ' + dateTxt, level: 0 };
  const left = due - Date.now();
  if (left < 0) return { cls: 'dl-over', text: `⛔ LEJÁRT · ${leftText(left)}`, level: 3, short: 'LEJÁRT' };
  if (left < 24 * 3600e3) return { cls: 'dl-hot', text: `⏰ ${dateTxt} · ${leftText(left)}`, level: 2, short: leftText(left) };
  if (left < 72 * 3600e3) return { cls: 'dl-warn', text: `⚑ ${dateTxt}`, level: 1, short: rel || shortDate(t.deadlineDate) };
  return { cls: 'dl-ok', text: `⚑ ${dateTxt}`, level: 0 };
}

// ---------- toast ----------
function toast(msg, { type = '', title = '', undo = null, ms = 3800 } = {}) {
  const el = document.createElement('div');
  el.className = 'toast ' + type;
  el.innerHTML = `<div>${title ? `<b>${esc(title)}</b>` : ''}${esc(msg).replace(/\n/g, '<br>')}</div>${undo ? '<button class="t-undo">VISSZA</button>' : ''}`;
  $('#toasts').appendChild(el);
  const kill = () => { el.classList.add('out'); setTimeout(() => el.remove(), 220); };
  if (undo) el.querySelector('.t-undo').onclick = () => { undo(); kill(); };
  setTimeout(kill, ms);
}
function shake(el) { el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake'); }

// ---------- műveletek ----------
function getTask(id) { return S.tasks.find(t => t.id === id); }

function addTask({ title, cat, date, deadlineDate, deadlineTime, assignee, note }) {
  title = capFirst((title || '').trim().replace(/\s{2,}/g, ' '));
  if (!title) return null;
  const today = todayStr();
  let d = date || S.view;
  if (d < today) { d = today; toast('Múltbeli napra nem tehetsz új feladatot, mára került.', { type: 'warn' }); }
  const order = Math.max(0, ...S.tasks.filter(t => t.date === d && t.cat === cat).map(t => t.order || 0)) + 1;
  const t = { id: uid(), title, cat, date: d, deadlineDate: deadlineDate || null, deadlineTime: deadlineDate ? (deadlineTime || null) : null,
    assignee: cat === 'kiosztott' ? (assignee || '').trim() : '', note: note || '', done: false, doneAt: null, createdAt: Date.now(), order, rolledDays: 0 };
  S.tasks.push(t); persist(); return t;
}

function toggleDone(id) {
  const t = getTask(id); if (!t) return;
  t.done = !t.done; t.doneAt = t.done ? Date.now() : null;
  if (!t.done && t.date < todayStr()) toast('Visszanyitva – mivel nincs kész, átkerült mára.', { type: 'warn' });
  persist(); render();
}

function deleteTask(id) {
  const i = S.tasks.findIndex(t => t.id === id); if (i < 0) return;
  const [t] = S.tasks.splice(i, 1);
  persist(); render();
  toast(`„${t.title}” törölve.`, { undo: () => { S.tasks.splice(i, 0, t); persist(); render(); } });
}

function moveTask(id, date, { cat = null, quiet = false } = {}) {
  const t = getTask(id); if (!t) return false;
  if (!t.done && date < todayStr()) { if (!quiet) toast('Befejezetlen feladatot nem tehetsz múltbeli napra.', { type: 'err' }); return false; }
  const from = t.date;
  t.date = date; if (cat) t.cat = cat;
  if (from !== date) t.order = Math.max(0, ...S.tasks.filter(x => x.date === date && x.cat === t.cat && x.id !== t.id).map(x => x.order || 0)) + 1;
  persist();
  if (!quiet && from !== date) toast(`„${t.title}” → ${relLabel(date) || shortDate(date)}`, { undo: () => { t.date = from; persist(); render(); } });
  return true;
}

// ---------- render: fejléc ----------
function renderHead() {
  const d = parseYmd(S.view);
  $('#dNum').textContent = d.getDate();
  $('#dMonth').textContent = MONTHS[d.getMonth()] + (d.getFullYear() !== new Date().getFullYear() ? ' ' + d.getFullYear() : '');
  $('#dWeek').textContent = DAYS[d.getDay()];
  const n = dayDiff(todayStr(), S.view);
  const tag = $('#relTag');
  tag.textContent = relLabel(S.view) || (n > 0 ? `+${n} NAP` : `${n} NAP`);
  tag.className = 'rel-tag mono' + (n > 0 ? ' future' : n < 0 ? ' past' : '');
  $('#todayBtn').style.visibility = n === 0 ? 'hidden' : 'visible';
  $('#pastBanner').hidden = n >= 0;

  const day = S.tasks.filter(t => t.date === S.view);
  const done = day.filter(t => t.done).length;
  $('#progDone').textContent = done; $('#progAll').textContent = day.length;
  const sorted = CATS.flatMap(c => day.filter(t => t.cat === c.id).sort((a, b) => b.done - a.done));
  $('#progBar').innerHTML = sorted.map(t => `<i class="${t.done ? 'd' : ''}" style="color:${CAT_COLOR[t.cat]}"></i>`).join('');
}

function renderRadar() {
  const now = Date.now();
  const list = S.tasks.filter(t => !t.done && t.deadlineDate)
    .map(t => ({ t, st: deadlineState(t), due: dueOf(t) }))
    .filter(x => x.due - now < 72 * 3600e3)
    .sort((a, b) => a.due - b.due);
  $('#radar').hidden = !list.length;
  $('#radarList').innerHTML = list.map(({ t, st }) => {
    const cls = st.level === 3 ? 'over' : st.level === 2 ? 'hot' : 'warn';
    return `<button class="r-item ${cls}" data-focus="${t.id}" style="color:${CAT_COLOR[t.cat]}"><i></i><span class="r-when">${esc(st.short || '')}</span><span style="color:var(--text)">${esc(t.title)}</span></button>`;
  }).join('');
}

// ---------- render: tábla ----------
function cardHTML(t) {
  const st = deadlineState(t);
  const tags = [];
  if (st) tags.push(`<span class="tag ${st.cls}">${esc(st.text)}</span>`);
  if (t.cat === 'kiosztott' && t.assignee) tags.push(`<span class="tag who">→ ${esc(t.assignee.toUpperCase())}</span>`);
  if (t.rolledDays > 0 && !t.done) tags.push(`<span class="tag roll" title="Eredetileg: ${t.origDate || ''}">↻ ${t.rolledDays} NAPJA CSÚSZIK</span>`);
  if (t.note) tags.push(`<span class="tag note" title="${esc(t.note)}">≡ JEGYZET</span>`);
  return `<div class="card ${t.done ? 'done' : ''}" draggable="true" data-id="${t.id}">
    <button class="chk" data-act="toggle" title="${t.done ? 'Visszanyitás' : 'Kész – áthúzás'}"><svg width="14" height="14" viewBox="0 0 14 14"><path d="M2 7.5l3 3 7-7.5" fill="none" stroke="#000" stroke-width="2.6"/></svg></button>
    <div class="c-body"><div class="c-title">${esc(t.title)}</div><div class="c-meta">${tags.join('')}</div></div>
    <div class="c-actions">
      ${!t.done ? '<button data-act="tomorrow" title="Holnapra">→</button>' : ''}
      <button data-act="edit" title="Szerkesztés">✎</button>
      <button data-act="delete" class="del" title="Törlés">✕</button>
    </div></div>`;
}

function renderBoard() {
  const day = S.tasks.filter(t => t.date === S.view);
  $('#board').innerHTML = CATS.map(c => {
    const list = day.filter(t => t.cat === c.id);
    const open = list.filter(t => !t.done).sort((a, b) => (a.order || 0) - (b.order || 0));
    const done = list.filter(t => t.done).sort((a, b) => (a.doneAt || 0) - (b.doneAt || 0));
    const body = list.length
      ? open.map(cardHTML).join('') + (done.length ? `<div class="done-sep">KÉSZ · ${done.length}</div>` + done.map(cardHTML).join('') : '')
      : `<div class="empty"><b>NINCS ITT SEMMI</b>${esc(c.empty)}</div>`;
    return `<section class="col" data-cat="${c.id}">
      <div class="col-head"><span class="sq"></span><h2>${c.name}</h2>
        <span class="cnt mono"><b>${done.length}</b>/${list.length}</span>
        <button class="col-add" data-addcat="${c.id}" title="Új ${c.name.toLowerCase()}">+</button></div>
      <div class="col-body">${body}</div></section>`;
  }).join('');
}

function renderAssignees() {
  const names = [...new Set(S.tasks.map(t => t.assignee).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'hu'));
  $('#assigneeList').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
}

function render() {
  if (S.dragId) return;
  renderHead(); renderRadar(); renderBoard(); renderAssignees();
}


// ---------- magyar helyesírás ----------
const SPELL = [];
const IGNORED = new Set();
function attachSpell(input, bar) {
  const wrap = input.closest('.spell-wrap');
  const mirror = wrap ? wrap.querySelector('.spell-mirror') : null;
  const sp = { input, bar, mirror, issues: [], checkedText: '', seq: 0 };
  let timer = null;

  const visible = () => sp.issues.filter(i => !IGNORED.has(i.type + ':' + i.word.toLowerCase() + ':' + (i.after || '')));

  function paintMirror(plain) {
    if (!mirror) return;
    const text = input.value;
    if (plain || sp.checkedText !== text) { mirror.textContent = text; }
    else {
      let html = '', pos = 0;
      for (const i of visible()) {
        if (i.start < pos) continue;
        html += esc(text.slice(pos, i.start));
        if (i.type === 'comma') html += '<span class="sp-comma"></span>';
        else html += `<span class="${i.type === 'spell' ? 'sp-err' : 'sp-tip'}">${esc(text.slice(i.start, i.end))}</span>`;
        pos = i.end;
      }
      mirror.innerHTML = html + esc(text.slice(pos));
    }
    mirror.scrollLeft = input.scrollLeft;
  }

  function paintBar() {
    const list = visible();
    bar.hidden = !list.length;
    if (!list.length) { bar.innerHTML = ''; return; }
    const fixable = list.filter(i => i.sugg.length).length;
    bar.innerHTML = `<span class="sb-label mono" title="Magyar helyesírás">ÁBC</span>` + list.slice(0, 8).map(i => {
      const idx = sp.issues.indexOf(i);
      const x = `<button class="sb-x" data-ign="${idx}" title="Figyelmen kívül hagyás">✕</button>`;
      if (i.type === 'comma') return `<span class="sb-item tip"><button class="sb-fix" data-fix="${idx}" data-s="0" title="${esc(i.msg)}">${esc(i.before)}<b class="c">,</b> ${esc(i.after)}</button><i>vessző?</i>${x}</span>`;
      const sugg = i.sugg.length
        ? i.sugg.slice(0, i.type === 'spell' ? 3 : 1).map((g, k) => `<button class="sb-fix" data-fix="${idx}" data-s="${k}">${esc(g === ' ' ? '1 szóköz' : g)}</button>`).join('')
        : '<i>nincs javaslat</i>';
      const add = i.type === 'spell' ? `<button class="sb-add" data-add="${idx}" title="Hozzáadás a saját szótárhoz – többé nem jelzi">+ SZÓTÁR</button>` : '';
      const tip = i.type === 'tip' && i.msg ? ` title="${esc(i.msg)}"` : '';
      return `<span class="sb-item ${i.type === 'spell' ? 'err' : 'tip'}"${tip}><s>${esc(i.label || i.word)}</s><span class="arr">→</span>${sugg}${add}${x}</span>`;
    }).join('') + (fixable > 1 ? `<button class="sb-all" data-all="1" title="Alt+J">MIND JAVÍT · ${fixable}</button>` : '');
  }

  function paint() { paintMirror(false); paintBar(); }

  sp.run = (now) => {
    clearTimeout(timer);
    const go = async () => {
      const text = input.value; const my = ++sp.seq;
      if (!text.trim() || S.settings.spell?.enabled === false) { sp.issues = []; sp.checkedText = text; paint(); return; }
      let res = [];
      try { res = await window.api.spellCheck(text); } catch (_) {}
      if (my !== sp.seq || input.value !== text) return;
      sp.issues = res || []; sp.checkedText = text; paint();
    };
    if (now) go(); else timer = setTimeout(go, 260);
  };

  function replaceRange(start, end, repl) {
    const v = input.value;
    const caret = input.selectionStart;
    input.value = v.slice(0, start) + repl + v.slice(end);
    const delta = repl.length - (end - start);
    const c = caret >= end ? caret + delta : caret > start ? start + repl.length : caret;
    if (document.activeElement === input) input.setSelectionRange(c, c);
    return delta;
  }
  sp.apply = (idx, k = 0) => {
    const i = sp.issues[idx];
    if (!i || sp.checkedText !== input.value) { sp.run(true); return; }
    replaceRange(i.start, i.end, i.sugg[k]);
    sp.checkedText = null; paintMirror(true); sp.run(true);
    input.dispatchEvent(new Event('spell-fixed'));
  };
  sp.fixAll = () => {
    if (sp.checkedText !== input.value) { sp.run(true); return; }
    const list = visible().filter(i => i.sugg.length).sort((a, b) => b.start - a.start);
    if (!list.length) return;
    list.forEach(i => replaceRange(i.start, i.end, i.sugg[0]));
    sp.checkedText = null; paintMirror(true); sp.run(true);
    toast(`${list.length} javítás kész.`);
  };

  input.addEventListener('input', () => { sp.checkedText = null; paintMirror(true); sp.run(false); });
  ['scroll', 'keyup', 'click', 'select', 'focus'].forEach(ev => input.addEventListener(ev, () => { if (mirror) mirror.scrollLeft = input.scrollLeft; }));
  bar.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); }); // a fókusz maradjon a mezőben
  bar.addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.fix != null) sp.apply(+b.dataset.fix, +b.dataset.s);
    else if (b.dataset.all) sp.fixAll();
    else if (b.dataset.ign != null) { const i = sp.issues[+b.dataset.ign]; IGNORED.add(i.type + ':' + i.word.toLowerCase() + ':' + (i.after || '')); paint(); SPELL.forEach(o => o !== sp && o.repaint()); }
    else if (b.dataset.add != null) {
      const i = sp.issues[+b.dataset.add];
      await window.api.spellAdd(i.word);
      (S.settings.userWords = S.settings.userWords || []).push(i.word);
      toast(`„${i.word}” bekerült a saját szótárba.`);
      SPELL.forEach(o => o.run(true));
    }
  });
  sp.repaint = paint;
  SPELL.push(sp);
  return sp;
}
const capFirst = t => (S.settings.autoCap !== false && t && t[0] !== t[0].toUpperCase()) ? t[0].toUpperCase() + t.slice(1) : t;

const spNew = attachSpell($('#newTitle'), $('#newSpellBar'));
const spETitle = attachSpell($('#eTitle'), $('#eTitleSpell'));
const spENote = attachSpell($('#eNote'), $('#eNoteSpell'));

// ---------- composer ----------
function setDraftCat(cat) {
  S.draftCat = cat;
  $$('#catSeg button').forEach(b => b.classList.toggle('on', b.dataset.cat === cat));
  $('#newAssignee').hidden = cat !== 'kiosztott';
  $('#composer').className = 'composer cat-' + cat;
}
function submitComposer() {
  const title = $('#newTitle').value;
  if (!title.trim()) { shake($('#composer')); $('#newTitle').focus(); return; }
  const t = addTask({ title, cat: S.draftCat, date: S.view, deadlineDate: $('#newDlDate').value || null, deadlineTime: $('#newDlTime').value || null, assignee: $('#newAssignee').value });
  $('#newTitle').value = ''; $('#newDlDate').value = ''; $('#newDlTime').value = ''; $('#newAssignee').value = '';
  spNew.run(true);
  if (t && t.date !== S.view) S.view = t.date;
  render();
  if (t) { const el = document.querySelector(`.card[data-id="${t.id}"]`); el?.scrollIntoView({ block: 'nearest' }); }
  $('#newTitle').focus();
}
function focusComposer(cat) { if (cat) setDraftCat(cat); closeAll(); $('#newTitle').focus(); }

$('#catSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { setDraftCat(b.dataset.cat); $('#newTitle').focus(); } });
$('#newTitle').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitComposer(); } });
$('#newAssignee').addEventListener('keydown', e => { if (e.key === 'Enter') submitComposer(); });
$('#addBtn').addEventListener('click', submitComposer);
$$('[data-quick]').forEach(b => b.addEventListener('click', () => {
  const base = S.view < todayStr() ? todayStr() : (b.dataset.quick === '0' ? todayStr() : S.view);
  $('#newDlDate').value = addDays(b.dataset.quick === '0' ? todayStr() : base, +b.dataset.quick);
  $('#newTitle').focus();
}));
$('#dlClear').addEventListener('click', () => { $('#newDlDate').value = ''; $('#newDlTime').value = ''; });

// ---------- tábla események ----------
$('#board').addEventListener('click', e => {
  const add = e.target.closest('[data-addcat]'); if (add) { focusComposer(add.dataset.addcat); return; }
  const card = e.target.closest('.card'); if (!card) return;
  const id = card.dataset.id; const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'toggle') toggleDone(id);
  else if (act === 'edit') openEdit(id);
  else if (act === 'delete') deleteTask(id);
  else if (act === 'tomorrow') { const base = S.view < todayStr() ? todayStr() : S.view; if (moveTask(id, addDays(base, 1))) render(); }
});
$('#board').addEventListener('dblclick', e => { const card = e.target.closest('.card'); if (card && !e.target.closest('[data-act]')) openEdit(card.dataset.id); });

// ---------- drag & drop (tábla, heti sáv, nyilak, dokk) ----------
let dropLine = null;
function clearDropMarks() { $$('.drop-hot,.drop-on,.drop-bad').forEach(el => el.classList.remove('drop-hot', 'drop-on', 'drop-bad')); dropLine?.remove(); dropLine = null; }

document.addEventListener('dragstart', e => {
  const el = e.target.closest?.('.card'); if (!el) return;
  S.dragId = el.dataset.id;
  e.dataTransfer.setData('text/plain', el.dataset.id);
  e.dataTransfer.effectAllowed = 'move';
  requestAnimationFrame(() => el.classList.add('dragging'));
  if (el.classList.contains('card')) $('#dragDock').classList.add('show');
});
document.addEventListener('dragend', () => {
  S.dragId = null; clearDropMarks();
  $$('.dragging').forEach(el => el.classList.remove('dragging'));
  $('#dragDock').classList.remove('show');
  render();
});

function dayTargetDate(el) {
  if (el.id === 'prevDay') return addDays(S.view, -1);
  if (el.id === 'nextDay') return addDays(S.view < todayStr() ? todayStr() : S.view, 1);
  return el.dataset.date;
}

document.addEventListener('dragover', e => {
  if (!S.dragId) return;
  const t = getTask(S.dragId); if (!t) return;
  // napcélok: heti sáv, nyilak, naptár cellák
  const dayEl = e.target.closest('.drop-target');
  const dock = e.target.closest('.dock-zone');
  const col = e.target.closest('.col');
  clearDropMarks();
  if (dock) { e.preventDefault(); dock.classList.add('drop-hot'); return; }
  if (dayEl) {
    e.preventDefault();
    const ds = dayTargetDate(dayEl);
    dayEl.classList.add(!t.done && ds < todayStr() ? 'drop-bad' : 'drop-hot');
    e.dataTransfer.dropEffect = !t.done && ds < todayStr() ? 'none' : 'move';
    return;
  }
  if (col) {
    e.preventDefault();
    col.classList.add('drop-on');
    const bodyEl = col.querySelector('.col-body');
    const cards = [...bodyEl.querySelectorAll('.card:not(.done):not(.dragging)')];
    const before = cards.find(c => e.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2);
    dropLine = document.createElement('div'); dropLine.className = 'drop-line';
    if (before) bodyEl.insertBefore(dropLine, before);
    else { const sep = bodyEl.querySelector('.done-sep,.card.done,.empty'); sep ? bodyEl.insertBefore(dropLine, sep) : bodyEl.appendChild(dropLine); }
  }
});

document.addEventListener('drop', e => {
  if (!S.dragId) return;
  e.preventDefault();
  const id = S.dragId; const t = getTask(id); if (!t) return;
  const dock = e.target.closest('.dock-zone');
  const dayEl = e.target.closest('.drop-target');
  const col = e.target.closest('.col');
  if (dock) {
    const base = S.view < todayStr() ? todayStr() : S.view;
    if (dock.dataset.dock === 'trash') { S.dragId = null; deleteTask(id); return; }
    if (dock.dataset.dock === 'tomorrow') moveTask(id, addDays(base, 1));
    if (dock.dataset.dock === 'nextweek') moveTask(id, nextMonday(base));
  } else if (dayEl) {
    const ok = moveTask(id, dayTargetDate(dayEl));
    if (!ok) shake(dayEl);
  } else if (col && dropLine) {
    const cat = col.dataset.cat;
    const bodyEl = col.querySelector('.col-body');
    const ids = [...bodyEl.children].filter(el => el === dropLine || (el.classList.contains('card') && !el.classList.contains('done'))).map(el => el === dropLine ? '__DROP__' : el.dataset.id).filter(x => x !== id);
    const catChanged = t.cat !== cat;
    t.cat = cat;
    if (t.done && catChanged) { /* kész feladat csak kategóriát vált */ }
    ids.forEach((x, i) => { const tt = x === '__DROP__' ? t : getTask(x); if (tt) tt.order = i + 1; });
    persist();
  }
});

// ---------- fejléc gombok ----------
function go(ds) { S.view = ds; render(); }
$('#prevDay').addEventListener('click', () => go(addDays(S.view, -1)));
$('#nextDay').addEventListener('click', () => go(addDays(S.view, 1)));
$('#todayBtn').addEventListener('click', () => go(todayStr()));
$('#dateBig').addEventListener('click', () => { const j = $('#jumpDate'); j.value = S.view; try { j.showPicker(); } catch (_) { j.focus(); } });
$('#jumpDate').addEventListener('change', e => { if (e.target.value) go(e.target.value); });
$('#radarList').addEventListener('click', e => { const b = e.target.closest('[data-focus]'); if (b) focusTask(b.dataset.focus); });

function focusTask(id) {
  const t = getTask(id); if (!t) return;
  closeAll(); S.view = t.date; render();
  const el = document.querySelector(`.card[data-id="${id}"]`);
  if (el) { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 2600); }
}

// ---------- szerkesztés ----------
let editCat = 'fo';
function setEditCat(c) { editCat = c; $$('#eCatSeg button').forEach(b => b.classList.toggle('on', b.dataset.cat === c)); $('#eAssWrap').style.visibility = c === 'kiosztott' ? 'visible' : 'hidden'; }
function openEdit(id) {
  const t = getTask(id); if (!t) return;
  S.editId = id;
  $('#eTitle').value = t.title; setEditCat(t.cat);
  $('#eDate').value = t.date; $('#eAssignee').value = t.assignee || '';
  $('#eDlDate').value = t.deadlineDate || ''; $('#eDlTime').value = t.deadlineTime || '';
  $('#eNote').value = t.note || '';
  const created = new Date(t.createdAt || Date.now());
  $('#eInfo').innerHTML = [`LÉTREHOZVA: ${ymd(created)} ${pad(created.getHours())}:${pad(created.getMinutes())}`,
    t.origDate ? `EREDETI NAP: ${t.origDate}` : '', t.rolledDays ? `${t.rolledDays} NAPOT CSÚSZOTT` : '',
    t.done && t.doneAt ? `KÉSZ: ${ymd(new Date(t.doneAt))}` : ''].filter(Boolean).join(' · ');
  $('#editKicker').textContent = t.done ? 'FELADAT · KÉSZ' : 'FELADAT';
  $('#editOverlay').hidden = false;
  spETitle.run(true); spENote.run(true);
  setTimeout(() => $('#eTitle').focus(), 30);
}
function saveEdit() {
  const t = getTask(S.editId); if (!t) return;
  const title = capFirst($('#eTitle').value.trim().replace(/\s{2,}/g, ' ')); if (!title) { shake($('#eTitle')); return; }
  const date = $('#eDate').value || t.date;
  if (!t.done && date < todayStr()) { shake($('#eDate')); toast('Befejezetlen feladat nem lehet múltbeli napon.', { type: 'err' }); return; }
  t.title = title; t.cat = editCat; t.date = date;
  t.assignee = editCat === 'kiosztott' ? $('#eAssignee').value.trim() : '';
  t.deadlineDate = $('#eDlDate').value || null; t.deadlineTime = t.deadlineDate ? ($('#eDlTime').value || null) : null;
  t.note = $('#eNote').value;
  persist(); closeEdit(); render();
}
function closeEdit() { $('#editOverlay').hidden = true; S.editId = null; }
$('#eCatSeg').addEventListener('click', e => { const b = e.target.closest('button'); if (b) setEditCat(b.dataset.cat); });
$('#eSave').addEventListener('click', saveEdit);
$('#eCancel').addEventListener('click', closeEdit);
$('#editClose').addEventListener('click', closeEdit);
$('#eDelete').addEventListener('click', () => { const id = S.editId; closeEdit(); deleteTask(id); });
$('#editOverlay').addEventListener('click', e => { if (e.target.id === 'editOverlay') closeEdit(); });
$('#editOverlay').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.tagName !== 'TEXTAREA') saveEdit(); });

// ---------- beállítások ----------
async function openSettings() {
  const r = S.settings.reminders || {};
  $$('[data-rem]').forEach(i => { i.checked = !!r[i.dataset.rem]; });
  $('#sTray').checked = S.settings.closeToTray !== false;
  $('#sAuto').checked = await window.api.getAutostart();
  $('#sShowAuto').checked = S.settings.showOnAutostart !== false;
  $('#sSpell').checked = S.settings.spell?.enabled !== false;
  $('#sTips').checked = S.settings.spell?.tips !== false;
  $('#sCap').checked = S.settings.autoCap !== false;
  const uw = S.settings.userWords || [];
  $('#sWords').textContent = uw.length ? `Saját szótár (${uw.length}): ${uw.slice(-30).join(', ')}` : 'Saját szótár: üres – elírásnál a „+ SZÓTÁR” gombbal bővítheted.';
  $('#setOverlay').hidden = false;
}
async function saveSettings() {
  const reminders = {}; $$('[data-rem]').forEach(i => { reminders[i.dataset.rem] = i.checked; });
  S.settings = await window.api.saveSettings({ reminders, closeToTray: $('#sTray').checked, showOnAutostart: $('#sShowAuto').checked,
    spell: { enabled: $('#sSpell').checked, tips: $('#sTips').checked }, autoCap: $('#sCap').checked }) || S.settings;
  SPELL.forEach(o => o.run(true));
}
$('#setBtn').addEventListener('click', openSettings);
$('#setClose').addEventListener('click', () => { $('#setOverlay').hidden = true; });
$('#setOverlay').addEventListener('click', e => { if (e.target.id === 'setOverlay') $('#setOverlay').hidden = true; });
$$('[data-rem]').forEach(i => i.addEventListener('change', saveSettings));
['#sTray', '#sShowAuto', '#sSpell', '#sTips', '#sCap'].forEach(id => $(id).addEventListener('change', saveSettings));
$('#sAuto').addEventListener('change', e => { window.api.setAutostart(e.target.checked); toast(e.target.checked ? 'Mostantól a Windows-szal együtt indul.' : 'Nem indul automatikusan.'); });
$('#sExport').addEventListener('click', async () => { if (await window.api.exportData()) toast('Mentés kész.'); });
$('#sImport').addEventListener('click', async () => {
  const n = await window.api.importData();
  if (n === -1) toast('Ez nem Feladatok mentés.', { type: 'err' }); else if (n) toast(`${n} feladat betöltve (a meglévők megmaradtak).`);
});
$('#sFolder').addEventListener('click', () => window.api.openFolder());

// ---------- billentyűk ----------
function closeAll() { closeEdit(); $('#setOverlay').hidden = true; }
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('#editOverlay').hidden) closeEdit(); else if (!$('#setOverlay').hidden) $('#setOverlay').hidden = true; else document.activeElement?.blur(); return; }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') { e.preventDefault(); focusComposer(); return; }
  if (e.altKey && e.key.toLowerCase() === 'j') { e.preventDefault(); const f = document.activeElement; const sp = SPELL.find(x => x.input === f) || SPELL[0]; sp.fixAll(); return; }
  if (e.target.matches('input,textarea')) return;
  if (!$('#editOverlay').hidden || !$('#setOverlay').hidden) return;
  const k = e.key.toLowerCase();
  if (e.key === 'ArrowLeft') go(addDays(S.view, -1));
  else if (e.key === 'ArrowRight') go(addDays(S.view, 1));
  else if (k === 'm' || k === 't') go(todayStr());
  else if (k === 'n') { e.preventDefault(); focusComposer(); }
});

// ---------- óra, napváltás, frissítés ----------
function tickUI() {
  const now = new Date();
  $('#clock').textContent = `${pad(now.getHours())}:${pad(now.getMinutes())} · ${DAYS[now.getDay()]}`;
  const t = todayStr();
  if (t !== S.today) {
    if (S.view === S.today) S.view = t;
    S.today = t;
    if (rollover()) { window.api.save(S.tasks); toast('Új nap! A tegnap be nem fejezett feladatok átkerültek mára.', { title: 'Átvitel', type: 'warn', ms: 7000 }); }
    render();
  }
}
setInterval(tickUI, 10000);
setInterval(() => { if (!S.dragId && $('#editOverlay').hidden) { renderHead(); renderRadar(); renderBoard(); } }, 30000);

// ---------- main folyamat üzenetei ----------

window.api.onUpdated(d => { S.tasks = d.tasks; S.settings = d.settings || S.settings; render(); });
window.api.onFocusTask(id => focusTask(id));
window.api.onQuickAdd(() => focusComposer());
window.api.onAlert(a => toast(a.body, { title: a.title, type: 'warn', ms: 9000 }));


// ---------- frissítés ----------
let UPD = { status: 'idle' };
const stripHtml = h => String(h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
function paintUpdate() {
  const b = $('#updBanner');
  b.hidden = !(UPD.status === 'ready' && !UPD.dismissed);
  if (!b.hidden) { $('#updTxt').textContent = `ÚJ VERZIÓ KÉSZ · v${UPD.version}`; $('#updNotes').textContent = stripHtml(UPD.notes); }
  if (UPD.current) $('#sVer').textContent = 'v' + UPD.current;
  const txt = { idle: '', checking: 'Keresés…', latest: 'A legfrissebb verziót használod.', downloading: `Letöltés: v${UPD.version} · ${UPD.progress || 0}%`, ready: `v${UPD.version} letöltve – újraindításkor települ.`, error: 'Most nem érem el a frissítési szervert.' }[UPD.status] || '';
  $('#sUpd').textContent = txt;
}
if (window.api.onUpdateState) {
  window.api.onUpdateState(st => { const d = UPD.dismissed && st.status === 'ready' && st.version === UPD.version; UPD = { ...st, dismissed: d }; paintUpdate(); });
  window.api.getUpdate().then(st => { UPD = st; paintUpdate(); });
  $('#updNow').addEventListener('click', () => { $('#updTxt').textContent = 'TELEPÍTÉS…'; window.api.installUpdate(); });
  $('#updLater').addEventListener('click', () => { UPD.dismissed = true; paintUpdate(); toast('Rendben, a következő újraindításkor frissül.'); });
  $('#sCheck').addEventListener('click', () => { window.api.checkUpdate().then(ok => { if (!ok) toast('A frissítés csak a telepített appban működik.', { type: 'warn' }); }); });
  window.api.whatsNew().then(w => { if (w) toast(`v${w.from} → v${w.to}`, { title: 'Frissítve!', ms: 7000 }); });
}

// ---------- indulás ----------
(async () => {
  const d = await window.api.load();
  S.tasks = d.tasks || []; S.settings = d.settings || {};
  const before = JSON.stringify(S.tasks.map(t => t.date));
  if (rollover() || before !== JSON.stringify(S.tasks.map(t => t.date))) window.api.save(S.tasks);
  const rolled = S.tasks.filter(t => !t.done && t.date === todayStr() && t.rolledDays > 0);
  setDraftCat('fo');
  tickUI(); render();
  if (rolled.length) toast(`${rolled.length} befejezetlen feladat átkerült mára.`, { title: 'Átvitel', type: 'warn', ms: 6000 });
  if (location.search.includes('demo') && !S.tasks.length) seedDemo();
})();

function seedDemo() {
  const T = todayStr();
  const mk = (title, cat, date, extra = {}) => { const t = addTask({ title, cat, date: date < T ? T : date, ...extra }); Object.assign(t, extra.patch || {}); return t; };
  const now = new Date(); const in2h = new Date(now.getTime() + 2 * 3600e3);
  mk('Galaxy S26 Short szkript – 3 hook', 'fo', T, { deadlineDate: T, deadlineTime: `${pad(in2h.getHours())}:${pad(in2h.getMinutes())}` });
  mk('Monitor videó vágás – B-roll', 'fo', T, { deadlineDate: addDays(T, 2) });
  mk('Thumbnail – iPhone Duo', 'fo', T, { patch: { rolledDays: 2, origDate: addDays(T, -2) } });
  mk('Napi TikTok poszt 18:30', 'napi', T, { patch: { done: true, doneAt: Date.now() } });
  mk('Kommentek megválaszolása', 'napi', T);
  mk('Számlák ellenőrzése', 'napi', T, { deadlineDate: addDays(T, -1), patch: {} });
  mk('Stream háttér export', 'napi', T, { patch: { done: true, doneAt: Date.now() + 1 } });
  mk('Termékfotók a Zenbookról', 'kiosztott', T, { assignee: 'Peti', deadlineDate: addDays(T, 1), deadlineTime: '12:00' });
  mk('Media kit fordítás angolra', 'kiosztott', T, { assignee: 'Lili', deadlineDate: addDays(T, 6) });
  mk('RedMagic unboxing forgatás', 'fo', addDays(T, 1));
  mk('Heti videóterv', 'napi', addDays(T, 1));
  mk('A/B PC Short', 'fo', addDays(T, 3), { deadlineDate: addDays(T, 4) });
  mk('Banki ügyintézés', 'napi', addDays(T, 5));
  mk('Vágókép keresés', 'kiosztott', addDays(T, 2), { assignee: 'Peti' });
  persist(); render();
}
