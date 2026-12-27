'use strict';

// ---------- ค่าคงที่และตัวช่วย ----------
const STORE = 'scoutcheck-v1';
const UNIFORM = [
  ['headwear', 'หมวก'], ['neckerchief', 'ผ้าผูกคอ'], ['shirt', 'เสื้อ'],
  ['belt', 'เข็มขัด'], ['bottoms', 'กางเกง / กระโปรง'], ['shoes', 'รองเท้า'],
];
const MODES = [['room', 'ห้อง'], ['patrol', 'หมู่'], ['troop', 'กอง']];
const fullUniform = () => Object.fromEntries(UNIFORM.map(([k]) => [k, true]));
const noUniform = () => Object.fromEntries(UNIFORM.map(([k]) => [k, false]));
const isFull = (u) => UNIFORM.every(([k]) => u[k]);

const $ = (selector, root = document) => root.querySelector(selector);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const icon = (name) => `<i data-lucide="${name}"></i>`;
const icons = () => window.lucide && lucide.createIcons();
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const personName = (p) => `${p.prefix || ''}${p.firstName} ${p.lastName || ''}`.trim();
const compare = (a, b) => a.localeCompare(b, 'th', { numeric: true });
const todayISO = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
const thaiDate = (v) => v ? new Intl.DateTimeFormat('th-TH', { dateStyle: 'long', timeZone: 'Asia/Bangkok' }).format(new Date(v)) : '-';

// ---------- ข้อมูล (เก็บใน localStorage) ----------
let storageBroken = false;
function loadData() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE));
    if (d && Array.isArray(d.rosters) && Array.isArray(d.sessions)) return d;
    if (d) storageBroken = true;
  } catch { storageBroken = true; }
  return { rosters: [], sessions: [] };
}
function persist(next) {
  try {
    if (storageBroken) throw new Error('unreadable');
    localStorage.setItem(STORE, JSON.stringify(next));
    data = next;
    return true;
  } catch {
    toast('error', 'บันทึกไม่สำเร็จ พื้นที่เบราว์เซอร์อาจเต็มหรือถูกปิดไว้ กรุณาสำรองข้อมูล');
    return false;
  }
}

let data = loadData();
const state = {
  view: 'attendance', mode: 'room', groupKey: '', date: todayISO(),
  activity: 'กิจกรรมลูกเสือ–เนตรนารี', records: [], group: null, search: '', openRow: null,
  draft: null, pending: [], editingId: null, removed: null, historyQuery: '',
  detailId: null, edit: null, confirmDelete: false,
};

let toastTimer;
function toast(type, message) {
  const el = $('#toast');
  // ให้ข้อความอยู่เหนือหน้าต่าง dialog ที่เปิดอยู่
  ($('#history-dialog').open ? $('#history-dialog') : document.body).append(el);
  el.className = type;
  el.textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.className = ''), 3600);
}

// ---------- จัดกลุ่มตามห้อง / หมู่ / กอง ----------
function buildGroups(mode) {
  let sources = data.rosters;
  if (mode !== 'room') {
    const latest = new Map();
    [...data.rosters].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).forEach((r) => {
      const key = JSON.stringify([r.classLevel, r.room, r.academicYear]);
      if (!latest.has(key)) latest.set(key, r);
    });
    sources = [...latest.values()];
  }
  const groups = new Map();
  sources.forEach((roster) => {
    const roomLabel = `${roster.classLevel}/${roster.room}`;
    const year = roster.academicYear || '';
    [['leader', roster.leaders], ['member', roster.members]].forEach(([type, people]) => {
      people.forEach((person) => {
        const troop = (person.troop || '').trim();
        const patrol = (person.patrol || '').trim();
        if (mode !== 'room' && (!troop || (mode === 'patrol' && !patrol))) return;
        const team = person.memberType || 'scout';
        const key = mode === 'room' ? roster.id
          : JSON.stringify([roster.classLevel, year, team, troop, mode === 'patrol' ? patrol : '']);
        const patrolName = mode === 'patrol' ? (person.patrolName || '').trim() : '';
        const title = mode === 'room'
          ? `${roomLabel}${year ? ` · ปี ${year}` : ''}`
          : `${team === 'guide' ? 'เนตรนารี' : 'ลูกเสือ'} · กอง ${troop}${mode === 'patrol' ? ` · หมู่ ${patrol} ${patrolName}` : ''} · ${roster.classLevel}${year ? ` · ปี ${year}` : ''}`;
        const g = groups.get(key) || { key, title, rosterId: roster.id, rows: [] };
        if (patrolName) g.title = title;
        const duplicate = mode !== 'room' && type === 'leader' &&
          g.rows.some((r) => r.type === 'leader' && personName(r.person) === personName(person));
        if (!duplicate) g.rows.push({ person, type, roomLabel });
        groups.set(key, g);
      });
    });
  });
  const list = [...groups.values()].filter((g) => g.rows.some((r) => r.type === 'member'));
  list.forEach((g) => g.rows.sort((a, b) =>
    a.type !== b.type ? (a.type === 'leader' ? -1 : 1)
      : compare(a.roomLabel, b.roomLabel) || (a.person.studentNo || 0) - (b.person.studentNo || 0)));
  return list.sort((a, b) => compare(a.title, b.title));
}

function selectGroup(key) {
  const groups = buildGroups(state.mode);
  state.group = groups.find((g) => g.key === key) || groups[0] || null;
  state.groupKey = state.group ? state.group.key : '';
  state.records = (state.group ? state.group.rows : []).map(() => ({ attendance: 'present', uniform: fullUniform(), note: '' }));
  state.search = '';
  state.openRow = null;
}

// ---------- แสดงผล ----------
function render() {
  const items = [['attendance', 'clipboard-check', 'เช็กชื่อวันนี้'], ['import', 'file-spreadsheet', 'จัดการรายชื่อ'], ['history', 'history', 'ประวัติย้อนหลัง']];
  $('#nav').innerHTML = items.map(([view, ic, label]) =>
    `<button data-action="nav" data-view="${view}" class="${state.view === view ? 'active' : ''}">${icon(ic)}<span>${label}</span>${view === 'history' ? `<span class="badge">${data.sessions.length}</span>` : ''}</button>`).join('');
  $('#today').textContent = thaiDate(todayISO());
  $('#page-title').textContent = { attendance: 'เช็กชื่อและเครื่องแต่งกาย', import: 'จัดการรายชื่อ', history: 'ประวัติการเช็กชื่อ' }[state.view];
  $('#main').innerHTML = { attendance: attendanceView, import: importView, history: historyView }[state.view]();
  icons();
}

const emptyState = (ic, title, text, action, label) => `
  <div class="empty"><div class="card"><div class="big-icon">${icon(ic)}</div><h2>${title}</h2><p>${text}</p>
  <button class="btn primary" data-action="${action}" data-view="attendance">${label}</button></div></div>`;

function summary() {
  const present = state.records.filter((r) => r.attendance === 'present');
  const full = present.filter((r) => isFull(r.uniform)).length;
  return { total: state.records.length, present: present.length, absent: state.records.length - present.length, full, issues: present.length - full };
}

function statsHTML() {
  const s = summary();
  const card = (label, value, detail, ic, tone) =>
    `<div class="stat ${tone}"><div><span class="small">${label}</span><strong>${value}</strong><small>${detail}</small></div>${icon(ic)}</div>`;
  return card('รายชื่อทั้งหมด', s.total, 'รวมผู้กำกับ', 'users', '') +
    card('มา', s.present, `${s.total ? Math.round((s.present / s.total) * 100) : 0}% ของทั้งหมด`, 'check-circle-2', 'green') +
    card('ไม่มา', s.absent, 'ทำเครื่องหมายแล้ว', 'x-circle', 'red') +
    card('แต่งกายครบ', s.full, s.issues ? `ต้องแก้ไข ${s.issues} คน` : 'เรียบร้อยทุกคน', 'shirt', 'gold');
}

function rowsHTML() {
  const q = state.search.trim().toLowerCase();
  let previous = null;
  return state.group.rows.map((row, i) => {
    const p = row.person;
    if (q && ![personName(p), p.studentNo, p.studentId, row.roomLabel].join(' ').toLowerCase().includes(q)) return '';
    const rec = state.records[i];
    const leader = row.type === 'leader';
    const open = state.openRow === i;
    const done = isFull(rec.uniform);
    const absent = rec.attendance === 'absent';
    const divider = previous !== row.type ? `<tr class="divider"><td colspan="5">${leader ? 'ผู้กำกับลูกเสือ' : 'ลูกเสือและเนตรนารี'}</td></tr>` : '';
    previous = row.type;
    const meta = [row.roomLabel, p.studentId && `รหัส ${p.studentId}`, p.troop && `กอง ${p.troop}`, p.patrol && `หมู่ ${p.patrol}`].filter(Boolean).join(' · ');
    return `${divider}
    <tr>
      <td>${leader ? '<span class="leader-tag">ผู้กำกับ</span>' : `<b>${esc(p.studentNo)}</b>`}</td>
      <td><div class="name">${esc(personName(p))}</div>
        <div class="small muted">${esc(leader ? p.role : p.memberType === 'guide' ? 'เนตรนารี' : 'ลูกเสือ')}</div>
        <div class="muted">${esc(meta)}</div></td>
      <td><div class="toggle">
        <button data-action="attend" data-i="${i}" data-value="present" class="${absent ? '' : 'yes'}" aria-pressed="${!absent}">${icon('check')} มา</button>
        <button data-action="attend" data-i="${i}" data-value="absent" class="${absent ? 'no' : ''}" aria-pressed="${absent}">${icon('x')} ไม่มา</button>
      </div></td>
      <td><button class="uniform-btn ${done ? 'ok' : 'warn'}" data-action="open-row" data-i="${i}" ${absent ? 'disabled' : ''}>
        <span class="row">${icon('shirt')} ${done ? 'ครบเรียบร้อย' : 'มีรายการต้องแก้ไข'}</span>${icon(open ? 'chevron-up' : 'chevron-down')}</button></td>
      <td></td>
    </tr>
    ${open && !absent ? `<tr><td></td><td colspan="4"><div class="card">
      <div class="row between"><b class="small">ตรวจเครื่องแต่งกายรายชิ้น</b><button class="btn" data-action="uniform-all" data-i="${i}">เลือกครบทั้งหมด</button></div>
      <div class="uniform-grid">${UNIFORM.map(([k, label]) =>
        `<button class="${rec.uniform[k] ? 'ok' : 'bad'}" data-action="uniform" data-i="${i}" data-key="${k}" aria-pressed="${rec.uniform[k]}">${icon(rec.uniform[k] ? 'check' : 'x')}${label}</button>`).join('')}</div>
      <input class="input" data-input="note" data-i="${i}" maxlength="300" placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)" value="${esc(rec.note)}">
    </div></td></tr>` : ''}`;
  }).join('');
}

function attendanceView() {
  if (!data.rosters.length) {
    return emptyState('file-spreadsheet', 'ยังไม่มีชุดรายชื่อ', 'เพิ่มรายชื่อลูกเสือ เนตรนารี และผู้กำกับบนเว็บไซต์ได้เลย หรือนำเข้าจากไฟล์ที่มีอยู่', 'manual', `${icon('plus')} เพิ่มห้องและรายชื่อ`);
  }
  const groups = buildGroups(state.mode);
  const s = summary();
  const g = state.group;
  return `<div class="stack">
    <section class="card row between">
      <div><h2>รูปแบบการเช็กชื่อ</h2><p class="muted">หมู่และกองรวมรายชื่อข้ามห้องในระดับชั้นและปีเดียวกัน แยกลูกเสือกับเนตรนารี</p></div>
      <div class="segment">${MODES.map(([v, l]) => `<button class="btn ${state.mode === v ? 'on' : ''}" data-action="mode" data-value="${v}" aria-pressed="${state.mode === v}">${l}</button>`).join('')}</div>
    </section>
    <section class="filters">
      <label class="card field"><span>${state.mode === 'room' ? 'ระดับชั้นและห้อง' : state.mode === 'patrol' ? 'เลือกหมู่' : 'เลือกกอง'}</span>
        <select class="input" data-change="group" ${groups.length ? '' : 'disabled'}>${groups.length
          ? groups.map((x) => `<option value="${esc(x.key)}" ${x.key === state.groupKey ? 'selected' : ''}>${esc(x.title)}</option>`).join('')
          : '<option>ยังไม่มีรายชื่อในรูปแบบนี้</option>'}</select></label>
      <label class="card field"><span>วันที่ทำกิจกรรม</span><input class="input" type="date" data-input="date" value="${esc(state.date)}"></label>
      <label class="card field"><span>ชื่อกิจกรรม</span><input class="input" data-input="activity" maxlength="120" value="${esc(state.activity)}"></label>
    </section>
    <section class="stats" id="stats">${statsHTML()}</section>
    <section class="panel">
      <div class="panel-head">
        <div><h2>${esc(g ? g.title : 'ยังไม่ได้กำหนดหมู่หรือกอง')}</h2><p class="muted">ผู้กำกับอยู่ด้านบน นักเรียนเรียงตามห้องและเลขที่</p></div>
        <div class="row">
          <button class="btn" data-action="edit-current">${state.mode === 'room' ? 'แก้ไขรายชื่อ' : 'จัดการหมู่และกอง'}</button>
          <input class="input search" data-input="search" placeholder="ค้นหาชื่อหรือเลขที่" aria-label="ค้นหาชื่อหรือเลขที่" value="${esc(state.search)}">
          <button class="btn" data-action="all-present">ให้มาทั้งหมด</button>
        </div>
      </div>
      ${g ? `<div class="table-wrap"><table class="attendance">
        <thead><tr><th>เลขที่</th><th>ชื่อ–นามสกุล</th><th>การมา</th><th>เครื่องแต่งกาย</th><th></th></tr></thead>
        <tbody id="rows">${rowsHTML()}</tbody></table></div>`
        : '<p class="panel-body muted">ไปที่จัดการรายชื่อเพื่อระบุหมู่หรือกองให้สมาชิก</p>'}
      <div class="panel-foot">
        <span class="muted">มา ${s.present} · ไม่มา ${s.absent}</span>
        <button class="btn primary" data-action="save-session" ${g && s.total <= 530 ? '' : 'disabled'}>${icon('save')} บันทึกประจำสัปดาห์</button>
      </div>
    </section>
  </div>`;
}

// ---------- หน้าจัดการรายชื่อ ----------
function gridHTML(kind) {
  const leader = kind === 'leaders';
  const people = state.draft[kind];
  const fields = [
    ...(leader ? [['prefix', 'คำนำหน้า'], ['firstName', 'ชื่อ'], ['lastName', 'นามสกุล'], ['role', 'ตำแหน่ง']]
      : [['studentNo', 'เลขที่'], ['studentId', 'เลขประจำตัว'], ['prefix', 'คำนำหน้า'], ['firstName', 'ชื่อ'], ['lastName', 'นามสกุล']]),
    ['troop', 'กอง'], ['patrol', 'หมู่'], ['patrolName', 'ชื่อหมู่'],
  ];
  const removed = state.removed && state.removed.kind === kind ? state.removed : null;
  return `<section class="grid-box">
    <div class="row between"><h3>${leader ? 'ผู้กำกับ' : 'ลูกเสือและเนตรนารี'} · ${people.length} คน</h3>
      <button class="btn" data-action="add-person" data-kind="${kind}">${icon('plus')} ${leader ? 'เพิ่มผู้กำกับ' : 'เพิ่มนักเรียน'}</button></div>
    ${removed ? `<div class="row panel-head">ตัด ${esc(personName(removed.person).trim() || 'แถวที่เลือก')} แล้ว <button class="btn" data-action="undo">คืนแถว</button></div>` : ''}
    ${people.length ? `<div class="table-wrap"><table class="roster">
      <thead><tr>${fields.map(([, l]) => `<th>${l}</th>`).join('')}<th>ประเภทกอง</th><th>จัดการ</th></tr></thead>
      <tbody>${people.map((p, i) => `<tr>
        ${fields.map(([k, l]) => `<td><input class="input" data-input="person" data-kind="${kind}" data-i="${i}" data-key="${k}" aria-label="${l} แถว ${i + 1}" ${k === 'studentNo' ? 'type="number" min="1" max="999"' : 'maxlength="80"'} value="${esc(p[k])}"></td>`).join('')}
        <td><select class="input" data-change="member-type" data-kind="${kind}" data-i="${i}" aria-label="ประเภทกอง">
          <option value="scout">ลูกเสือ</option><option value="guide" ${p.memberType === 'guide' ? 'selected' : ''}>เนตรนารี</option></select></td>
        <td><button class="btn danger" data-action="remove-person" data-kind="${kind}" data-i="${i}">ตัดชื่อ</button></td>
      </tr>`).join('')}</tbody></table></div>` : '<p class="panel-body muted">ยังไม่มีรายชื่อในส่วนนี้</p>'}
  </section>`;
}

function importView() {
  const d = state.draft;
  const field = (key, label) => `<label class="field"><span>${label}</span><input class="input" data-input="meta" data-key="${key}" value="${esc(d[key])}"></label>`;
  return `<div class="stack narrow">
    <section class="panel panel-body row between">
      <div><h2>แก้ไขรายชื่อบนเว็บไซต์</h2><p class="muted">เพิ่มนักเรียน แก้ชื่อ เลขประจำตัว และกำหนดหมู่หรือกองได้โดยไม่ต้องใช้ Excel</p>
        ${data.rosters.length ? `<label class="field"><span>เลือกห้องที่จะแก้ไข</span><select class="input" data-change="edit-roster">
          <option value="" disabled ${state.editingId ? '' : 'selected'}>เลือกชุดรายชื่อ</option>
          ${data.rosters.map((r) => `<option value="${esc(r.id)}" ${r.id === state.editingId ? 'selected' : ''}>${esc(`${r.classLevel}/${r.room}${r.academicYear ? ` · ปี ${r.academicYear}` : ''}`)}</option>`).join('')}
        </select></label>` : ''}</div>
      <button class="btn primary" data-action="manual">${icon('plus')} เพิ่มห้องและรายชื่อ</button>
    </section>
    ${!d ? `<section class="panel">
      <div class="panel-head"><div><h2>นำเข้าจากไฟล์ (ไม่บังคับ)</h2><p class="muted">รองรับชีตลูกเสือและเนตรนารีในไฟล์เดียว แยกรายชื่อตามห้องให้อัตโนมัติ</p></div>
        <button class="btn" data-action="template">${icon('download')} ดาวน์โหลดไฟล์ตัวอย่าง</button></div>
      <div class="panel-body">
        <input type="file" id="file" data-change="file" accept=".xlsx,.xls,.csv" hidden>
        <button class="drop" data-action="pick">${icon('upload')}<b>ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์</b><span class="small muted">รองรับ .xlsx, .xls และ .csv ขนาดไม่เกิน 10 MB</span></button>
        <div class="steps">
          <div><b>1. รูปแบบชีตอ้างอิง</b>ที่ · เลขประจำตัว · คำนำหน้า · ชื่อ · นามสกุล · ห้อง</div>
          <div><b>2. อ่านกองและหมู่จากหัวข้อ</b>เช่น กอง 1 หมู่ 2 รามคำแหง</div>
          <div><b>3. ตรวจเลขที่ก่อนบันทึก</b>หากไม่มี “เลขที่” ระบบจะเรียงตามลำดับที่พบในห้อง</div>
        </div>
      </div></section>` : `<section class="panel">
      <div class="panel-head"><div><h2>${state.editingId ? 'แก้ไขชุดรายชื่อปัจจุบัน' : esc(d.sourceFileName || 'สร้างชุดรายชื่อใหม่')}</h2>
        <p class="muted">พบ ${d.members.length} รายชื่อ · ผู้กำกับ ${d.leaders.length} คน${state.pending.length ? ` · เหลืออีก ${state.pending.length} ห้องหลังชุดนี้` : ''}</p></div>
        <button class="btn" data-action="cancel-draft" aria-label="ยกเลิก">${icon('x')}</button></div>
      <div class="panel-body stack">
        <div class="fields">${field('title', 'ชื่อชุดรายชื่อ')}${field('classLevel', 'ระดับชั้น')}${field('room', 'ห้อง')}${field('academicYear', 'ปีการศึกษา')}</div>
        ${gridHTML('leaders')}${gridHTML('members')}
        <div class="row between">
          <span class="muted">${state.editingId ? 'การเปลี่ยนรายชื่อมีผลกับการเช็กครั้งถัดไปเท่านั้น' : 'ตรวจข้อมูลห้องนี้ก่อนบันทึก'}</span>
          <div class="row">
            ${state.editingId ? '<button class="btn danger" data-action="delete-roster">ลบชุดรายชื่อ</button>' : ''}
            <button class="btn primary" data-action="save-roster">${state.pending.length ? 'บันทึกห้องนี้และไปห้องถัดไป' : 'บันทึกชุดรายชื่อ'}</button>
          </div>
        </div>
      </div></section>`}
  </div>`;
}

const newDraft = () => ({ title: '', classLevel: '', room: '', academicYear: '', sourceFileName: '', leaders: [],
  members: [{ prefix: '', firstName: '', lastName: '', studentNo: 1, studentId: '', memberType: 'scout' }] });

function openRoster(id) {
  const roster = data.rosters.find((r) => r.id === id);
  if (!roster) return;
  Object.assign(state, { view: 'import', editingId: id, draft: structuredClone(roster), pending: [], removed: null });
  render();
}

function saveRoster() {
  const d = structuredClone(state.draft);
  ['title', 'classLevel', 'room', 'academicYear'].forEach((k) => (d[k] = String(d[k] || '').trim()));
  const people = [...d.leaders, ...d.members];
  people.forEach((p) => ['prefix', 'firstName', 'lastName', 'troop', 'patrol', 'patrolName'].forEach((k) => (p[k] = String(p[k] || '').trim())));
  let error = '';
  if (!d.classLevel || !d.room) error = 'กรุณาระบุระดับชั้นและห้อง';
  else if (!d.members.length || people.some((p) => !p.firstName)) error = 'กรุณากรอกชื่อทุกแถว';
  else if (d.members.some((p) => !Number.isInteger(p.studentNo) || p.studentNo < 1 || p.studentNo > 999)) error = 'เลขที่นักเรียนต้องเป็น 1 ถึง 999';
  else if (new Set(d.members.map((p) => p.studentNo)).size !== d.members.length) error = 'เลขที่นักเรียนซ้ำกันในห้องนี้';
  else if (people.some((p) => p.patrol && !p.troop)) error = 'กรุณาระบุกองเมื่อกรอกหมู่';
  else if (d.leaders.length > 30 || d.members.length > 500) error = 'ห้องละไม่เกินผู้กำกับ 30 คน และนักเรียน 500 คน';
  if (error) return toast('error', error);

  d.title = d.title || `${d.classLevel}/${d.room}`;
  d.id = state.editingId || uid();
  d.updatedAt = new Date().toISOString();
  const rosters = state.editingId ? data.rosters.map((r) => (r.id === d.id ? d : r)) : [d, ...data.rosters];
  if (!persist({ ...data, rosters })) return;
  toast('success', `บันทึก ${d.classLevel}/${d.room} สำเร็จ · ${d.members.length} รายชื่อ`);
  state.draft = state.pending.shift() || null;
  state.editingId = null;
  state.removed = null;
  state.mode = 'room';
  selectGroup(d.id);
  if (!state.draft) state.view = 'attendance';
  render();
}

// ---------- นำเข้า Excel / CSV ----------
const normalize = (v) => String(v).toLowerCase().replace(/[\s_.\-()/\\\uFEFF]+/g, '');
function cell(row, names) {
  for (const name of names) {
    const found = Object.entries(row).find(([k]) => normalize(k) === normalize(name));
    if (found && String(found[1] ?? '').trim()) return String(found[1]).trim();
  }
  return '';
}

function parsePerson(row, fallbackNo, isLeader) {
  const full = cell(row, ['ชื่อ-นามสกุล', 'ชื่อ นามสกุล', 'fullname', 'name', 'รายชื่อ']);
  const found = ['เด็กชาย', 'เด็กหญิง', 'นางสาว', 'นาย', 'นาง', 'ด.ช.', 'ด.ญ.', 'ดช.', 'ดญ.'].find((x) => full.startsWith(x)) || '';
  const [first = '', ...last] = full.slice(found.length).trim().split(/\s+/);
  const firstName = cell(row, ['ชื่อ', 'firstname', 'ชื่อจริง']) || first;
  if (!firstName) return null;
  const prefix = cell(row, ['คำนำหน้า', 'คำนำหน้าชื่อ', 'prefix', 'title']) || found;
  const type = cell(row, ['ประเภท', 'เพศ', 'membertype']).toLowerCase();
  const guide = type.includes('เนตร') || type.includes('หญิง') || type === 'guide' || /หญิง|^ด\.?ญ\.?$|^นางสาว|^นาง$/.test(prefix);
  const person = {
    prefix, firstName, lastName: cell(row, ['นามสกุล', 'lastname', 'สกุล']) || last.join(' '),
    troop: cell(row, ['กอง', 'troop']), patrol: cell(row, ['หมู่', 'patrol']), patrolName: cell(row, ['ชื่อหมู่', 'patrolname']),
    memberType: guide ? 'guide' : 'scout',
  };
  if (isLeader) person.role = cell(row, ['ตำแหน่ง', 'บทบาท', 'role']) || 'ผู้กำกับลูกเสือ';
  else {
    person.studentNo = Number(cell(row, ['เลขที่', 'ลำดับ', 'no', 'number', 'studentno'])) || fallbackNo;
    person.studentId = cell(row, ['เลขประจำตัว', 'เลขประจำตัวนักเรียน', 'รหัสนักเรียน', 'studentid']);
  }
  return person;
}

function parseWorkbook(fileName, buffer) {
  // ไฟล์ CSV ต้องถอดรหัสเป็น UTF-8 เอง ไม่เช่นนั้นภาษาไทยจะเพี้ยน
  const book = /\.csv$/i.test(fileName)
    ? XLSX.read(new TextDecoder('utf-8').decode(buffer), { type: 'string', raw: true })
    : XLSX.read(buffer, { type: 'array' });
  const groups = new Map();
  const sharedLeaders = [];
  const nameKeys = ['ชื่อ', 'firstname', 'ชื่อจริง', 'ชื่อ-นามสกุล', 'fullname', 'name', 'รายชื่อ'].map(normalize);
  book.SheetNames.forEach((sheetName) => {
    const rows = XLSX.utils.sheet_to_json(book.Sheets[sheetName], { header: 1, defval: '', raw: false });
    const leaderSheet = /ผู้กำกับ|ครู|leader|staff/i.test(sheetName);
    const sheetTeam = /เนตรนารี|guide/i.test(sheetName) ? 'guide' : /ลูกเสือ|scout/i.test(sheetName) ? 'scout' : null;
    let header = [];
    let heading = null;
    rows.forEach((cells) => {
      const section = String(cells[0] ?? '').trim().match(/^กอง\s*(\d+)\s+หมู่\s*(\d+)(?:\s+(.*))?$/);
      if (section) { heading = { troop: section[1], patrol: section[2], patrolName: (section[3] || '').trim() }; header = []; return; }
      if (cells.some((c) => nameKeys.includes(normalize(c)))) { header = cells.map(String); return; }
      if (!header.length) return;
      const row = Object.fromEntries(header.map((h, i) => [h, cells[i] ?? '']));
      const combined = cell(row, ['ห้อง', 'room']).match(/^(.+?)\s*\/\s*(.+)$/);
      const classLevel = combined ? combined[1] : cell(row, ['ระดับชั้น', 'ชั้น', 'class', 'grade']);
      const room = combined ? combined[2] : cell(row, ['ห้อง', 'room']);
      const year = cell(row, ['ปีการศึกษา', 'ปี', 'academicyear']);
      const type = cell(row, ['ประเภท', 'สถานะ', 'บทบาท', 'type', 'role']);
      const isLeader = leaderSheet || /ผู้กำกับ|ครู|leader|staff/i.test(type);
      const key = JSON.stringify([classLevel, room]);
      const group = groups.get(key) || { title: classLevel && room ? `${classLevel}/${room}` : '', classLevel, room, academicYear: year, sourceFileName: fileName, leaders: [], members: [] };
      const person = parsePerson(row, group.members.length + 1, isLeader);
      if (!person) return;
      if (heading) ['troop', 'patrol', 'patrolName'].forEach((k) => (person[k] = person[k] || heading[k]));
      if (sheetTeam) person.memberType = sheetTeam;
      if (isLeader && /เนตรนารี|guide/i.test(type)) person.memberType = 'guide';
      if (isLeader && !classLevel && !room) return sharedLeaders.push(person);
      group.academicYear = group.academicYear || year;
      (isLeader ? group.leaders : group.members).push(person);
      groups.set(key, group);
    });
  });
  return [...groups.values()].filter((g) => g.members.length).map((g) => ({
    ...g,
    leaders: [...g.leaders, ...sharedLeaders].filter((p, i, list) => list.findIndex((x) => personName(x) === personName(p)) === i),
    members: g.members.sort((a, b) => a.studentNo - b.studentNo),
  })).sort((a, b) => compare(`${a.classLevel}/${a.room}`, `${b.classLevel}/${b.room}`));
}

async function handleFile(file) {
  if (!file) return;
  if (!/\.(xlsx|xls|csv)$/i.test(file.name)) return toast('error', 'รองรับไฟล์ .xlsx, .xls และ .csv เท่านั้น');
  if (file.size > 10 * 1024 * 1024) return toast('error', 'รองรับไฟล์ขนาดไม่เกิน 10 MB');
  try {
    const [first, ...rest] = parseWorkbook(file.name, await file.arrayBuffer());
    if (!first) throw new Error('empty');
    Object.assign(state, { draft: first, pending: rest, editingId: null, removed: null });
    render();
  } catch {
    toast('error', 'ไม่พบรายชื่อหรืออ่านไฟล์ไม่ได้ กรุณาตรวจสอบหัวคอลัมน์ชื่อและห้อง');
  }
}

function downloadTemplate() {
  const book = XLSX.utils.book_new();
  const cols = ['ที่', 'เลขประจำตัว', 'คำนำหน้า', 'ชื่อ', 'นามสกุล', 'ห้อง', 'เลขที่'];
  const add = (name, rows) => XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name);
  add('กองลูกเสือ', [['กอง 1 หมู่ 1 ศรีอินทราทิตย์'], cols, [1, '00101', 'เด็กชาย', 'ตัวอย่าง', 'ลูกเสือ', 'ม.2/1', 1]]);
  add('กองเนตรนารี', [['กอง 1 หมู่ 1 นกกระทุง'], cols, [1, '00102', 'เด็กหญิง', 'ตัวอย่าง', 'เนตรนารี', 'ม.2/1', 2]]);
  add('ผู้กำกับ', [['คำนำหน้า', 'ชื่อ', 'นามสกุล', 'ห้อง', 'ตำแหน่ง', 'กอง'], ['นาย', 'ตัวอย่าง', 'ผู้กำกับ', 'ม.2/1', 'ผู้กำกับลูกเสือ', '1']]);
  XLSX.writeFile(book, 'scoutcheck-template.xlsx');
}

// ---------- บันทึกและประวัติ ----------
function saveSession() {
  const activity = state.activity.trim();
  if (!activity || !state.date) return toast('error', 'กรุณาระบุวันที่และชื่อกิจกรรม');
  const g = state.group;
  const roster = data.rosters.find((r) => r.id === g.rosterId);
  if (data.sessions.some((s) => s.date === state.date && s.scope === g.title && s.activity === activity) &&
      !confirm('มีบันทึกของกลุ่มและกิจกรรมนี้ในวันเดียวกันแล้ว ต้องการบันทึกเพิ่มอีกรายการหรือไม่?')) return;
  const records = g.rows.map((row, i) => ({
    ...structuredClone(state.records[i]), type: row.type, number: row.person.studentNo || null,
    studentId: row.person.studentId || '', room: row.roomLabel, name: personName(row.person),
  }));
  const session = { id: uid(), date: state.date, activity, scope: state.mode === 'room' ? `${roster.classLevel} ห้อง ${roster.room}` : g.title, records };
  if (!persist({ ...data, sessions: [session, ...data.sessions] })) return;
  toast('success', 'บันทึกข้อมูลประจำสัปดาห์เรียบร้อยแล้ว');
  render();
}

function counts(records) {
  const present = records.filter((r) => r.attendance === 'present');
  const full = present.filter((r) => isFull(r.uniform)).length;
  return [['มา', present.length], ['ไม่มา', records.length - present.length], ['แต่งกายครบ', full], ['ต้องแก้ไข', present.length - full]];
}
const miniHTML = (records) => `<div class="mini">${counts(records).map(([l, v]) => `<div><b>${v}</b>${l}</div>`).join('')}</div>`;

function historyListHTML() {
  const q = state.historyQuery.toLowerCase();
  const list = data.sessions.filter((s) => `${s.scope} ${s.activity}`.toLowerCase().includes(q))
    .sort((a, b) => b.date.localeCompare(a.date));
  return list.length ? list.map((s) => `<button class="card history-card" data-action="detail" data-id="${esc(s.id)}">
    <span class="small muted">${thaiDate(s.date)}</span><h3>${esc(s.scope)}</h3><span class="small muted">${esc(s.activity)}</span>${miniHTML(s.records)}</button>`).join('')
    : '<p class="muted">ไม่พบประวัติที่ตรงกับคำค้นหา</p>';
}

function historyView() {
  if (!data.sessions.length) return emptyState('archive', 'ยังไม่มีประวัติการเช็กชื่อ', 'เมื่อบันทึกการเช็กชื่อประจำสัปดาห์ ข้อมูลสรุปและผลรายบุคคลจะปรากฏที่นี่', 'nav', `${icon('clipboard-check')} เริ่มเช็กชื่อ`);
  return `<div class="stack">
    <div class="row between"><div><p class="muted">บันทึกทั้งหมด ${data.sessions.length} ครั้ง</p><h2>ข้อมูลย้อนหลังรายสัปดาห์</h2></div>
      <input class="input search" data-input="history" placeholder="ค้นหาห้อง หมู่ กอง หรือกิจกรรม" aria-label="ค้นหาประวัติ" value="${esc(state.historyQuery)}"></div>
    <div class="history-grid" id="history-list">${historyListHTML()}</div></div>`;
}

const currentSession = () => data.sessions.find((s) => s.id === state.detailId);

function renderDetail() {
  const dialog = $('#history-dialog');
  const s = state.edit || currentSession();
  const scroll = $('.dlg-body', dialog)?.scrollTop || 0;
  const actions = state.edit
    ? '<button class="btn primary" data-action="save-edit">บันทึกการแก้ไข</button><button class="btn" data-action="cancel-edit">ยกเลิกการแก้ไข</button>'
    : state.confirmDelete
      ? '<b>ลบบันทึกนี้ถาวรหรือไม่?</b><button class="btn danger" data-action="confirm-delete">ยืนยันลบประวัติ</button><button class="btn" data-action="keep">เก็บบันทึกไว้</button>'
      : '<button class="btn" data-action="start-edit">แก้ไขย้อนหลัง</button><button class="btn" data-action="excel">Excel</button><button class="btn" data-action="word">Word</button><button class="btn" data-action="print">พิมพ์</button><button class="btn danger" data-action="ask-delete">ลบประวัติ</button>';
  const body = s.records.map((r, i) => {
    const heading = `<b>${esc(r.type === 'leader' ? 'ผู้กำกับ' : r.number)} · ${esc(r.name)} <span class="small muted">${esc(r.room)}</span></b>`;
    if (!state.edit) {
      const present = r.attendance === 'present';
      return `<div class="card"><div class="row between">${heading}<div class="row">
        <span class="pill ${present ? 'ok' : 'bad'}">${present ? 'มา' : 'ไม่มา'}</span>
        ${present ? `<span class="pill ${isFull(r.uniform) ? 'ok' : 'warn'}">${isFull(r.uniform) ? 'แต่งกายครบ' : 'ขาด: ' + UNIFORM.filter(([k]) => !r.uniform[k]).map(([, l]) => l).join(', ')}</span>` : ''}
        </div></div>${r.note ? `<p class="muted">หมายเหตุ: ${esc(r.note)}</p>` : ''}</div>`;
    }
    return `<div class="card stack"><div class="row between">${heading}<div class="toggle">
      <button data-action="edit-attend" data-i="${i}" data-value="present" class="${r.attendance === 'present' ? 'yes' : ''}">มา</button>
      <button data-action="edit-attend" data-i="${i}" data-value="absent" class="${r.attendance === 'absent' ? 'no' : ''}">ไม่มา</button></div></div>
      ${r.attendance === 'present' ? `<div class="cols-3">${UNIFORM.map(([k, l]) => `<label class="check"><input type="checkbox" data-change="edit-uniform" data-i="${i}" data-key="${k}" ${r.uniform[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div>` : ''}
      <input class="input" data-input="edit-note" data-i="${i}" maxlength="300" placeholder="หมายเหตุ" value="${esc(r.note)}"></div>`;
  }).join('');
  dialog.innerHTML = `<div class="dlg-head">
    <div class="row between"><div>
      <p class="small muted">${thaiDate(s.date)}</p><h2>${esc(s.scope)}</h2><p class="muted">${esc(s.activity)}</p></div>
      <button class="btn" data-action="close-detail" aria-label="ปิดรายละเอียด">${icon('x')}</button></div>
    ${state.edit ? `<div class="row"><input class="input" type="date" data-input="edit-date" value="${esc(s.date)}" aria-label="วันที่ทำกิจกรรม"><input class="input" data-input="edit-activity" maxlength="120" value="${esc(s.activity)}" aria-label="ชื่อกิจกรรม"></div>` : miniHTML(s.records)}
    <div class="row">${actions}</div></div>
    <div class="dlg-body">${body}</div>`;
  $('.dlg-body', dialog).scrollTop = scroll;
  icons();
}

// ---------- รายงาน Excel / Word / พิมพ์ ----------
function report(s) {
  const c = counts(s.records);
  return {
    heading: `รายงานการเช็กชื่อ · ${s.scope}`,
    subtitle: `${thaiDate(s.date)} — ${s.activity}`,
    summary: `ทั้งหมด ${s.records.length} คน · ${c.map(([l, v]) => `${l} ${v}`).join(' · ')}`,
    columns: ['เลขที่ / ประเภท', 'เลขประจำตัว', 'ชื่อ–นามสกุล', 'การมา', 'เครื่องแต่งกาย', 'หมายเหตุ'],
    rows: s.records.map((r) => [
      r.type === 'leader' ? 'ผู้กำกับ' : r.number, r.studentId, r.name, r.attendance === 'present' ? 'มา' : 'ไม่มา',
      r.attendance === 'absent' ? '—' : UNIFORM.filter(([k]) => !r.uniform[k]).map(([, l]) => l).join(', ') || 'ครบ', r.note,
    ]),
    fileName: `ScoutCheck-${s.date}-${s.scope}`.replace(/[<>:"/\\|?*]/g, '-'),
  };
}

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

function exportExcel(s) {
  const r = report(s);
  const book = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([[r.heading], [r.subtitle], [r.summary], [], r.columns, ...r.rows]);
  sheet['!merges'] = [0, 1, 2].map((row) => ({ s: { r: row, c: 0 }, e: { r: row, c: 5 } }));
  sheet['!cols'] = [18, 18, 34, 12, 38, 42].map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(book, sheet, 'รายงานการเช็กชื่อ');
  XLSX.writeFile(book, `${r.fileName}.xlsx`);
}

async function exportWord(s) {
  const r = report(s);
  const { Document, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } = docx;
  const p = (text, bold = false, size = 22) => new Paragraph({ children: [new TextRun({ text: String(text ?? ''), bold, size, font: 'Leelawadee UI' })] });
  const doc = new Document({ sections: [{ children: [
    p(r.heading, true, 32), p(r.subtitle), p(r.summary), p(''),
    new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows: [r.columns, ...r.rows].map((row, i) =>
      new TableRow({ tableHeader: i === 0, children: row.map((c) => new TableCell({ children: [p(c, i === 0)] })) })) }),
  ] }] });
  download(await Packer.toBlob(doc), `${r.fileName}.docx`);
}

function printReport(s) {
  const r = report(s);
  const popup = window.open('', '_blank');
  if (!popup) return toast('error', 'เปิดหน้าพิมพ์ไม่ได้ กรุณาอนุญาตป๊อปอัปแล้วลองอีกครั้ง');
  popup.opener = null;
  popup.document.write(`<!doctype html><html lang="th"><meta charset="utf-8"><title>${esc(r.heading)}</title>
    <style>@page{size:A4;margin:14mm}body{font:14px Tahoma,sans-serif}table{width:100%;border-collapse:collapse}
    th,td{border:1px solid #a1afa5;padding:6px;text-align:left;vertical-align:top}th{background:#edf4ee}tr{break-inside:avoid}</style>
    <h1>${esc(r.heading)}</h1><p>${esc(r.subtitle)}</p><p>${esc(r.summary)}</p>
    <table><thead><tr>${r.columns.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${r.rows.map((row) => `<tr>${row.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></html>`);
  popup.document.close();
  popup.focus();
  popup.print();
}

// ---------- เหตุการณ์ ----------
function updateRows() {
  // คงตำแหน่งเลื่อนตารางไว้ (สำคัญบนมือถือ)
  const left = $('.table-wrap')?.scrollLeft || 0;
  render();
  if ($('.table-wrap')) $('.table-wrap').scrollLeft = left;
}

const actions = {
  'open-nav': () => document.body.classList.add('nav-open'),
  'close-nav': () => document.body.classList.remove('nav-open'),
  nav: (el) => { state.view = el.dataset.view; document.body.classList.remove('nav-open'); render(); },
  reload: () => { data = loadData(); selectGroup(state.groupKey); render(); toast('success', 'โหลดข้อมูลใหม่แล้ว'); },
  mode: (el) => { state.mode = el.dataset.value; selectGroup(''); render(); },
  attend: (el) => {
    const rec = state.records[el.dataset.i];
    if (el.dataset.value === 'absent') rec.uniform = noUniform();
    else if (rec.attendance === 'absent') rec.uniform = fullUniform();
    rec.attendance = el.dataset.value;
    updateRows();
  },
  'open-row': (el) => { const i = Number(el.dataset.i); state.openRow = state.openRow === i ? null : i; updateRows(); },
  uniform: (el) => { const u = state.records[el.dataset.i].uniform; u[el.dataset.key] = !u[el.dataset.key]; updateRows(); },
  'uniform-all': (el) => { state.records[el.dataset.i].uniform = fullUniform(); updateRows(); },
  'all-present': () => { state.records.forEach((r) => { r.attendance = 'present'; r.uniform = fullUniform(); }); updateRows(); },
  'save-session': saveSession,
  'edit-current': () => {
    if (state.mode === 'room' && state.group) openRoster(state.group.rosterId);
    else { state.view = 'import'; render(); }
  },
  manual: () => { Object.assign(state, { view: 'import', draft: newDraft(), pending: [], editingId: null, removed: null }); render(); },
  'cancel-draft': () => { Object.assign(state, { draft: null, pending: [], editingId: null, removed: null }); render(); },
  'add-person': (el) => {
    const list = state.draft[el.dataset.kind];
    const base = { prefix: '', firstName: '', lastName: '', memberType: 'scout' };
    if (el.dataset.kind === 'leaders') base.role = 'ผู้กำกับลูกเสือ';
    else { let no = 1; while (list.some((p) => p.studentNo === no)) no++; base.studentNo = no; }
    list.push(base);
    render();
  },
  'remove-person': (el) => {
    const { kind, i } = el.dataset;
    const [person] = state.draft[kind].splice(Number(i), 1);
    state.removed = { kind, index: Number(i), person };
    render();
  },
  undo: () => { const { kind, index, person } = state.removed; state.draft[kind].splice(index, 0, person); state.removed = null; render(); },
  'save-roster': saveRoster,
  'delete-roster': () => {
    if (!confirm('ลบชุดรายชื่อนี้ถาวรหรือไม่? ประวัติการเช็กชื่อจะยังอยู่')) return;
    if (!persist({ ...data, rosters: data.rosters.filter((r) => r.id !== state.editingId) })) return;
    selectGroup('');
    actions['cancel-draft']();
  },
  pick: () => $('#file').click(),
  template: downloadTemplate,
  detail: (el) => { Object.assign(state, { detailId: el.dataset.id, edit: null, confirmDelete: false }); renderDetail(); $('#history-dialog').showModal(); },
  'close-detail': () => $('#history-dialog').close(),
  'start-edit': () => { state.edit = structuredClone(currentSession()); renderDetail(); },
  'cancel-edit': () => { state.edit = null; renderDetail(); },
  'edit-attend': (el) => {
    const rec = state.edit.records[el.dataset.i];
    if (rec.attendance !== el.dataset.value) rec.uniform = el.dataset.value === 'present' ? fullUniform() : noUniform();
    rec.attendance = el.dataset.value;
    renderDetail();
  },
  'save-edit': () => {
    if (!state.edit.date || !state.edit.activity.trim()) return toast('error', 'กรุณาระบุวันที่และชื่อกิจกรรม');
    if (!persist({ ...data, sessions: data.sessions.map((s) => (s.id === state.detailId ? state.edit : s)) })) return;
    state.edit = null;
    render(); renderDetail();
    toast('success', 'บันทึกการแก้ไขแล้ว');
  },
  'ask-delete': () => { state.confirmDelete = true; renderDetail(); },
  keep: () => { state.confirmDelete = false; renderDetail(); },
  'confirm-delete': () => {
    if (!persist({ ...data, sessions: data.sessions.filter((s) => s.id !== state.detailId) })) return;
    $('#history-dialog').close();
    render();
    toast('success', 'ลบประวัติการเช็กชื่อแล้ว');
  },
  excel: () => exportExcel(currentSession()),
  word: () => exportWord(currentSession()).catch(() => toast('error', 'สร้างไฟล์ Word ไม่สำเร็จ')),
  print: () => printReport(currentSession()),
  backup: () => download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `scoutcheck-backup-${todayISO()}.json`),
  restore: () => $('#restore-file').click(),
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-action]');
  if (el && !el.disabled) actions[el.dataset.action](el);
});

// พิมพ์ข้อความ: อัปเดตข้อมูลโดยไม่วาดช่องที่กำลังพิมพ์ใหม่
document.addEventListener('input', (e) => {
  const el = e.target;
  const { input, i, key, kind } = el.dataset;
  if (input === 'date') state.date = el.value;
  if (input === 'activity') state.activity = el.value;
  if (input === 'search') { state.search = el.value; $('#rows').innerHTML = rowsHTML(); icons(); }
  if (input === 'note') state.records[i].note = el.value;
  if (input === 'meta') state.draft[key] = el.value;
  if (input === 'person') state.draft[kind][i][key] = key === 'studentNo' ? Number(el.value) : el.value;
  if (input === 'history') { state.historyQuery = el.value; $('#history-list').innerHTML = historyListHTML(); }
  if (input === 'edit-date') state.edit.date = el.value;
  if (input === 'edit-activity') state.edit.activity = el.value;
  if (input === 'edit-note') state.edit.records[i].note = el.value;
});

document.addEventListener('change', async (e) => {
  const el = e.target;
  const { change, i, key, kind } = el.dataset;
  if (change === 'group') { selectGroup(el.value); render(); }
  if (change === 'edit-roster') openRoster(el.value);
  if (change === 'member-type') state.draft[kind][i].memberType = el.value;
  if (change === 'edit-uniform') state.edit.records[i].uniform[key] = el.checked;
  if (change === 'file') { const file = el.files[0]; el.value = ''; handleFile(file); }
  if (el.id === 'restore-file' && el.files[0]) {
    try {
      const next = JSON.parse(await el.files[0].text());
      if (!Array.isArray(next.rosters) || !Array.isArray(next.sessions)) throw new Error('format');
      if (confirm('ข้อมูลปัจจุบันจะถูกแทนที่ด้วยไฟล์สำรอง ดำเนินการต่อหรือไม่?')) {
        storageBroken = false;
        if (persist(next)) { state.draft = null; state.editingId = null; selectGroup(''); render(); toast('success', 'กู้คืนข้อมูลแล้ว'); }
      }
    } catch { toast('error', 'ไฟล์สำรองไม่ถูกต้อง'); }
    el.value = '';
  }
});

['dragover', 'drop', 'dragleave'].forEach((type) => document.addEventListener(type, (e) => {
  const zone = e.target.closest?.('.drop');
  if (type !== 'dragleave') e.preventDefault();
  if (!zone) return;
  zone.classList.toggle('drag', type === 'dragover');
  if (type === 'drop') handleFile(e.dataTransfer.files[0]);
}));

selectGroup('');
render();
if (storageBroken) toast('error', 'อ่านข้อมูลเดิมไม่ได้ กรุณากู้คืนจากไฟล์สำรอง');
