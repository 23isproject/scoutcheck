/* ScoutCheck – ระบบเช็กชื่อและเครื่องแต่งกาย
 * เวอร์ชัน HTML + CSS + JavaScript ล้วน
 * เก็บข้อมูลไว้ใน localStorage ของเบราว์เซอร์ (ไม่ต้องมีเซิร์ฟเวอร์)
 */
(function () {
  'use strict';

  /* ============================================================
   * Constants
   * ============================================================ */
  const STORAGE_KEY = 'scoutcheck-data-v1';

  const UNIFORM_ITEMS = [
    { key: 'headwear', label: 'หมวก', shortLabel: 'หมวก' },
    { key: 'neckerchief', label: 'ผ้าผูกคอ', shortLabel: 'ผ้าผูกคอ' },
    { key: 'shirt', label: 'เสื้อ', shortLabel: 'เสื้อ' },
    { key: 'belt', label: 'เข็มขัด', shortLabel: 'เข็มขัด' },
    { key: 'bottoms', label: 'กางเกง / กระโปรง', shortLabel: 'ท่อนล่าง' },
    { key: 'shoes', label: 'รองเท้า', shortLabel: 'รองเท้า' },
  ];

  const TITLES = {
    attendance: 'เช็กชื่อและเครื่องแต่งกาย',
    import: 'นำเข้ารายชื่อจาก Excel',
    history: 'ประวัติการเช็กชื่อ',
  };

  const completeUniform = () => ({
    headwear: true, neckerchief: true, shirt: true, belt: true, bottoms: true, shoes: true,
  });
  const emptyUniform = () => ({
    headwear: false, neckerchief: false, shirt: false, belt: false, bottoms: false, shoes: false,
  });

  /* ============================================================
   * State
   * ============================================================ */
  const state = {
    view: 'attendance',
    data: { rosters: [], sessions: [] },
    selectedRosterId: '',
    sessionDate: '',
    activityName: 'กิจกรรมลูกเสือ–เนตรนารี',
    records: [],
    recMap: new Map(),
    search: '',
    uniformEditor: null,
    historyDetail: null,
    historyQuery: '',
    importData: null,
  };

  let toastTimer = null;

  /* ============================================================
   * Helpers
   * ============================================================ */
  const $ = (selector, root) => (root || document).querySelector(selector);

  const esc = (value) =>
    String(value == null ? '' : value).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));

  const icon = (name, size, cls) =>
    `<i data-lucide="${name}" class="ic ${cls || ''}" style="width:${size || 18}px;height:${size || 18}px"></i>`;

  const refreshIcons = () => {
    if (window.lucide && typeof window.lucide.createIcons === 'function') {
      window.lucide.createIcons();
    }
  };

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');

  const personName = (person) =>
    `${person.prefix || ''}${person.firstName || ''} ${person.lastName || ''}`.trim();

  const todayISO = () => {
    const d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  };

  const formatThaiDate = (value, includeYear) => {
    if (!value) return '-';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
    const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return new Intl.DateTimeFormat('th-TH', {
      day: 'numeric',
      month: 'long',
      year: includeYear === false ? undefined : 'numeric',
    }).format(date);
  };

  const allUniformComplete = (uniform) => Object.values(uniform).every(Boolean);

  /* ============================================================
   * Storage
   * ============================================================ */
  function loadData() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { rosters: [], sessions: [] };
      const parsed = JSON.parse(raw);
      return {
        rosters: Array.isArray(parsed.rosters) ? parsed.rosters : [],
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      };
    } catch (e) {
      return { rosters: [], sessions: [] };
    }
  }

  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.data));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ============================================================
   * Excel / CSV parsing
   * ============================================================ */
  const normalizeKey = (value) =>
    String(value).toLowerCase().replace(/[\s_.\-()/\\]+/g, '').replace(/^\uFEFF/, '');

  const getCell = (row, aliases) => {
    const entries = Object.entries(row);
    for (const alias of aliases) {
      const match = entries.find(([key]) => normalizeKey(key) === normalizeKey(alias));
      if (match && String(match[1] == null ? '' : match[1]).trim()) return String(match[1]).trim();
    }
    return '';
  };

  const splitFullName = (value) => {
    const prefixes = ['เด็กชาย', 'เด็กหญิง', 'นาย', 'นางสาว', 'นาง', 'ด.ช.', 'ด.ญ.', 'ดช.', 'ดญ.'];
    const prefix = prefixes.find((item) => value.startsWith(item)) || '';
    const withoutPrefix = prefix ? value.slice(prefix.length).trim() : value.trim();
    const parts = withoutPrefix.split(/\s+/);
    return { prefix, firstName: parts[0] || '', lastName: parts.slice(1).join(' ') };
  };

  function parsePerson(row, fallbackNumber, isLeader) {
    const fullName = getCell(row, ['ชื่อ-นามสกุล', 'ชื่อ นามสกุล', 'fullname', 'name', 'รายชื่อ']);
    const parsed = splitFullName(fullName);
    const firstName = getCell(row, ['ชื่อ', 'firstname', 'ชื่อจริง']) || parsed.firstName;
    if (!firstName) return null;
    const typeValue = getCell(row, ['ประเภท', 'เพศ', 'membertype']).toLowerCase();

    const base = {
      prefix: getCell(row, ['คำนำหน้า', 'คำนำหน้าชื่อ', 'prefix', 'title']) || parsed.prefix,
      firstName,
      lastName: getCell(row, ['นามสกุล', 'lastname', 'สกุล']) || parsed.lastName,
    };

    if (isLeader) {
      base.role = getCell(row, ['ตำแหน่ง', 'บทบาท', 'role']) || 'ผู้กำกับลูกเสือ';
    } else {
      base.studentNo =
        Number(getCell(row, ['เลขที่', 'ลำดับ', 'no', 'number', 'studentno'])) || fallbackNumber;
      base.memberType =
        typeValue.includes('เนตร') ||
        typeValue.includes('หญิง') ||
        String(getCell(row, ['คำนำหน้า', 'prefix'])).includes('หญิง')
          ? 'guide'
          : 'scout';
    }
    return base;
  }

  function parseWorkbook(file, buffer) {
    const workbook = XLSX.read(buffer, { type: 'array' });
    const leaders = [];
    const members = [];
    let classLevel = '';
    let room = '';
    let academicYear = '';

    workbook.SheetNames.forEach((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
      const leaderSheet = /ผู้กำกับ|ครู|leader|staff/i.test(sheetName);

      rows.forEach((row) => {
        classLevel = classLevel || getCell(row, ['ระดับชั้น', 'ชั้น', 'class', 'grade']);
        room = room || getCell(row, ['ห้อง', 'room']);
        academicYear = academicYear || getCell(row, ['ปีการศึกษา', 'ปี', 'academicyear']);
        const typeValue = getCell(row, ['ประเภท', 'สถานะ', 'บทบาท', 'type', 'role']);
        const isLeader = leaderSheet || /ผู้กำกับ|ครู|leader|staff/i.test(typeValue);
        const person = parsePerson(row, members.length + 1, isLeader);
        if (!person) return;
        if (isLeader) leaders.push(person);
        else members.push(person);
      });
    });

    const uniqueLeaders = leaders.filter(
      (person, index, list) => list.findIndex((item) => personName(item) === personName(person)) === index
    );
    members.sort((a, b) => (a.studentNo || 0) - (b.studentNo || 0));

    return {
      classLevel,
      room,
      academicYear,
      sourceFileName: file.name,
      leaders: uniqueLeaders,
      members,
    };
  }

  /* ============================================================
   * Roster / records
   * ============================================================ */
  const selectedRoster = () => state.data.rosters.find((r) => r.id === state.selectedRosterId);

  function buildRecords(roster) {
    const list = [];
    roster.leaders.forEach((_, sourceIndex) =>
      list.push({ personType: 'leader', sourceIndex, attendance: 'present', uniform: completeUniform(), note: '' })
    );
    roster.members.forEach((_, sourceIndex) =>
      list.push({ personType: 'member', sourceIndex, attendance: 'present', uniform: completeUniform(), note: '' })
    );
    return list;
  }

  function setRecords(list) {
    state.records = list;
    state.recMap = new Map(list.map((r) => [`${r.personType}-${r.sourceIndex}`, r]));
  }

  function resetForRoster() {
    const roster = selectedRoster();
    setRecords(roster ? buildRecords(roster) : []);
    state.search = '';
    state.uniformEditor = null;
  }

  function selectRoster(id) {
    const exists = state.data.rosters.some((r) => r.id === id);
    state.selectedRosterId = exists ? id : (state.data.rosters[0] ? state.data.rosters[0].id : '');
    resetForRoster();
  }

  function summarize() {
    const present = state.records.filter((r) => r.attendance === 'present');
    const fullUniform = present.filter((r) => allUniformComplete(r.uniform)).length;
    return {
      total: state.records.length,
      present: present.length,
      absent: state.records.length - present.length,
      fullUniform,
      uniformIssues: present.length - fullUniform,
    };
  }

  function attendanceRows() {
    const roster = selectedRoster();
    if (!roster) return [];
    const leaderRows = roster.leaders.map((person, i) => ({
      key: `leader-${i}`, number: null, person, record: state.recMap.get(`leader-${i}`), leader: true,
    }));
    const memberRows = roster.members.map((person, i) => ({
      key: `member-${i}`,
      number: person.studentNo != null ? person.studentNo : i + 1,
      person,
      record: state.recMap.get(`member-${i}`),
      leader: false,
    }));
    const q = state.search.trim().toLowerCase();
    return leaderRows.concat(memberRows).filter(
      (row) =>
        !q ||
        personName(row.person).toLowerCase().includes(q) ||
        String(row.number == null ? '' : row.number).includes(q)
    );
  }

  /* ============================================================
   * Toast
   * ============================================================ */
  function showToast(type, message) {
    const root = $('#toast-root');
    clearTimeout(toastTimer);
    root.innerHTML = `<div class="toast ${type}" role="status">
      ${icon(type === 'success' ? 'circle-check' : 'circle-x', 20)}
      <span>${esc(message)}</span>
      <button class="toast-x" data-action="toast-close" aria-label="ปิด">${icon('x', 17)}</button>
    </div>`;
    refreshIcons();
    toastTimer = setTimeout(() => { root.innerHTML = ''; }, 3600);
  }

  /* ============================================================
   * Rendering – shell
   * ============================================================ */
  function navHtml() {
    const items = [
      ['attendance', 'clipboard-check', 'เช็กชื่อวันนี้'],
      ['import', 'file-spreadsheet', 'นำเข้ารายชื่อ'],
      ['history', 'history', 'ประวัติย้อนหลัง'],
    ];
    return items
      .map(([view, ic, label]) => `
        <button class="nav-btn ${state.view === view ? 'active' : ''}" data-action="nav" data-view="${view}">
          ${icon(ic, 19)}<span>${label}</span>
          ${view === 'history' ? `<span class="nav-badge">${state.data.sessions.length}</span>` : ''}
        </button>`)
      .join('');
  }

  function renderShell() {
    $('#nav-desktop').innerHTML = navHtml();
    $('#nav-mobile').innerHTML = navHtml();
    $('#today-label').textContent = formatThaiDate(todayISO());
    $('#view-title').textContent = TITLES[state.view];
  }

  function renderAll() {
    renderShell();
    renderMain();
    renderHistoryDetail();
    refreshIcons();
  }

  function renderMain() {
    const main = $('#main');
    if (state.view === 'attendance') {
      main.innerHTML = attendanceViewHtml();
      if (state.data.rosters.length) renderAttendanceDynamic();
    } else if (state.view === 'import') {
      main.innerHTML = importViewHtml();
      renderImportPreview();
    } else {
      main.innerHTML = historyViewHtml();
    }
    refreshIcons();
  }

  /* ============================================================
   * Attendance view
   * ============================================================ */
  function attendanceViewHtml() {
    if (state.data.rosters.length === 0) {
      return `<div class="empty-wrap"><div class="empty-card">
        <div class="empty-icon">${icon('file-spreadsheet', 36)}</div>
        <p class="empty-kicker">เริ่มต้นใช้งาน</p>
        <h2 class="empty-title">ยังไม่มีชุดรายชื่อ</h2>
        <p class="empty-text">นำเข้ารายชื่อลูกเสือ เนตรนารี และผู้กำกับจากไฟล์ Microsoft Excel เพื่อเริ่มเช็กชื่อและบันทึกข้อมูลประจำสัปดาห์</p>
        <button class="btn-primary lg" data-action="go-import">${icon('upload', 18)}นำเข้ารายชื่อแรก</button>
      </div></div>`;
    }

    const roster = selectedRoster();
    const options = state.data.rosters
      .map(
        (r) => `<option value="${esc(r.id)}" ${r.id === state.selectedRosterId ? 'selected' : ''}>${esc(r.classLevel)} ห้อง ${esc(r.room)}${r.academicYear ? ' · ปี ' + esc(r.academicYear) : ''}</option>`
      )
      .join('');

    return `<div class="stack">
      <section class="filters">
        <div class="card-field">
          <label class="field-label" for="roster-select">ระดับชั้นและห้อง</label>
          <div class="select-wrap">
            <select id="roster-select" class="input" data-input="roster">${options}</select>
            ${icon('chevron-down', 17)}
          </div>
        </div>
        <label class="card-field">
          <span class="field-label">วันที่ทำกิจกรรม</span>
          <input type="date" class="input" id="session-date" data-input="date" value="${esc(state.sessionDate)}" />
        </label>
        <label class="card-field">
          <span class="field-label">ชื่อกิจกรรม</span>
          <input class="input" id="activity-name" data-input="activity" maxlength="120" value="${esc(state.activityName)}" />
        </label>
      </section>

      <section class="summary-grid" id="att-summary"></section>

      <section class="table-card">
        <div class="table-head">
          <div>
            <h2>${esc(roster.classLevel)} ห้อง ${esc(roster.room)}</h2>
            <p>ผู้กำกับอยู่ด้านบน รายชื่อเรียงตามเลขที่</p>
          </div>
          <div class="table-tools">
            <div class="search-box">
              ${icon('search', 16)}
              <input id="att-search" data-input="search" placeholder="ค้นหาชื่อหรือเลขที่" value="${esc(state.search)}" />
            </div>
            <button class="btn-outline" data-action="all-present">ให้มาทั้งหมด</button>
          </div>
        </div>
        <div class="table-scroll">
          <table class="att-table">
            <thead>
              <tr>
                <th>เลขที่</th>
                <th>ชื่อ–นามสกุล</th>
                <th class="w-att">การมา</th>
                <th class="w-uni">เครื่องแต่งกาย</th>
                <th class="w-act"></th>
              </tr>
            </thead>
            <tbody id="att-rows"></tbody>
          </table>
        </div>
        <div class="table-foot">
          <div class="legend" id="att-legend"></div>
          <button class="btn-primary" id="save-btn" data-action="save-attendance">${icon('save', 18)}บันทึกประจำสัปดาห์</button>
        </div>
      </section>
    </div>`;
  }

  function summaryCard(label, value, detail, ic, tone) {
    return `<div class="sum-card ${tone}">
      <div>
        <p class="sum-label">${label}</p>
        <p class="sum-value">${value}</p>
        <p class="sum-detail">${detail}</p>
      </div>
      <div class="sum-icon">${icon(ic, 21)}</div>
    </div>`;
  }

  function rowHtml(row, index, rows) {
    const record = row.record;
    if (!record) return '';
    const uniformDone = allUniformComplete(record.uniform);
    const isOpen = state.uniformEditor === row.key;
    const absent = record.attendance === 'absent';
    const showLeaderDivider = row.leader && index === 0;
    const showMemberDivider = !row.leader && rows[index - 1] && rows[index - 1].leader;
    const key = esc(row.key);

    let html = '';
    if (showLeaderDivider || showMemberDivider) {
      html += `<tr><td colspan="5" class="divider-cell"><span>
        ${row.leader ? icon('user-round', 14) : icon('users', 14)}
        ${row.leader ? 'ผู้กำกับลูกเสือ' : 'ลูกเสือและเนตรนารี'}
      </span></td></tr>`;
    }

    const subLabel = row.leader
      ? esc(row.person.role || '')
      : row.person.memberType === 'guide' ? 'เนตรนารี' : 'ลูกเสือ';

    html += `<tr class="data-row ${isOpen ? 'open' : ''}">
      <td>${row.leader ? '<span class="leader-tag">ผู้กำกับ</span>' : `<span class="row-no">${esc(row.number)}</span>`}</td>
      <td>
        <div class="person-name">${esc(personName(row.person))}</div>
        <div class="person-sub">${subLabel}</div>
      </td>
      <td>
        <div class="seg">
          <button class="${!absent ? 'on-present' : ''}" data-action="set-present" data-key="${key}">${icon('check', 14)} มา</button>
          <button class="${absent ? 'on-absent' : ''}" data-action="set-absent" data-key="${key}">${icon('x', 14)} ไม่มา</button>
        </div>
      </td>
      <td>
        <button class="uni-btn ${uniformDone ? 'ok' : 'warn'}" data-action="toggle-uniform" data-key="${key}" ${absent ? 'disabled' : ''}>
          <span>${icon('shirt', 15)}${uniformDone ? 'ครบเรียบร้อย' : 'มีรายการต้องแก้ไข'}</span>
          ${icon('chevron-down', 14, isOpen ? 'rot-180' : '')}
        </button>
      </td>
      <td>
        <button class="chev-btn" data-action="toggle-uniform" data-key="${key}" aria-label="ตรวจเครื่องแต่งกาย">
          ${icon('chevron-right', 18, isOpen ? 'rot-90' : '')}
        </button>
      </td>
    </tr>`;

    if (isOpen && !absent) {
      html += `<tr class="uni-panel-row"><td></td><td colspan="4">
        <div class="uni-panel">
          <div class="uni-panel-head">
            <p>ตรวจเครื่องแต่งกายรายชิ้น</p>
            <button data-action="uniform-all" data-key="${key}">เลือกครบทั้งหมด</button>
          </div>
          <div class="uni-grid">
            ${UNIFORM_ITEMS.map((item) => {
              const on = record.uniform[item.key];
              return `<button class="uni-item ${on ? 'on' : 'off'}" data-action="uniform-item" data-key="${key}" data-item="${item.key}">
                <span class="uni-check">${on ? icon('check', 13) : icon('x', 13)}</span>${item.label}
              </button>`;
            }).join('')}
          </div>
          <input class="note-input" data-note="${key}" maxlength="300" value="${esc(record.note)}" placeholder="หมายเหตุเพิ่มเติม (ถ้ามี)" />
        </div>
      </td></tr>`;
    }
    return html;
  }

  function renderAttendanceDynamic() {
    const s = summarize();
    const summary = $('#att-summary');
    if (!summary) return;
    const pct = s.total ? Math.round((s.present / s.total) * 100) : 0;

    summary.innerHTML =
      summaryCard('รายชื่อทั้งหมด', s.total, 'รวมผู้กำกับ', 'users', 'neutral') +
      summaryCard('มา', s.present, `${pct}% ของทั้งหมด`, 'circle-check', 'green') +
      summaryCard('ไม่มา', s.absent, 'ทำเครื่องหมายแล้ว', 'circle-x', 'red') +
      summaryCard('แต่งกายครบ', s.fullUniform, s.uniformIssues ? `ต้องแก้ไข ${s.uniformIssues} คน` : 'เรียบร้อยทุกคน', 'shirt', 'gold');

    const rows = attendanceRows();
    $('#att-rows').innerHTML = rows.length
      ? rows.map((row, i) => rowHtml(row, i, rows)).join('')
      : '<tr class="no-result"><td colspan="5">ไม่พบรายชื่อที่ค้นหา</td></tr>';

    $('#att-legend').innerHTML =
      `<span class="legend-item"><span class="dot green"></span> มา ${s.present}</span>` +
      `<span class="legend-item"><span class="dot red"></span> ไม่มา ${s.absent}</span>`;

    updateSaveState();
    refreshIcons();
  }

  function updateSaveState() {
    const btn = $('#save-btn');
    if (btn) btn.disabled = !state.activityName.trim();
  }

  function saveAttendance() {
    const roster = selectedRoster();
    if (!roster) return;
    const activityName = clean(state.activityName, 120);
    if (!activityName) return showToast('error', 'กรุณาระบุชื่อกิจกรรม');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(state.sessionDate)) return showToast('error', 'วันที่ไม่ถูกต้อง');

    const records = state.records.map((rec) => {
      const isLeader = rec.personType === 'leader';
      const person = isLeader ? roster.leaders[rec.sourceIndex] : roster.members[rec.sourceIndex];
      return {
        personType: rec.personType,
        sourceIndex: rec.sourceIndex,
        number: isLeader ? undefined : (person.studentNo != null ? person.studentNo : rec.sourceIndex + 1),
        displayName: personName(person),
        attendance: rec.attendance,
        uniform: Object.assign({}, rec.uniform),
        note: clean(rec.note, 300),
      };
    });

    const present = records.filter((r) => r.attendance === 'present');
    const fullUniformCount = present.filter((r) => allUniformComplete(r.uniform)).length;

    const session = {
      id: uid(),
      sessionDate: state.sessionDate,
      activityName,
      rosterId: roster.id,
      rosterTitle: roster.title,
      classLevel: roster.classLevel,
      room: roster.room,
      createdAt: new Date().toISOString(),
      records,
      summary: {
        presentCount: present.length,
        absentCount: records.length - present.length,
        fullUniformCount,
        issueCount: present.length - fullUniformCount,
      },
    };

    const snapshot = JSON.stringify(state.data);
    state.data.sessions.push(session);
    state.data.sessions.sort(
      (a, b) => b.sessionDate.localeCompare(a.sessionDate) || b.createdAt.localeCompare(a.createdAt)
    );

    if (!persist()) {
      state.data = JSON.parse(snapshot);
      return showToast('error', 'บันทึกข้อมูลไม่สำเร็จ (เบราว์เซอร์ไม่อนุญาตให้เก็บข้อมูลหรือพื้นที่เต็ม)');
    }

    showToast('success', 'บันทึกข้อมูลประจำสัปดาห์เรียบร้อยแล้ว');
    resetForRoster();
    renderAll();
  }

  /* ============================================================
   * Import view
   * ============================================================ */
  function importViewHtml() {
    return `<div class="import-wrap stack">
      <section class="panel">
        <div class="panel-head">
          <div class="panel-head-row">
            <div>
              <h2>นำเข้ารายชื่อจาก Microsoft Excel</h2>
              <p>ระบบจะแยกผู้กำกับและเรียงรายชื่อตามเลขที่ให้อัตโนมัติ</p>
            </div>
            <button class="btn-template" data-action="download-template">${icon('download', 16)}ดาวน์โหลดไฟล์ตัวอย่าง</button>
          </div>
        </div>
        <div class="panel-body">
          <button class="dropzone" id="dropzone" data-action="pick-file">
            <div>
              <div class="drop-icon">${icon('upload', 27)}</div>
              <p class="t1">ลากไฟล์มาวาง หรือคลิกเพื่อเลือกไฟล์</p>
              <p class="t2">รองรับ .xlsx, .xls และ .csv ขนาดรายชื่อสูงสุด 500 คน</p>
            </div>
          </button>
          <div class="tips">
            ${[
              ['1', 'คอลัมน์ที่จำเป็น', 'เลขที่, ชื่อ, นามสกุล'],
              ['2', 'ข้อมูลชั้นเรียน', 'ระดับชั้น, ห้อง, ปีการศึกษา'],
              ['3', 'แยกผู้กำกับ', 'ใส่ประเภท “ผู้กำกับ” หรือแยกชีต'],
            ].map(([n, t, d]) => `<div class="tip"><span class="tip-no">${n}</span><div><p class="tt">${t}</p><p class="td">${d}</p></div></div>`).join('')}
          </div>
        </div>
      </section>
      <div id="import-preview"></div>
    </div>`;
  }

  function importSubmitDisabled() {
    const d = state.importData;
    return !d || !d.classLevel.trim() || !d.room.trim() || d.members.length === 0;
  }

  function renderImportPreview() {
    const box = $('#import-preview');
    if (!box) return;
    const d = state.importData;
    if (!d) { box.innerHTML = ''; return; }

    const leaderRows = d.leaders.slice(0, 3).map((p) => `
      <div class="mini-row"><span class="lead">ผู้กำกับ</span><span class="nm">${esc(personName(p))}</span><span class="ty">${esc(p.role)}</span></div>`).join('');
    const memberRows = d.members.slice(0, 6).map((p) => `
      <div class="mini-row"><span class="no">${esc(p.studentNo)}</span><span class="nm">${esc(personName(p))}</span><span class="ty">${p.memberType === 'guide' ? 'เนตรนารี' : 'ลูกเสือ'}</span></div>`).join('');

    box.innerHTML = `<section class="panel">
      <div class="preview-head">
        <div class="preview-file">
          <div class="file-icon">${icon('file-spreadsheet', 20)}</div>
          <div>
            <p class="fn">${esc(d.sourceFileName)}</p>
            <p class="fs">พบ ${d.members.length} รายชื่อ · ผู้กำกับ ${d.leaders.length} คน</p>
          </div>
        </div>
        <button class="close-btn" data-action="clear-import" aria-label="ล้างไฟล์">${icon('x', 18)}</button>
      </div>
      <div class="panel-body preview-body">
        <div class="fields">
          <label class="wide"><span>ชื่อชุดรายชื่อ</span><input class="input" data-import-field="title" value="${esc(d.title)}" /></label>
          <label><span>ระดับชั้น</span><input class="input" data-import-field="classLevel" value="${esc(d.classLevel)}" /></label>
          <label><span>ห้อง</span><input class="input" data-import-field="room" value="${esc(d.room)}" /></label>
          <label><span>ปีการศึกษา</span><input class="input" data-import-field="academicYear" value="${esc(d.academicYear)}" /></label>
        </div>
        <div class="mini-table">
          <div class="mini-row head"><span>เลขที่</span><span>ชื่อ–นามสกุล</span><span>ประเภท</span></div>
          ${leaderRows}${memberRows}
          ${d.members.length > 6 ? `<div class="mini-more">และอีก ${d.members.length - 6} รายชื่อ</div>` : ''}
        </div>
        <div class="preview-foot">
          <p>ตรวจสอบข้อมูลให้เรียบร้อยก่อนบันทึกชุดรายชื่อ</p>
          <button class="btn-primary" id="import-submit" data-action="submit-import" ${importSubmitDisabled() ? 'disabled' : ''}>
            ${icon('plus', 18)}บันทึกและเริ่มเช็กชื่อ
          </button>
        </div>
      </div>
    </section>`;
    refreshIcons();
  }

  async function handleFile(file) {
    if (!file) return;
    if (!/\.(xlsx|xls|csv)$/i.test(file.name)) {
      return showToast('error', 'รองรับไฟล์ .xlsx, .xls และ .csv เท่านั้น');
    }
    if (typeof XLSX === 'undefined') {
      return showToast('error', 'โหลดตัวอ่านไฟล์ Excel ไม่สำเร็จ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่');
    }
    try {
      const parsed = parseWorkbook(file, await file.arrayBuffer());
      state.importData = Object.assign({}, parsed, {
        title:
          parsed.classLevel && parsed.room
            ? `${parsed.classLevel}/${parsed.room} ปีการศึกษา ${parsed.academicYear || '-'}`
            : file.name.replace(/\.[^.]+$/, ''),
      });
      renderImportPreview();
    } catch (e) {
      showToast('error', 'อ่านไฟล์ไม่สำเร็จ กรุณาตรวจสอบรูปแบบคอลัมน์');
    }
  }

  function downloadTemplate() {
    const rows = [
      ['เลขที่', 'คำนำหน้า', 'ชื่อ', 'นามสกุล', 'ระดับชั้น', 'ห้อง', 'ปีการศึกษา', 'ประเภท', 'ตำแหน่ง'],
      ['', 'นาย', 'สมชาย', 'ใจดี', 'ม.1', '1', '2569', 'ผู้กำกับ', 'ผู้กำกับลูกเสือ'],
      ['1', 'เด็กชาย', 'ธนกฤต', 'สุขใจ', 'ม.1', '1', '2569', 'ลูกเสือ', ''],
      ['2', 'เด็กหญิง', 'ณิชา', 'แสนดี', 'ม.1', '1', '2569', 'เนตรนารี', ''],
    ];
    const csv = '\uFEFF' + rows.map((r) => r.map((c) => `"${c}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'scoutcheck-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function submitImport() {
    const d = state.importData;
    if (!d) return;
    const classLevel = clean(d.classLevel, 40);
    const room = clean(d.room, 20);
    if (!classLevel) return showToast('error', 'กรุณาระบุระดับชั้น');
    if (!room) return showToast('error', 'กรุณาระบุห้อง');

    const leaders = d.leaders.slice(0, 30).map((p) => ({
      prefix: clean(p.prefix, 30),
      firstName: clean(p.firstName, 80),
      lastName: clean(p.lastName, 80),
      role: clean(p.role, 80) || 'ผู้กำกับลูกเสือ',
    })).filter((p) => p.firstName);

    const members = d.members.slice(0, 500).map((p, i) => ({
      studentNo: Number.isInteger(Number(p.studentNo)) && Number(p.studentNo) > 0 ? Number(p.studentNo) : i + 1,
      prefix: clean(p.prefix, 30),
      firstName: clean(p.firstName, 80),
      lastName: clean(p.lastName, 80),
      memberType: p.memberType === 'guide' ? 'guide' : 'scout',
    })).filter((p) => p.firstName);

    if (members.length === 0) return showToast('error', 'ไม่พบรายชื่อนักเรียนในไฟล์');

    const roster = {
      id: uid(),
      title: clean(d.title, 120) || `${classLevel}/${room}`,
      classLevel,
      room,
      academicYear: clean(d.academicYear, 10),
      sourceFileName: clean(d.sourceFileName, 180),
      createdAt: new Date().toISOString(),
      leaders,
      members,
    };

    const snapshot = JSON.stringify(state.data);
    state.data.rosters.unshift(roster);
    if (!persist()) {
      state.data = JSON.parse(snapshot);
      return showToast('error', 'นำเข้ารายชื่อไม่สำเร็จ (เบราว์เซอร์ไม่อนุญาตให้เก็บข้อมูลหรือพื้นที่เต็ม)');
    }

    showToast('success', `นำเข้าสำเร็จ ${members.length} รายชื่อ`);
    state.importData = null;
    state.view = 'attendance';
    selectRoster(roster.id);
    renderAll();
  }

  /* ============================================================
   * History view
   * ============================================================ */
  function miniStat(label, value, color) {
    return `<div class="mini-stat"><div class="v ${color}">${value}</div><div class="l">${label}</div></div>`;
  }

  function historyViewHtml() {
    const sessions = state.data.sessions;
    if (sessions.length === 0) {
      return `<div class="empty-wrap"><div class="history-empty">
        <div class="empty-icon">${icon('archive', 34)}</div>
        <h2>ยังไม่มีประวัติการเช็กชื่อ</h2>
        <p>เมื่อบันทึกการเช็กชื่อประจำสัปดาห์ ข้อมูลสรุปและผลรายบุคคลจะปรากฏที่นี่</p>
        <button class="btn-primary lg" data-action="start-attendance">${icon('clipboard-check', 18)}เริ่มเช็กชื่อ</button>
      </div></div>`;
    }
    return `<div class="stack" style="--gap:20px">
      <div class="history-top">
        <div>
          <p class="sub">บันทึกทั้งหมด ${sessions.length} ครั้ง</p>
          <h2>ข้อมูลย้อนหลังรายสัปดาห์</h2>
        </div>
        <div class="history-search">
          ${icon('search', 17)}
          <input id="history-query" data-input="history-query" placeholder="ค้นหาชั้น ห้อง หรือกิจกรรม" value="${esc(state.historyQuery)}" />
        </div>
      </div>
      <div id="history-list"></div>
    </div>`;
  }

  function renderHistoryList() {
    const box = $('#history-list');
    if (!box) return;
    const q = state.historyQuery.toLowerCase();
    const filtered = state.data.sessions.filter((s) =>
      `${s.rosterTitle} ${s.classLevel} ${s.room} ${s.activityName}`.toLowerCase().includes(q)
    );

    if (filtered.length === 0) {
      box.innerHTML = '<div class="no-match">ไม่พบประวัติที่ตรงกับคำค้นหา</div>';
      return;
    }

    box.innerHTML = `<div class="history-grid">${filtered.map((s) => `
      <button class="history-card" data-action="open-history" data-id="${esc(s.id)}">
        <div class="history-card-inner">
          <div class="cal-icon">${icon('calendar-days', 24)}</div>
          <div class="history-info">
            <div class="history-info-top">
              <div style="min-width:0">
                <p class="d">${formatThaiDate(s.sessionDate)}</p>
                <h3>${esc(s.classLevel)} ห้อง ${esc(s.room)}</h3>
                <p class="a">${esc(s.activityName)}</p>
              </div>
              <span class="go">${icon('chevron-right', 19)}</span>
            </div>
            <div class="mini-stats">
              ${miniStat('มา', s.summary.presentCount, 'c-green')}
              ${miniStat('ไม่มา', s.summary.absentCount, 'c-red')}
              ${miniStat('แต่งกายครบ', s.summary.fullUniformCount, 'c-gold')}
              ${miniStat('ต้องแก้ไข', s.summary.issueCount, 'c-amber')}
            </div>
          </div>
        </div>
      </button>`).join('')}</div>`;
    refreshIcons();
  }

  function historyRecordHtml(record) {
    const uniformDone = allUniformComplete(record.uniform);
    const present = record.attendance === 'present';
    const issues = UNIFORM_ITEMS.filter((item) => !record.uniform[item.key]);
    return `<div class="rec">
      <div class="rec-top">
        <div class="rec-badge ${record.personType === 'leader' ? 'leader' : ''}">
          ${record.personType === 'leader' ? icon('user-round', 17) : esc(record.number)}
        </div>
        <div class="rec-main">
          <p class="n">${esc(record.displayName)}</p>
          <p class="s">${record.personType === 'leader' ? 'ผู้กำกับลูกเสือ' : 'เลขที่ ' + esc(record.number)}</p>
        </div>
        <span class="chip ${present ? 'present' : 'absent'}">${present ? 'มา' : 'ไม่มา'}</span>
        ${present ? `<span class="chip ${uniformDone ? 'uni-ok' : 'uni-warn'}">${uniformDone ? 'แต่งกายครบ' : 'มีรายการแก้ไข'}</span>` : ''}
      </div>
      ${present && !uniformDone ? `<div class="rec-issues">
        ${issues.map((item) => `<span class="issue-tag">${item.shortLabel}</span>`).join('')}
        ${record.note ? `<span class="issue-note">หมายเหตุ: ${esc(record.note)}</span>` : ''}
      </div>` : ''}
    </div>`;
  }

  function renderHistoryDetail() {
    const root = $('#history-detail-root');
    const s = state.historyDetail;
    if (!s) { root.innerHTML = ''; return; }
    root.innerHTML = `<div class="drawer-wrap">
      <button class="drawer-backdrop" data-action="close-history" aria-label="ปิดรายละเอียด"></button>
      <aside class="drawer">
        <div class="drawer-head">
          <div>
            <p class="d">${formatThaiDate(s.sessionDate)}</p>
            <h2>${esc(s.classLevel)} ห้อง ${esc(s.room)}</h2>
            <p class="a">${esc(s.activityName)}</p>
          </div>
          <button class="drawer-close" data-action="close-history" aria-label="ปิด">${icon('x', 19)}</button>
        </div>
        <div class="drawer-stats">
          ${miniStat('มา', s.summary.presentCount, 'c-green')}
          ${miniStat('ไม่มา', s.summary.absentCount, 'c-red')}
          ${miniStat('แต่งกายครบ', s.summary.fullUniformCount, 'c-gold')}
          ${miniStat('ต้องแก้ไข', s.summary.issueCount, 'c-amber')}
        </div>
        <div class="drawer-body">${s.records.map(historyRecordHtml).join('')}</div>
      </aside>
    </div>`;
    refreshIcons();
  }

  /* ============================================================
   * Navigation
   * ============================================================ */
  function navigate(view) {
    state.view = view;
    $('#mobile-nav').classList.add('hidden');
    renderShell();
    renderMain();
    if (view === 'history') renderHistoryList();
    refreshIcons();
    window.scrollTo({ top: 0 });
  }

  /* ============================================================
   * Events
   * ============================================================ */
  function updateRecord(key, updater) {
    const record = state.recMap.get(key);
    if (record) updater(record);
    renderAttendanceDynamic();
  }

  document.addEventListener('click', (event) => {
    const el = event.target.closest('[data-action]');
    if (!el) return;
    const action = el.dataset.action;
    const key = el.dataset.key;

    switch (action) {
      case 'nav': navigate(el.dataset.view); break;
      case 'go-import': navigate('import'); break;
      case 'start-attendance': navigate('attendance'); break;
      case 'open-mobile-nav': $('#mobile-nav').classList.remove('hidden'); break;
      case 'close-mobile-nav': $('#mobile-nav').classList.add('hidden'); break;
      case 'toast-close': clearTimeout(toastTimer); $('#toast-root').innerHTML = ''; break;

      case 'reload': {
        const svg = el.querySelector('svg');
        if (svg) { svg.classList.add('spin'); setTimeout(() => svg.classList.remove('spin'), 700); }
        state.data = loadData();
        selectRoster(state.selectedRosterId);
        renderAll();
        break;
      }

      case 'all-present':
        state.records.forEach((r) => { r.attendance = 'present'; r.uniform = completeUniform(); });
        renderAttendanceDynamic();
        break;

      case 'set-present':
        updateRecord(key, (r) => {
          if (r.attendance === 'absent') r.uniform = completeUniform();
          r.attendance = 'present';
        });
        break;

      case 'set-absent':
        if (state.uniformEditor === key) state.uniformEditor = null;
        updateRecord(key, (r) => { r.attendance = 'absent'; r.uniform = emptyUniform(); });
        break;

      case 'toggle-uniform':
        state.uniformEditor = state.uniformEditor === key ? null : key;
        renderAttendanceDynamic();
        break;

      case 'uniform-all':
        updateRecord(key, (r) => { r.uniform = completeUniform(); });
        break;

      case 'uniform-item':
        updateRecord(key, (r) => { r.uniform[el.dataset.item] = !r.uniform[el.dataset.item]; });
        break;

      case 'save-attendance': saveAttendance(); break;

      case 'pick-file': $('#file-input').click(); break;
      case 'download-template': downloadTemplate(); break;
      case 'clear-import': state.importData = null; renderImportPreview(); break;
      case 'submit-import': submitImport(); break;

      case 'open-history':
        state.historyDetail = state.data.sessions.find((s) => s.id === el.dataset.id) || null;
        renderHistoryDetail();
        break;
      case 'close-history':
        state.historyDetail = null;
        renderHistoryDetail();
        break;
    }
  });

  document.addEventListener('input', (event) => {
    const t = event.target;

    if (t.dataset.note) {
      const record = state.recMap.get(t.dataset.note);
      if (record) record.note = t.value;
      return;
    }

    if (t.dataset.importField && state.importData) {
      state.importData[t.dataset.importField] = t.value;
      const btn = $('#import-submit');
      if (btn) btn.disabled = importSubmitDisabled();
      return;
    }

    switch (t.dataset.input) {
      case 'date': state.sessionDate = t.value; break;
      case 'activity': state.activityName = t.value; updateSaveState(); break;
      case 'search': state.search = t.value; renderAttendanceDynamic(); break;
      case 'history-query': state.historyQuery = t.value; renderHistoryList(); break;
    }
  });

  document.addEventListener('change', (event) => {
    const t = event.target;
    if (t.dataset.input === 'roster') {
      selectRoster(t.value);
      renderMain();
    }
  });

  $('#file-input').addEventListener('change', (event) => {
    handleFile(event.target.files && event.target.files[0]);
    event.target.value = '';
  });

  /* Drag & drop for the import drop zone */
  document.addEventListener('dragenter', (e) => {
    const zone = e.target.closest && e.target.closest('#dropzone');
    if (zone) { e.preventDefault(); zone.classList.add('dragging'); }
  });
  document.addEventListener('dragover', (e) => {
    if (e.target.closest && e.target.closest('#dropzone')) e.preventDefault();
  });
  document.addEventListener('dragleave', (e) => {
    const zone = e.target.closest && e.target.closest('#dropzone');
    if (zone && !zone.contains(e.relatedTarget)) zone.classList.remove('dragging');
  });
  document.addEventListener('drop', (e) => {
    const zone = e.target.closest && e.target.closest('#dropzone');
    if (!zone) return;
    e.preventDefault();
    zone.classList.remove('dragging');
    handleFile(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    $('#mobile-nav').classList.add('hidden');
    if (state.historyDetail) { state.historyDetail = null; renderHistoryDetail(); }
  });

  /* ============================================================
   * Init
   * ============================================================ */
  function init() {
    state.sessionDate = todayISO();
    state.data = loadData();
    selectRoster('');
    renderAll();
  }

  init();
})();
