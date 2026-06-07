const STORAGE_KEY = 'wochenzettel-mvp-v20';
const ARCHIVE_VISIBLE_DAYS = 28;
const APP_CONFIG = {
  agencyEmail: '',
  customerEmail: '',
  workerEmail: '',
  emailjsPublicKey: '',
  emailjsServiceId: '',
  emailjsTemplateId: '',
  agbLink: '#'
};
const { jsPDF } = window.jspdf || {};

const state = {
  view: 'main',
  signMode: null,
  selectedArchiveId: null,
  app: {
    current: null,
    archive: [],
    protocol: []
  }
};

const el = {};
let canvas, ctx, drawing = false, lastX = 0, lastY = 0;

const DAY_NAMES = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

function defaultCurrent(now = new Date()) {
  const { start, end } = getCurrentPeriodRange(now);
  const days = [];
  for (let d = new Date(start); d <= end; d = addDays(d, 1)) {
    days.push({
      iso: toISO(d),
      day: DAY_NAMES[d.getDay()],
      date: formatDateDisplay(d),
      type: 'customer',
      from: '',
      to: '',
      breakMinutes: '',
      note: ''
    });
  }
  return {
    periodKey: `${toISO(start)}__${toISO(end)}`,
    startISO: toISO(start),
    endISO: toISO(end),
    employeeName: '',
    customerName: '',
    workLocation: '',
    employeePlace: '',
    employeeDate: '',
    customerSignerName: '',
    customerSignerRole: '',
    acceptAgb: false,
    employeeSignature: '',
    customerSignature: '',
    days
  };
}

document.addEventListener('DOMContentLoaded', () => {
  mapElements();
  loadState();
  setupCurrentPeriod();
  bindStaticInputs();
  setupSignatureModal();
  processArchiveVisibility();
  render();
});

function mapElements() {
  [
    'showMainBtn','showArchiveBtn','mainView','archiveView',
    'employeeName','customerName','workLocation','employeePlace','employeeDate',
    'customerSignerName','customerSignerRole','acceptAgb','agbLink','daysContainer','weekHours',
    'openEmployeeSignature','clearEmployeeSignature','employeeSignaturePreview',
    'openCustomerSignature','clearCustomerSignature','customerSignaturePreview',
    'sendBtn','sendHint','protocolList','archiveList','archiveEditor','archiveMeta','archiveDays','archiveHours',
    'openArchiveCustomerSignature','clearArchiveCustomerSignature','archiveCustomerSignaturePreview',
    'archiveCustomerSignerName','archiveCustomerSignerRole','finalizeArchiveBtn','closeArchiveEditorBtn',
    'signatureModal','signatureTitle','closeSignatureModal','clearSignatureCanvas','saveSignatureCanvas','signatureCanvas'
  ].forEach(id => el[id] = document.getElementById(id));
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      state.app.current = defaultCurrent(new Date());
      return;
    }
    const parsed = JSON.parse(raw);
    state.app.current = parsed.current || defaultCurrent(new Date());
    state.app.archive = Array.isArray(parsed.archive) ? parsed.archive : [];
    state.app.protocol = Array.isArray(parsed.protocol) ? parsed.protocol : [];
  } catch {
    state.app.current = defaultCurrent(new Date());
    state.app.archive = [];
    state.app.protocol = [];
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state.app));
}

function setupCurrentPeriod() {
  const fresh = defaultCurrent(new Date());
  const old = state.app.current;
  if (!old || !old.periodKey) {
    state.app.current = fresh;
    saveState();
    return;
  }
  if (old.periodKey === fresh.periodKey) {
    // merge dates only, preserve user data on same period
    const oldMap = new Map((old.days || []).map(d => [d.iso, d]));
    fresh.days = fresh.days.map(day => ({ ...day, ...(oldMap.get(day.iso) || {}) }));
    state.app.current = { ...old, days: fresh.days, periodKey: fresh.periodKey, startISO: fresh.startISO, endISO: fresh.endISO };
    saveState();
    return;
  }

  moveOldPeriodToArchiveIfNeeded(old);
  state.app.current = fresh;
  state.selectedArchiveId = null;
  saveState();
}

function moveOldPeriodToArchiveIfNeeded(old) {
  const customerDays = (old.days || []).filter(d => d.type === 'customer' && hasDayContent(d));
  if (!customerDays.length) return;
  if (old.customerSignature && old.customerSignerName?.trim()) return;

  const entry = {
    id: `arch_${old.periodKey}`,
    createdAt: new Date().toISOString(),
    visibleUntil: addDays(new Date(), ARCHIVE_VISIBLE_DAYS).toISOString(),
    weekLabel: `${formatDateDisplay(fromISO(old.startISO))} bis ${formatDateDisplay(fromISO(old.endISO))}`,
    employeeName: old.employeeName || '',
    customerName: old.customerName || '',
    workLocation: old.workLocation || '',
    employeePlace: old.employeePlace || '',
    employeeDate: old.employeeDate || '',
    employeeSignature: old.employeeSignature || '',
    customerSignature: '',
    customerSignerName: '',
    customerSignerRole: '',
    days: customerDays.map(d => ({ ...d })),
    finalSent: false
  };
  const index = state.app.archive.findIndex(a => a.id === entry.id);
  if (index >= 0) state.app.archive[index] = entry; else state.app.archive.push(entry);
  addProtocol('Archiv', APP_CONFIG.workerEmail || '-', 'ok', `Offener Kundenblock ${entry.weekLabel} ins Archiv verschoben`);
}

function processArchiveVisibility() {
  const now = new Date();
  state.app.archive = state.app.archive.filter(entry => {
    if (entry.finalSent) return false;
    const visibleUntil = new Date(entry.visibleUntil);
    if (visibleUntil >= now) return true;
    addProtocol('Archiv-Ablauf', APP_CONFIG.workerEmail || '-', 'ok', `Archiv-Eintrag ${entry.weekLabel} aus App entfernt`);
    return false;
  });
  saveState();
}

function bindStaticInputs() {
  bindInput(el.employeeName, value => state.app.current.employeeName = value);
  bindInput(el.customerName, value => state.app.current.customerName = value);
  bindInput(el.workLocation, value => state.app.current.workLocation = value);
  bindInput(el.employeePlace, value => state.app.current.employeePlace = value);
  bindInput(el.employeeDate, value => state.app.current.employeeDate = value);
  bindInput(el.customerSignerName, value => state.app.current.customerSignerName = value);
  bindInput(el.customerSignerRole, value => state.app.current.customerSignerRole = value);
  bindInput(el.archiveCustomerSignerName, value => {
    const item = selectedArchive(); if (!item) return; item.customerSignerName = value; saveState(); updateArchiveSendState();
  });
  bindInput(el.archiveCustomerSignerRole, value => {
    const item = selectedArchive(); if (!item) return; item.customerSignerRole = value; saveState();
  });

  el.acceptAgb.addEventListener('change', () => {
    state.app.current.acceptAgb = el.acceptAgb.checked;
    saveState();
    updateSendState();
  });

  el.showMainBtn.addEventListener('click', () => { state.view = 'main'; render(); });
  el.showArchiveBtn.addEventListener('click', () => { state.view = 'archive'; render(); });

  el.openEmployeeSignature.addEventListener('click', () => openSignatureModal('employee'));
  el.clearEmployeeSignature.addEventListener('click', () => {
    state.app.current.employeeSignature = ''; saveState(); renderSignaturePreviews(); updateSendState();
  });
  el.openCustomerSignature.addEventListener('click', () => openSignatureModal('customer'));
  el.clearCustomerSignature.addEventListener('click', () => {
    state.app.current.customerSignature = ''; saveState(); renderSignaturePreviews(); updateSendState();
  });

  el.openArchiveCustomerSignature.addEventListener('click', () => {
    if (!selectedArchive()) return;
    openSignatureModal('archive-customer');
  });
  el.clearArchiveCustomerSignature.addEventListener('click', () => {
    const item = selectedArchive(); if (!item) return;
    item.customerSignature = ''; saveState(); renderArchiveEditor();
  });

  el.sendBtn.addEventListener('click', handleSendCurrent);
  el.finalizeArchiveBtn.addEventListener('click', handleSendArchive);
  el.closeArchiveEditorBtn.addEventListener('click', () => { state.selectedArchiveId = null; render(); });
}

function bindInput(input, setter) {
  if (!input) return;
  input.addEventListener('input', () => {
    setter(input.value);
    saveState();
    updateSendState();
  });
}

function render() {
  renderNav();
  renderStaticFields();
  renderDays();
  renderSignaturePreviews();
  renderProtocol();
  renderArchiveList();
  renderArchiveEditor();
  updateTotals();
  updateSendState();
  el.agbLink.href = APP_CONFIG.agbLink || '#';
}

function renderNav() {
  const inMain = state.view === 'main';
  el.mainView.classList.toggle('hidden', !inMain);
  el.archiveView.classList.toggle('hidden', inMain);
  el.showMainBtn.className = `btn ${inMain ? 'btn-primary' : 'btn-secondary'}`;
  el.showArchiveBtn.className = `btn ${!inMain ? 'btn-primary' : 'btn-secondary'}`;
}

function renderStaticFields() {
  const cur = state.app.current;
  el.employeeName.value = cur.employeeName || '';
  el.customerName.value = cur.customerName || '';
  el.workLocation.value = cur.workLocation || '';
  el.employeePlace.value = cur.employeePlace || '';
  el.employeeDate.value = cur.employeeDate || '';
  el.customerSignerName.value = cur.customerSignerName || '';
  el.customerSignerRole.value = cur.customerSignerRole || '';
  el.acceptAgb.checked = !!cur.acceptAgb;
}

function renderDays() {
  el.daysContainer.innerHTML = '';
  state.app.current.days.forEach((day, index) => {
    const card = document.createElement('article');
    card.className = 'day-card';
    const status = buildStatus(day);
    card.innerHTML = `
      <div class="day-head">
        <div>
          <div class="day-title">${escapeHtml(day.day)}</div>
          <div class="day-date">${escapeHtml(day.date)}</div>
        </div>
      </div>
      <div class="grid grid-2 top-gap">
        <label>
          <span>Tagesart</span>
          <select data-index="${index}" data-field="type" class="type-select">
            <option value="customer" ${day.type === 'customer' ? 'selected' : ''}>Kundeneinsatz</option>
            <option value="internal" ${day.type === 'internal' ? 'selected' : ''}>Kein Kundeneinsatz</option>
          </select>
        </label>
        <label>
          <span>Bemerkung</span>
          <textarea rows="2" data-index="${index}" data-field="note" placeholder="Kurz notieren">${escapeHtml(day.note)}</textarea>
        </label>
      </div>
      <div class="day-grid top-gap">
        <label>
          <span>Von</span>
          <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" value="${escapeHtml(day.from)}" data-index="${index}" data-field="from" />
        </label>
        <label>
          <span>Bis</span>
          <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" value="${escapeHtml(day.to)}" data-index="${index}" data-field="to" />
        </label>
        <label>
          <span>Pause (Min.)</span>
          <input type="text" inputmode="numeric" autocomplete="off" spellcheck="false" value="${escapeHtml(day.breakMinutes)}" data-index="${index}" data-field="breakMinutes" />
        </label>
      </div>
      <div class="day-footer">
        <span class="status-text">Status: ${status}</span>
        <strong class="hours-text">${formatHours(calcHours(day.from, day.to, day.breakMinutes))}</strong>
      </div>
    `;
    el.daysContainer.appendChild(card);
    card.querySelectorAll('[data-index]').forEach(node => {
      node.addEventListener('input', handleDayInput);
      node.addEventListener('blur', handleDayBlur);
      node.addEventListener('change', handleDayChange);
    });
  });
}

function handleDayChange(e) {
  const node = e.target;
  const idx = Number(node.dataset.index);
  const field = node.dataset.field;
  if (field !== 'type') return;
  state.app.current.days[idx].type = node.value;
  saveState();
  updateTotals();
  updateSendState();
}

function handleDayInput(e) {
  const input = e.target;
  const idx = Number(input.dataset.index);
  const field = input.dataset.field;
  const day = state.app.current.days[idx];

  if (field === 'from' || field === 'to') {
    const cursorDigits = input.value.slice(0, input.selectionStart || 0).replace(/\D/g, '').length;
    const formatted = formatTypingTime(input.value);
    input.value = formatted;
    day[field] = formatted;
    const nextPos = cursorDigits <= 2 ? cursorDigits : cursorDigits + 1;
    requestAnimationFrame(() => input.setSelectionRange(nextPos, nextPos));
  } else if (field === 'breakMinutes') {
    const val = String(input.value || '').replace(/\D/g, '').slice(0, 3);
    input.value = val;
    day.breakMinutes = val;
  } else if (field === 'note') {
    day.note = input.value;
  }
  saveState();
  updateCard(input.closest('.day-card'), day);
  updateTotals();
  updateSendState();
}

function handleDayBlur(e) {
  const input = e.target;
  const idx = Number(input.dataset.index);
  const field = input.dataset.field;
  const day = state.app.current.days[idx];
  if (field === 'from' || field === 'to') {
    day[field] = normalizeTime(input.value);
    input.value = day[field];
  } else if (field === 'breakMinutes') {
    day.breakMinutes = normalizeMinutes(input.value);
    input.value = day.breakMinutes;
  }
  saveState();
  updateCard(input.closest('.day-card'), day);
  updateTotals();
  updateSendState();
}

function updateCard(card, day) {
  if (!card) return;
  const status = card.querySelector('.status-text');
  const hours = card.querySelector('.hours-text');
  if (status) status.textContent = `Status: ${buildStatus(day)}`;
  if (hours) hours.textContent = formatHours(calcHours(day.from, day.to, day.breakMinutes));
}

function buildStatus(day) {
  const any = hasDayContent(day);
  if (!any) return 'offen';
  if (day.type === 'internal') return 'intern';
  if (day.from && day.to && day.breakMinutes !== '') return 'vollständig';
  return 'unvollständig';
}

function hasDayContent(day) {
  return Boolean(day.from || day.to || day.breakMinutes || day.note);
}

function formatTypingTime(raw) {
  const digits = String(raw || '').replace(/\D/g, '').slice(0, 4);
  if (!digits) return '';
  if (digits.length <= 2) return digits;
  return `${digits.slice(0,2)}:${digits.slice(2)}`;
}

function normalizeTime(raw) {
  const text = formatTypingTime(raw);
  const digits = text.replace(/\D/g, '');
  if (digits.length !== 4) return text;
  const hh = Number(digits.slice(0,2));
  const mm = Number(digits.slice(2));
  if (hh > 23 || mm > 59) return '';
  return `${String(hh).padStart(2,'0')}:${String(mm).padStart(2,'0')}`;
}

function normalizeMinutes(raw) {
  return String(raw || '').replace(/\D/g, '').slice(0,3);
}

function calcHours(from, to, breakMinutes) {
  const a = toMinutes(from), b = toMinutes(to);
  if (Number.isNaN(a) || Number.isNaN(b) || b <= a) return 0;
  const pause = parseInt(breakMinutes || '0', 10);
  const mins = Math.max(0, b - a - (Number.isFinite(pause) ? pause : 0));
  return mins / 60;
}

function toMinutes(v) {
  if (!/^\d{2}:\d{2}$/.test(v || '')) return NaN;
  const [h,m] = v.split(':').map(Number);
  return h * 60 + m;
}

function updateTotals() {
  const total = state.app.current.days.reduce((sum, day) => sum + calcHours(day.from, day.to, day.breakMinutes), 0);
  el.weekHours.textContent = formatHours(total);
}

function renderSignaturePreviews() {
  togglePreview(el.employeeSignaturePreview, state.app.current.employeeSignature);
  togglePreview(el.customerSignaturePreview, state.app.current.customerSignature);
  const item = selectedArchive();
  togglePreview(el.archiveCustomerSignaturePreview, item ? item.customerSignature : '');
}

function togglePreview(img, src) {
  if (!img) return;
  if (src) {
    img.src = src;
    img.classList.remove('hidden');
  } else {
    img.classList.add('hidden');
    img.removeAttribute('src');
  }
}

function updateSendState() {
  const hasCustomerDays = state.app.current.days.some(d => d.type === 'customer' && hasDayContent(d));
  const workerReady = Boolean(
    state.app.current.employeePlace.trim() &&
    state.app.current.employeeDate.trim() &&
    state.app.current.employeeSignature &&
    state.app.current.acceptAgb
  );
  const customerReady = !hasCustomerDays || Boolean(
    state.app.current.customerSignature && state.app.current.customerSignerName.trim()
  );
  const hasAnyData = state.app.current.days.some(hasDayContent);
  el.sendBtn.disabled = !(hasAnyData && workerReady && customerReady);

  if (!hasAnyData) {
    el.sendHint.textContent = 'Bitte zuerst Zeiten oder Bemerkungen eintragen.';
  } else if (!workerReady) {
    el.sendHint.textContent = 'Ort, Datum, Mitarbeiter-Unterschrift und AGB-Häkchen fehlen noch.';
  } else if (!customerReady) {
    el.sendHint.textContent = 'Für Kundeneinsätze fehlen noch Kunden-Unterschrift und Name in Druckbuchstaben.';
  } else {
    el.sendHint.textContent = 'Alles vollständig. Senden ist möglich.';
  }
  updateArchiveSendState();
}

function renderProtocol() {
  el.protocolList.innerHTML = '';
  if (!state.app.protocol.length) {
    const li = document.createElement('li');
    li.className = 'protocol-item';
    li.textContent = 'Noch kein Versand erfolgt.';
    el.protocolList.appendChild(li);
    return;
  }
  [...state.app.protocol].reverse().forEach(item => {
    const li = document.createElement('li');
    li.className = `protocol-item ${item.status === 'ok' ? 'protocol-ok' : 'protocol-error'}`;
    li.innerHTML = `<strong>${escapeHtml(item.target)}</strong><br><small>${escapeHtml(item.at)} · ${escapeHtml(item.message)}</small>`;
    el.protocolList.appendChild(li);
  });
}

function renderArchiveList() {
  el.archiveList.innerHTML = '';
  const visibleItems = state.app.archive.filter(item => !item.finalSent);
  if (!visibleItems.length) {
    const div = document.createElement('div');
    div.className = 'archive-item';
    div.textContent = 'Keine offenen archivierten Wochenzettel.';
    el.archiveList.appendChild(div);
    return;
  }
  visibleItems.sort((a,b) => new Date(b.createdAt) - new Date(a.createdAt)).forEach(item => {
    const div = document.createElement('div');
    div.className = 'archive-item';
    div.innerHTML = `
      <div class="archive-item-head">
        <div>
          <strong>${escapeHtml(item.weekLabel)}</strong><br>
          <small>${escapeHtml(item.customerName || '-')} · ${escapeHtml(item.workLocation || '-')}</small>
        </div>
        <span class="archive-badge">Kunden-Unterschrift fehlt</span>
      </div>
      <p class="hint">Sichtbar bis ${formatDateDisplay(new Date(item.visibleUntil))}</p>
      <button class="btn btn-secondary open-archive-btn" data-id="${escapeHtml(item.id)}" type="button">Eintrag öffnen</button>
    `;
    el.archiveList.appendChild(div);
  });
  el.archiveList.querySelectorAll('.open-archive-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.selectedArchiveId = btn.dataset.id;
      state.view = 'archive';
      saveState();
      render();
    });
  });
}

function renderArchiveEditor() {
  const item = selectedArchive();
  if (!item) {
    el.archiveEditor.classList.add('hidden');
    return;
  }
  el.archiveEditor.classList.remove('hidden');
  el.archiveMeta.textContent = `${item.weekLabel} · ${item.customerName || '-'} · ${item.workLocation || '-'}`;
  el.archiveCustomerSignerName.value = item.customerSignerName || '';
  el.archiveCustomerSignerRole.value = item.customerSignerRole || '';
  el.archiveHours.textContent = formatHours(item.days.reduce((sum, day) => sum + calcHours(day.from, day.to, day.breakMinutes), 0));
  el.archiveDays.innerHTML = item.days.map(day => `
    <article class="day-card">
      <div class="day-head"><div><div class="day-title">${escapeHtml(day.day)}</div><div class="day-date">${escapeHtml(day.date)}</div></div></div>
      <div class="day-grid">
        <label><span>Von</span><input type="text" value="${escapeHtml(day.from)}" disabled></label>
        <label><span>Bis</span><input type="text" value="${escapeHtml(day.to)}" disabled></label>
        <label><span>Pause (Min.)</span><input type="text" value="${escapeHtml(day.breakMinutes)}" disabled></label>
      </div>
      <label class="top-gap"><span>Bemerkung</span><textarea rows="2" disabled>${escapeHtml(day.note)}</textarea></label>
      <div class="day-footer"><span class="status-text">Kundeneinsatz</span><strong class="hours-text">${formatHours(calcHours(day.from, day.to, day.breakMinutes))}</strong></div>
    </article>
  `).join('');
  togglePreview(el.archiveCustomerSignaturePreview, item.customerSignature);
  updateArchiveSendState();
}

function updateArchiveSendState() {
  const item = selectedArchive();
  if (!item) return;
  el.finalizeArchiveBtn.disabled = !(item.customerSignature && item.customerSignerName?.trim());
}

function selectedArchive() {
  return state.app.archive.find(item => item.id === state.selectedArchiveId) || null;
}

async function handleSendCurrent() {
  if (el.sendBtn.disabled) return;

  const originalText = el.sendBtn.textContent;
  el.sendBtn.disabled = true;
  el.sendBtn.textContent = 'Sende...';

  try {
    await sendCurrentTimesheetEmail();

    const hasCustomerDays = state.app.current.days.some(d => d.type === 'customer' && hasDayContent(d));
    addProtocol('Leihfirma', APP_CONFIG.agencyEmail || '-', 'ok', 'Aktuelle Periode per EmailJS gesendet');
    addProtocol('Mitarbeiter', APP_CONFIG.workerEmail || '-', 'ok', 'Mitarbeiter-Kopie per EmailJS gesendet');
    if (hasCustomerDays) addProtocol('Kunde', APP_CONFIG.customerEmail || '-', 'ok', 'Kundenkopie per EmailJS gesendet');

    saveState();
    renderProtocol();
    alert('Wochenzettel wurde per E-Mail gesendet.');
  } catch (error) {
    console.error('EmailJS Fehler:', error);
    addProtocol('EmailJS', '-', 'error', 'E-Mail-Versand fehlgeschlagen');
    saveState();
    renderProtocol();
    alert('EmailJS-Fehler. Details stehen in der Konsole.');
  } finally {
    el.sendBtn.textContent = originalText;
    updateSendState();
  }
}

function handleSendArchive() {
  const item = selectedArchive();
  if (!item || !(item.customerSignature && item.customerSignerName?.trim())) {
    alert('Bitte Kunden-Unterschrift und Name in Druckbuchstaben ergänzen.');
    return;
  }
  item.finalSent = true;
  addProtocol('Archiv', APP_CONFIG.customerEmail || '-', 'ok', `Archiv-Eintrag ${item.weekLabel} final gesendet`);
  state.selectedArchiveId = null;
  saveState();
  render();
  alert('Archiv-Eintrag wurde final gesendet und aus dem Archiv entfernt.');
}

function addProtocol(target, email, status, message) {
  state.app.protocol.push({ target, email, status, message, at: new Date().toLocaleString('de-DE') });
  saveState();
}

function setupSignatureModal() {
  canvas = el.signatureCanvas;
  ctx = canvas.getContext('2d');

  function resizeCanvas() {
    const wrap = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.max(window.devicePixelRatio || 1, 1);
    canvas.width = Math.floor(wrap.width * dpr);
    canvas.height = Math.floor(wrap.height * dpr);
    canvas.style.width = wrap.width + 'px';
    canvas.style.height = wrap.height + 'px';
    ctx.setTransform(1,0,0,1,0,0);
    ctx.scale(dpr, dpr);
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111827';
  }

  window.addEventListener('resize', resizeCanvas);
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    const p = pointerPoint(e);
    drawing = true; lastX = p.x; lastY = p.y;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drawing) return;
    e.preventDefault();
    const p = pointerPoint(e);
    ctx.beginPath(); ctx.moveTo(lastX, lastY); ctx.lineTo(p.x, p.y); ctx.stroke();
    lastX = p.x; lastY = p.y;
  });
  ['pointerup','pointercancel','pointerleave'].forEach(evt => {
    canvas.addEventListener(evt, (e) => { e.preventDefault(); drawing = false; });
  });

  el.clearSignatureCanvas.addEventListener('click', () => {
    ctx.clearRect(0,0,canvas.width,canvas.height);
  });
  el.closeSignatureModal.addEventListener('click', closeSignatureModal);
  el.saveSignatureCanvas.addEventListener('click', () => {
    if (isCanvasBlank()) { alert('Bitte zuerst unterschreiben.'); return; }
    const data = canvas.toDataURL('image/png');
    if (state.signMode === 'employee') state.app.current.employeeSignature = data;
    if (state.signMode === 'customer') state.app.current.customerSignature = data;
    if (state.signMode === 'archive-customer') {
      const item = selectedArchive(); if (item) item.customerSignature = data;
    }
    saveState();
    closeSignatureModal();
    renderSignaturePreviews();
    updateSendState();
    renderArchiveEditor();
  });
  resizeCanvas();
}

function pointerPoint(e) {
  const rect = canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

function isCanvasBlank() {
  const pixels = ctx.getImageData(0,0,canvas.width,canvas.height).data;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] !== 0) return false;
  }
  return true;
}

function openSignatureModal(mode) {
  state.signMode = mode;
  el.signatureTitle.textContent = mode === 'employee' ? 'Mitarbeiter unterschreibt' : 'Kunde unterschreibt';
  el.signatureModal.classList.remove('hidden');
  document.body.classList.add('no-scroll');
  setTimeout(() => {
    const evt = new Event('resize');
    window.dispatchEvent(evt);
    ctx.clearRect(0,0,canvas.width,canvas.height);
  }, 0);
}

function closeSignatureModal() {
  state.signMode = null;
  drawing = false;
  el.signatureModal.classList.add('hidden');
  document.body.classList.remove('no-scroll');
}

function getCurrentPeriodRange(now) {
  const today = new Date(now); today.setHours(0,0,0,0);
  const monday = mondayOf(today), sunday = addDays(monday, 6);
  const first = new Date(today.getFullYear(), today.getMonth(), 1); first.setHours(0,0,0,0);
  const last = new Date(today.getFullYear(), today.getMonth() + 1, 0); last.setHours(0,0,0,0);
  return {
    start: monday > first ? monday : first,
    end: sunday < last ? sunday : last
  };
}

function mondayOf(date) {
  const d = new Date(date); const diff = d.getDay() === 0 ? -6 : 1 - d.getDay(); d.setDate(d.getDate() + diff); d.setHours(0,0,0,0); return d;
}
function addDays(date, days) { const d = new Date(date); d.setDate(d.getDate() + days); d.setHours(0,0,0,0); return d; }
function formatDateDisplay(date) { const d = String(date.getDate()).padStart(2,'0'); const m = String(date.getMonth()+1).padStart(2,'0'); const y = date.getFullYear(); return `${d}.${m}.${y}`; }
function toISO(date) { return date.toISOString().slice(0,10); }
function fromISO(iso) { return new Date(iso + 'T00:00:00'); }
function formatHours(value) { return (Math.round((value||0)*100)/100).toFixed(2).replace('.', ',') + ' h'; }
function escapeHtml(str) {
  return String(str || '')
    .replaceAll('&','&amp;')
    .replaceAll('<','&lt;')
    .replaceAll('>','&gt;')
    .replaceAll('"','&quot;')
    .replaceAll("'", '&#39;');
}
// ===== EmailJS Versand =====

const EMAILJS_SERVICE_ID = "service_vt6b0jb";
const EMAILJS_TEMPLATE_ID = "template_rxro1ej";
const EMAILJS_PUBLIC_KEY = "G_qvagejZ2JfHBChx";

function initEmailJS() {
  if (typeof emailjs === 'undefined') {
    throw new Error('EmailJS wurde nicht geladen. Bitte index.html prüfen.');
  }

  emailjs.init({
    publicKey: EMAILJS_PUBLIC_KEY
  });
}

function formatIsoDateForMail(iso) {
  if (!iso) return '-';
  const parts = String(iso).split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function formatHoursForMail(value) {
  return (Math.round((value || 0) * 100) / 100).toFixed(2).replace('.', ',') + ' Std.';
}

function getDayByName(days, name) {
  return (days || []).find(day => day.day === name) || null;
}

function formatDayForMail(day) {
  if (!day || !hasDayContent(day)) {
    return 'frei';
  }

  const parts = [];
  if (day.type === 'internal') {
    parts.push('Kein Kundeneinsatz');
  }

  if (day.from || day.to || day.breakMinutes) {
    const from = day.from || '-';
    const to = day.to || '-';
    const pause = day.breakMinutes || '0';
    const hours = formatHoursForMail(calcHours(day.from, day.to, day.breakMinutes));
    parts.push(`${from} - ${to} / Pause ${pause} Min. / ${hours}`);
  }

  if (day.note) {
    parts.push(`Bemerkung: ${day.note}`);
  }

  return parts.join(' / ') || 'frei';
}

function buildEmailDataFromCurrent() {
  const current = state.app.current || defaultCurrent(new Date());
  const days = current.days || [];

  const totalHours = days.reduce((sum, day) => sum + calcHours(day.from, day.to, day.breakMinutes), 0);
  const hasCustomerDays = days.some(day => day.type === 'customer' && hasDayContent(day));
  const notes = days
    .filter(day => day.note && day.note.trim())
    .map(day => `${day.day}: ${day.note.trim()}`)
    .join('\n') || '-';

  let customerSignatureStatus = 'nicht erforderlich';
  if (hasCustomerDays) {
    customerSignatureStatus = current.customerSignature
      ? `vorhanden${current.customerSignerName ? ' / ' + current.customerSignerName : ''}`
      : 'fehlt';
  }

  const employeeSignatureStatus = current.employeeSignature
    ? `vorhanden${current.employeePlace || current.employeeDate ? ' / ' + [current.employeePlace, current.employeeDate].filter(Boolean).join(', ') : ''}`
    : 'fehlt';

  return {
    employee_name: current.employeeName || '-',
    week_range: `${formatIsoDateForMail(current.startISO)} bis ${formatIsoDateForMail(current.endISO)}`,
    customer_name: current.customerName || '-',
    work_location: current.workLocation || '-',

    Montag_Arbeitszeit: formatDayForMail(getDayByName(days, 'Montag')),
    Dienstag_Arbeitszeit: formatDayForMail(getDayByName(days, 'Dienstag')),
    Mittwoch_Arbeitszeit: formatDayForMail(getDayByName(days, 'Mittwoch')),
    Donnerstag_Arbeitszeit: formatDayForMail(getDayByName(days, 'Donnerstag')),
    Freitag_Arbeitszeit: formatDayForMail(getDayByName(days, 'Freitag')),
    Samstag_Arbeitszeit: formatDayForMail(getDayByName(days, 'Samstag')),
    Sonntag_Arbeitszeit: formatDayForMail(getDayByName(days, 'Sonntag')),

    Gesamtstunden: formatHoursForMail(totalHours),
    notes: notes,
    customer_signature_status: customerSignatureStatus,
    employee_signature_status: employeeSignatureStatus
  };
}

async function sendCurrentTimesheetEmail() {
  initEmailJS();
  const emailData = buildEmailDataFromCurrent();
  return emailjs.send(EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, emailData);
}

async function sendEmailJSCurrentFromTestButton() {
  try {
    await sendCurrentTimesheetEmail();
    alert('EmailJS-Mail mit aktuellen Wochenzettel-Daten wurde gesendet.');
  } catch (error) {
    console.error('EmailJS Fehler:', error);
    alert('EmailJS-Fehler. Details stehen in der Konsole.');
  }
}

window.addEventListener('load', function () {
  const existingButton = document.getElementById('emailjsDebugSendBtn');
  if (existingButton) return;

  const testButton = document.createElement('button');
  testButton.id = 'emailjsDebugSendBtn';
  testButton.textContent = 'EmailJS aktuelle Daten senden';
  testButton.type = 'button';
  testButton.style.position = 'fixed';
  testButton.style.bottom = '20px';
  testButton.style.right = '20px';
  testButton.style.zIndex = '9999';
  testButton.style.padding = '12px 16px';
  testButton.style.fontSize = '16px';
  testButton.style.background = '#111';
  testButton.style.color = '#fff';
  testButton.style.border = 'none';
  testButton.style.borderRadius = '8px';
  testButton.style.cursor = 'pointer';

  testButton.addEventListener('click', sendEmailJSCurrentFromTestButton);
  document.body.appendChild(testButton);
});
