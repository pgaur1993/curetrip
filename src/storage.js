// Storage layer: AWS (DynamoDB + S3) or local disk for testing.
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

const MODE = (process.env.STORAGE_MODE || 'aws').toLowerCase();

function safeFileName(name) {
  return String(name || 'file')
    .normalize('NFKD')
    .replace(/[^\w.\-]+/g, '_')
    .slice(-120);
}

function docKey(patientId, file) {
  return `patients/${patientId}/${crypto.randomUUID()}-${safeFileName(file.originalname)}`;
}

// ---------- AWS ----------
function createAwsStorage() {
  const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
  const {
    DynamoDBDocumentClient, PutCommand, GetCommand, ScanCommand, UpdateCommand,
  } = require('@aws-sdk/lib-dynamodb');
  const { S3Client, PutObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');

  const region = process.env.AWS_REGION;
  const table = process.env.DYNAMODB_TABLE;
  const bucket = process.env.S3_BUCKET;
  if (!region || !table || !bucket) {
    throw new Error('AWS_REGION, DYNAMODB_TABLE and S3_BUCKET must be set (see .env.example).');
  }

  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({ region }), {
    marshallOptions: { removeUndefinedValues: true },
  });
  const s3 = new S3Client({ region });

  return {
    mode: 'aws',
    async saveDocument(patientId, file) {
      const key = docKey(patientId, file);
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: file.buffer,
        ContentType: file.mimetype,
        ServerSideEncryption: 'AES256',
      }));
      return { key, bucket, name: file.originalname, type: file.mimetype, size: file.size };
    },
    async savePatient(record) {
      await ddb.send(new PutCommand({
        TableName: table,
        Item: record,
        ConditionExpression: 'attribute_not_exists(patientId)',
      }));
    },
    async listPatients() {
      // Scan is fine for thousands of records; add a GSI on createdAt if this grows large.
      const items = [];
      let ExclusiveStartKey;
      do {
        const out = await ddb.send(new ScanCommand({ TableName: table, ExclusiveStartKey }));
        items.push(...(out.Items || []));
        ExclusiveStartKey = out.LastEvaluatedKey;
      } while (ExclusiveStartKey);
      return items;
    },
    async getPatient(patientId) {
      const out = await ddb.send(new GetCommand({ TableName: table, Key: { patientId } }));
      return out.Item || null;
    },
    async updatePatient(patientId, fields) {
      const names = {};
      const values = {};
      const sets = Object.keys(fields).map((k, i) => {
        names[`#f${i}`] = k;
        values[`:v${i}`] = fields[k];
        return `#f${i} = :v${i}`;
      });
      await ddb.send(new UpdateCommand({
        TableName: table,
        Key: { patientId },
        UpdateExpression: `SET ${sets.join(', ')}`,
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ConditionExpression: 'attribute_exists(patientId)',
      }));
    },
    // Returns a short-lived (5 min) private link to the document.
    async getDocumentAccess(doc) {
      const url = await getSignedUrl(s3, new GetObjectCommand({
        Bucket: doc.bucket || bucket,
        Key: doc.key,
        ResponseContentDisposition: `inline; filename="${safeFileName(doc.name)}"`,
      }), { expiresIn: 300 });
      return { url };
    },
  };
}

// ---------- Local (testing) ----------
function createLocalStorage() {
  const root = path.join(__dirname, '..');
  return {
    mode: 'local',
    async saveDocument(patientId, file) {
      const key = docKey(patientId, file);
      const dest = path.join(root, 'uploads', key);
      await fs.mkdir(path.dirname(dest), { recursive: true });
      await fs.writeFile(dest, file.buffer);
      return { key, bucket: 'local', name: file.originalname, type: file.mimetype, size: file.size };
    },
    async savePatient(record) {
      const dir = path.join(root, 'data', 'patients');
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, `${record.patientId}.json`), JSON.stringify(record, null, 2));
    },
    async listPatients() {
      const dir = path.join(root, 'data', 'patients');
      let names = [];
      try { names = await fs.readdir(dir); } catch { return []; }
      const items = await Promise.all(names.filter((n) => n.endsWith('.json'))
        .map(async (n) => JSON.parse(await fs.readFile(path.join(dir, n), 'utf8'))));
      return items;
    },
    async getPatient(patientId) {
      if (!/^[0-9a-f-]{36}$/i.test(patientId)) return null;
      try {
        return JSON.parse(await fs.readFile(path.join(root, 'data', 'patients', `${patientId}.json`), 'utf8'));
      } catch { return null; }
    },
    async updatePatient(patientId, fields) {
      const rec = await this.getPatient(patientId);
      if (!rec) throw Object.assign(new Error('Patient not found.'), { status: 404 });
      await this.savePatient({ ...rec, ...fields });
    },
    async getDocumentAccess(doc) {
      return { filePath: path.join(root, 'uploads', doc.key) };
    },
  };
}

module.exports = MODE === 'local' ? createLocalStorage() : createAwsStorage();
