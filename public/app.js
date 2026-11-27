(() => {
  const form = document.getElementById('patientForm');
  const steps = [...form.querySelectorAll('.step')];
  const stepper = document.getElementById('stepper');
  const prevBtn = document.getElementById('prevBtn');
  const nextBtn = document.getElementById('nextBtn');
  const submitBtn = document.getElementById('submitBtn');
  const errorBox = document.getElementById('formError');
  const historyList = document.getElementById('historyList');
  const historyTpl = document.getElementById('historyTpl');
  const fileInput = document.getElementById('fileInput');
  const fileListEl = document.getElementById('fileList');
  const dropzone = document.getElementById('dropzone');

  const MAX_FILES = 10;
  const MAX_MB = 10;
  const ALLOWED_EXT = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'doc', 'docx'];
  let current = 0;
  let files = [];

  // ---------- Stepper ----------
  stepper.innerHTML = steps.map((s) => `<li>${s.dataset.title}</li>`).join('');
  const dots = [...stepper.children];

  function show(i) {
    current = i;
    steps.forEach((s, n) => (s.hidden = n !== i));
    dots.forEach((d, n) => {
      d.classList.toggle('active', n === i);
      d.classList.toggle('done', n < i);
    });
    prevBtn.style.visibility = i === 0 ? 'hidden' : 'visible';
    nextBtn.hidden = i === steps.length - 1;
    submitBtn.hidden = i !== steps.length - 1;
    hideError();
  }

  function showError(msg) {
    errorBox.textContent = msg;
    errorBox.hidden = false;
  }
  function hideError() { errorBox.hidden = true; }

  function validateStep(i) {
    const fields = [...steps[i].querySelectorAll('input, select, textarea')];
    let firstBad = null;
    fields.forEach((f) => {
      const ok = f.checkValidity();
      f.classList.toggle('invalid', !ok);
      if (!ok && !firstBad) firstBad = f;
    });
    if (firstBad) {
      firstBad.focus();
      showError(firstBad.type === 'checkbox'
        ? 'Please give your consent to continue.'
        : 'Please fill in the highlighted fields correctly.');
      return false;
    }
    return true;
  }

  form.addEventListener('input', (e) => {
    if (e.target.classList.contains('invalid') && e.target.checkValidity()) {
      e.target.classList.remove('invalid');
    }
  });

  nextBtn.addEventListener('click', () => {
    if (validateStep(current)) {
      show(current + 1);
      form.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  prevBtn.addEventListener('click', () => show(current - 1));

  // ---------- Treatment history ----------
  function addHistory() {
    const node = historyTpl.content.firstElementChild.cloneNode(true);
    node.querySelector('.remove').addEventListener('click', () => node.remove());
    historyList.appendChild(node);
  }
  document.getElementById('addHistory').addEventListener('click', addHistory);
  addHistory();

  // ---------- Files ----------
  const fmtSize = (b) => (b < 1024 * 1024 ? `${Math.ceil(b / 1024)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

  function addFiles(list) {
    hideError();
    for (const f of list) {
      const ext = f.name.split('.').pop().toLowerCase();
      if (!ALLOWED_EXT.includes(ext)) { showError(`"${f.name}" is not an allowed file type.`); continue; }
      if (f.size > MAX_MB * 1024 * 1024) { showError(`"${f.name}" is larger than ${MAX_MB} MB.`); continue; }
      if (files.length >= MAX_FILES) { showError(`You can upload at most ${MAX_FILES} files.`); break; }
      if (files.some((x) => x.name === f.name && x.size === f.size)) continue;
      files.push(f);
    }
    renderFiles();
  }

  function renderFiles() {
    fileListEl.innerHTML = '';
    files.forEach((f, i) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = f.name;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = fmtSize(f.size);
      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'link';
      rm.textContent = 'Remove';
      rm.addEventListener('click', () => { files.splice(i, 1); renderFiles(); });
      li.append(name, meta, rm);
      fileListEl.appendChild(li);
    });
  }

  fileInput.addEventListener('change', () => { addFiles(fileInput.files); fileInput.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach((ev) => dropzone.addEventListener(ev, (e) => { e.preventDefault(); dropzone.classList.remove('drag'); }));
  dropzone.addEventListener('drop', (e) => addFiles(e.dataTransfer.files));

  // ---------- Collect + submit ----------
  function collect() {
    const data = { basic: {}, contact: {}, location: {}, medical: {} };
    form.querySelectorAll('[name]').forEach((el) => {
      if (el.name === 'consent') return;
      const [section, key] = el.name.split('.');
      if (data[section]) data[section][key] = el.value;
    });
    data.treatmentHistory = [...historyList.querySelectorAll('.history-item')].map((item) => {
      const h = {};
      item.querySelectorAll('[data-f]').forEach((el) => (h[el.dataset.f] = el.value));
      return h;
    });
    data.consent = form.elements.consent.checked;
    return data;
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    for (let i = 0; i < steps.length; i++) {
      if (!validateStep(i)) { show(i); validateStep(i); return; }
    }

    const fd = new FormData();
    fd.append('payload', JSON.stringify(collect()));
    files.forEach((f) => fd.append('documents', f, f.name));

    submitBtn.disabled = true;
    submitBtn.textContent = 'Uploading…';
    try {
      const res = await fetch('/api/patients', { method: 'POST', body: fd });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not save your details.');
      document.getElementById('refId').textContent = body.patientId;
      form.hidden = true;
      stepper.hidden = true;
      document.getElementById('success').hidden = false;
    } catch (err) {
      showError(err.message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Submit securely';
    }
  });

  document.getElementById('newForm').addEventListener('click', () => {
    form.reset();
    files = [];
    renderFiles();
    historyList.innerHTML = '';
    addHistory();
    form.hidden = false;
    stepper.hidden = false;
    document.getElementById('success').hidden = true;
    show(0);
  });

  show(0);
})();
