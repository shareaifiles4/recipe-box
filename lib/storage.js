// File storage on Cloudflare R2 (S3-compatible). STORAGE=memory keeps files in RAM for tests.
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const mem = new Map();
const isMem = () => process.env.STORAGE === 'memory';
let client = null;
const bucket = () => process.env.R2_BUCKET || 'recipe-box';

function s3() {
  if (!client) {
    const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env;
    if (!R2_ACCOUNT_ID || !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY) throw new Error('R2 credentials are not set');
    client = new S3Client({
      region: 'auto',
      endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    });
  }
  return client;
}

export async function putObject(key, body, mime) {
  if (isMem()) { mem.set(key, { body: Buffer.from(body), mime }); return; }
  await s3().send(new PutObjectCommand({ Bucket: bucket(), Key: key, Body: body, ContentType: mime || 'application/octet-stream' }));
}

export async function getBytes(key) {
  if (isMem()) { const o = mem.get(key); if (!o) throw new Error('not found: ' + key); return o.body; }
  const r = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  return Buffer.from(await r.Body.transformToByteArray());
}

export async function signedGetUrl(key, seconds = 3600) {
  if (isMem()) return `/__mem/${encodeURIComponent(key)}`;
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: seconds });
}

export async function signedPutUrl(key, mime, seconds = 900) {
  if (isMem()) return `/__mem-put/${encodeURIComponent(key)}`;
  return getSignedUrl(s3(), new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: mime }), { expiresIn: seconds });
}

export async function deleteObject(key) {
  if (isMem()) { mem.delete(key); return; }
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

export const _mem = mem;
