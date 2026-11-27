(() => {
  const $ = (id) => document.getElementById(id);
  const rowsEl = $('rows');
  const layout = document.querySelector('.layout');
  let patients = [];
  let statuses = [];
  let selectedId = null;

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const label = (s) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const fmtSize = (b) => (b < 1024 * 1024 ? `${Math.ceil(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

  async function api(url, opts) {
    const res = await fetch(url, opts);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }

  // ---------- List ----------
  async function load() {
    const data = await api('/api/admin/patients');
    patients = data.patients;
    if (!statuses.length) {
      statuses = data.statuses;
      $('statusFilter').insertAdjacentHTML('beforeend', statuses.map((s) => `<option value="${s}">${label(s)}</option>`).join(''));
    }
    render();
  }

  function filtered() {
    const q = $('search').value.trim().toLowerCase();
    const st = $('statusFilter').value;
    const sev = $('severityFilter').value;
    return patients.filter((p) =>
      (!st || p.status === st) &&
      (!sev || p.severity === sev) &&
      (!q || [p.fullName, p.email, p.phone, p.condition, p.city, p.country, p.patientId]
        .some((v) => String(v || '').toLowerCase().includes(q))));
  }

  function renderStats() {
    const counts = Object.fromEntries(statuses.map((s) => [s, 0]));
    patients.forEach((p) => { counts[p.status] = (counts[p.status] || 0) + 1; });
    const active = $('statusFilter').value;
    $('stats').innerHTML =
      `<button class="stat ${active ? '' : 'active'}" data-s=""><span class="n">${patients.length}</span><span class="l">All patients</span></button>` +
      statuses.map((s) => `<button class="stat ${active === s ? 'active' : ''}" data-s="${s}"><span class="n">${counts[s]}</span><span class="l">${label(s)}</span></button>`).join('');
  }

  function render() {
    renderStats();
    const list = filtered();
    $('empty').hidden = list.length > 0;
    rowsEl.innerHTML = list.map((p) => `
      <tr data-id="${esc(p.patientId)}" class="${p.patientId === selectedId ? 'selected' : ''}">
        <td><strong>${esc(p.fullName)}</strong><div class="sub">${esc(p.phone)} · ${esc(p.email)}</div></td>
        <td>${esc(p.condition)}${p.documents ? `<div class="sub">📎 ${p.documents} document${p.documents > 1 ? 's' : ''}</div>` : ''}</td>
        <td>${esc([p.city, p.country].filter(Boolean).join(', '))}</td>
        <td class="sev-${esc(p.severity)}">${esc(p.severity || '—')}</td>
        <td><span class="pill s-${esc(p.status)}">${esc(label(p.status))}</span></td>
        <td class="sub">${esc(fmtDate(p.createdAt))}</td>
      </tr>`).join('');
  }

  // ---------- Detail ----------
  function kv(obj, labels) {
    const rows = Object.entries(labels).filter(([k]) => obj?.[k]);
    if (!rows.length) return '<p class="sub">Not provided.</p>';
    return `<dl class="kv">${rows.map(([k, l]) => `<dt>${l}</dt><dd>${esc(obj[k])}</dd>`).join('')}</dl>`;
  }

  async function openDetail(id) {
    selectedId = id;
    render();
    layout.classList.add('open');
    $('detail').hidden = false;
    $('detailBody').innerHTML = '<p class="sub">Loading…</p>';
    let p;
    try {
      p = await api(`/api/admin/patients/${encodeURIComponent(id)}`);
    } catch (e) {
      $('detailBody').innerHTML = `<p class="err">${esc(e.message)}</p>`;
      return;
    }
    if (selectedId !== id) return;

    const history = (p.treatmentHistory || []).map((h) => `
      <div class="hist"><strong>${esc(h.treatment || 'Treatment')}</strong>
        <div class="sub">${esc([h.hospital, h.doctor, h.date, h.outcome].filter(Boolean).join(' · '))}</div></div>`).join('')
      || '<p class="sub">None provided.</p>';

    const docs = (p.documents || []).map((d, i) => `
      <li><a href="/api/admin/patients/${encodeURIComponent(p.patientId)}/documents/${i}" target="_blank" rel="noopener">${esc(d.name)}</a>
        <span class="sub">${esc(fmtSize(d.size || 0))}</span></li>`).join('')
      || '<li class="sub">No documents uploaded.</li>';

    $('detailBody').innerHTML = `
      <h2>${esc(p.basic?.fullName)}</h2>
      <div class="ref">Ref ${esc(p.patientId)} · submitted ${esc(fmtDate(p.createdAt))}</div>

      <h3>Case management</h3>
      <div class="manage">
        <label>Status
          <select id="statusSel">${statuses.map((s) => `<option value="${s}" ${s === (p.status || 'NEW') ? 'selected' : ''}>${label(s)}</option>`).join('')}</select>
        </label>
        <label>Internal notes
          <textarea id="notes" rows="3" placeholder="Calls, hospital matches, next steps…">${esc(p.adminNotes || '')}</textarea>
        </label>
        <div><button class="btn primary" id="saveCase" type="button">Save</button> <span id="saveMsg"></span></div>
      </div>

      <h3>Medical issue</h3>
      ${kv(p.medical, { condition: 'Condition', description: 'Symptoms', symptomsSince: 'Since', severity: 'Severity', diagnosedBy: 'Diagnosed by', preferredDestination: 'Preferred destination', currentMedications: 'Medications', allergies: 'Allergies' })}

      <h3>Documents</h3>
      <ul class="docs">${docs}</ul>

      <h3>Treatment history</h3>
      ${history}

      <h3>Basic info</h3>
      ${kv(p.basic, { dateOfBirth: 'Date of birth', gender: 'Gender', bloodGroup: 'Blood group', nationality: 'Nationality' })}

      <h3>Contact</h3>
      ${kv(p.contact, { email: 'Email', phone: 'Phone', altPhone: 'Alt. phone', preferredContact: 'Prefers', emergencyName: 'Emergency contact', emergencyRelation: 'Relationship', emergencyPhone: 'Emergency phone' })}

      <h3>Location</h3>
      ${kv(p.location, { addressLine: 'Address', city: 'City', state: 'State', country: 'Country', postalCode: 'Postal code' })}
    `;

    $('saveCase').addEventListener('click', async () => {
      const msg = $('saveMsg');
      msg.className = '';
      msg.textContent = 'Saving…';
      try {
        const out = await api(`/api/admin/patients/${encodeURIComponent(p.patientId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: $('statusSel').value, adminNotes: $('notes').value }),
        });
        const row = patients.find((x) => x.patientId === p.patientId);
        if (row) row.status = out.status;
        render();
        msg.className = 'saved';
        msg.textContent = 'Saved ✓';
      } catch (e) {
        msg.className = 'err';
        msg.textContent = e.message;
      }
    });
  }

  function closeDetail() {
    selectedId = null;
    $('detail').hidden = true;
    layout.classList.remove('open');
    render();
  }

  // ---------- Events ----------
  rowsEl.addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) openDetail(tr.dataset.id);
  });
  $('stats').addEventListener('click', (e) => {
    const b = e.target.closest('.stat');
    if (!b) return;
    $('statusFilter').value = b.dataset.s;
    render();
  });
  ['search', 'statusFilter', 'severityFilter'].forEach((id) => $(id).addEventListener('input', render));
  $('refresh').addEventListener('click', () => load().catch((e) => alert(e.message)));
  $('closeDetail').addEventListener('click', closeDetail);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && selectedId) closeDetail(); });

  load().catch((e) => {
    rowsEl.innerHTML = '';
    $('empty').hidden = false;
    $('empty').textContent = e.message;
  });
})();
