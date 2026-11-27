require('dotenv').config();
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const storage = require('./src/storage');

const app = express();
app.disable('x-powered-by');
app.use(helmet());
app.use(express.static(path.join(__dirname, 'public')));

// ---------- File upload rules ----------
const MAX_FILE_MB = 10;
const MAX_FILES = 10;
const ALLOWED_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_MB * 1024 * 1024, files: MAX_FILES, fields: 5 },
  fileFilter: (req, file, cb) => {
    if (ALLOWED_TYPES.has(file.mimetype)) return cb(null, true);
    const err = new Error(`"${file.originalname}" is not an allowed file type (PDF, JPG, PNG, WEBP, DOC, DOCX).`);
    err.status = 400;
    cb(err);
  },
});

// ---------- Validation / cleaning ----------
const SECTIONS = {
  basic: ['fullName', 'dateOfBirth', 'gender', 'bloodGroup', 'nationality'],
  contact: ['email', 'phone', 'altPhone', 'preferredContact', 'emergencyName', 'emergencyRelation', 'emergencyPhone'],
  location: ['addressLine', 'city', 'state', 'country', 'postalCode'],
  medical: ['condition', 'description', 'symptomsSince', 'severity', 'diagnosedBy', 'preferredDestination', 'currentMedications', 'allergies'],
};
const HISTORY_FIELDS = ['hospital', 'doctor', 'treatment', 'date', 'outcome'];
const MAX_LEN = 2000;

const str = (v) => (typeof v === 'string' ? v.trim().slice(0, MAX_LEN) : '');

function clean(data) {
  const out = {};
  for (const [section, fields] of Object.entries(SECTIONS)) {
    const src = data[section] || {};
    out[section] = Object.fromEntries(fields.map((f) => [f, str(src[f])]));
  }
  out.treatmentHistory = (Array.isArray(data.treatmentHistory) ? data.treatmentHistory : [])
    .slice(0, 20)
    .map((h) => Object.fromEntries(HISTORY_FIELDS.map((f) => [f, str(h && h[f])])))
    .filter((h) => Object.values(h).some(Boolean));
  out.consent = data.consent === true;
  return out;
}

function validate(rec) {
  const errors = [];
  if (!rec.basic.fullName) errors.push('Full name is required.');
  if (!rec.basic.dateOfBirth) errors.push('Date of birth is required.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rec.contact.email)) errors.push('A valid email is required.');
  if (!/^\+?[\d\s\-()]{7,20}$/.test(rec.contact.phone)) errors.push('A valid phone number is required.');
  if (!rec.location.city || !rec.location.country) errors.push('City and country are required.');
  if (!rec.medical.condition) errors.push('Please describe the medical issue.');
  if (!rec.consent) errors.push('Consent is required to store your medical data.');
  return errors;
}

// ---------- Routes ----------
app.post('/api/patients', upload.array('documents', MAX_FILES), async (req, res, next) => {
  try {
    let raw;
    try {
      raw = JSON.parse(req.body.payload || '{}');
    } catch {
      return res.status(400).json({ error: 'Invalid form data.' });
    }
    const rec = clean(raw);
    const errors = validate(rec);
    if (errors.length) return res.status(400).json({ error: errors.join(' ') });

    const patientId = crypto.randomUUID();
    const documents = [];
    for (const file of req.files || []) {
      documents.push(await storage.saveDocument(patientId, file));
    }

    await storage.savePatient({
      patientId,
      createdAt: new Date().toISOString(),
      status: 'NEW',
      ...rec,
      documents,
    });

    res.status(201).json({ patientId, documentsUploaded: documents.length });
  } catch (err) {
    next(err);
  }
});

app.get('/api/health', (req, res) => res.json({ ok: true, storage: storage.mode }));

// ---------- Admin (password protected) ----------
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const STATUSES = ['NEW', 'CONTACTED', 'IN_REVIEW', 'IN_TREATMENT', 'CLOSED'];

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function requireAdmin(req, res, next) {
  if (!ADMIN_PASSWORD) {
    return res.status(503).send('Admin is disabled. Set ADMIN_PASSWORD in .env to enable it.');
  }
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString();
    const i = decoded.indexOf(':');
    const user = decoded.slice(0, i);
    const pass = decoded.slice(i + 1);
    if (i > -1 && safeEqual(user, ADMIN_USER) & safeEqual(pass, ADMIN_PASSWORD)) {
      res.set('Cache-Control', 'no-store');
      return next();
    }
  }
  res.set('WWW-Authenticate', 'Basic realm="CureTrip Admin", charset="UTF-8"');
  res.status(401).send('Authentication required.');
}

app.use('/admin', requireAdmin, express.static(path.join(__dirname, 'admin')));
app.use('/api/admin', requireAdmin, express.json({ limit: '20kb' }));

app.get('/api/admin/patients', async (req, res, next) => {
  try {
    const items = await storage.listPatients();
    const rows = items.map((p) => ({
      patientId: p.patientId,
      createdAt: p.createdAt,
      status: p.status || 'NEW',
      fullName: p.basic?.fullName,
      email: p.contact?.email,
      phone: p.contact?.phone,
      city: p.location?.city,
      country: p.location?.country,
      condition: p.medical?.condition,
      severity: p.medical?.severity,
      documents: (p.documents || []).length,
    })).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    res.json({ patients: rows, statuses: STATUSES });
  } catch (err) { next(err); }
});

app.get('/api/admin/patients/:id', async (req, res, next) => {
  try {
    const p = await storage.getPatient(req.params.id);
    if (!p) return res.status(404).json({ error: 'Patient not found.' });
    res.json(p);
  } catch (err) { next(err); }
});

app.patch('/api/admin/patients/:id', async (req, res, next) => {
  try {
    const fields = {};
    if (req.body.status !== undefined) {
      if (!STATUSES.includes(req.body.status)) return res.status(400).json({ error: 'Invalid status.' });
      fields.status = req.body.status;
    }
    if (req.body.adminNotes !== undefined) fields.adminNotes = str(req.body.adminNotes);
    if (!Object.keys(fields).length) return res.status(400).json({ error: 'Nothing to update.' });
    fields.updatedAt = new Date().toISOString();
    await storage.updatePatient(req.params.id, fields);
    res.json({ ok: true, ...fields });
  } catch (err) {
    if (err.name === 'ConditionalCheckFailedException') err.status = 404;
    if (err.status === 404) return res.status(404).json({ error: 'Patient not found.' });
    next(err);
  }
});

// Opens a document. Only documents recorded on the patient can be reached.
app.get('/api/admin/patients/:id/documents/:index', async (req, res, next) => {
  try {
    const p = await storage.getPatient(req.params.id);
    const doc = p && (p.documents || [])[Number(req.params.index)];
    if (!doc) return res.status(404).send('Document not found.');
    const access = await storage.getDocumentAccess(doc);
    if (access.url) return res.redirect(access.url);
    res.type(doc.type || 'application/octet-stream');
    res.sendFile(access.filePath, {
      headers: { 'Content-Disposition': `inline; filename="${encodeURIComponent(doc.name)}"` },
    });
  } catch (err) { next(err); }
});

// ---------- Errors ----------
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE'
      ? `Each file must be under ${MAX_FILE_MB} MB.`
      : err.code === 'LIMIT_FILE_COUNT'
        ? `You can upload at most ${MAX_FILES} files.`
        : err.message;
    return res.status(400).json({ error: msg });
  }
  if (err.status === 400) return res.status(400).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong while saving. Please try again.' });
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, () => {
  console.log(`CureTrip running on http://localhost:${PORT} (storage: ${storage.mode})`);
});
