/* Event bill images are stored on the server disk; only generated file names are kept in Sheets. */
const fs = require('fs/promises');
const path = require('path');
const { v4: uuidv4 } = require('uuid');

const MAX_BYTES = 5 * 1024 * 1024;
const FORMATS = {
  jpeg: { ext: 'jpg', mime: 'image/jpeg', magic: [0xff, 0xd8, 0xff] },
  png: { ext: 'png', mime: 'image/png', magic: [0x89, 0x50, 0x4e, 0x47] },
  webp: { ext: 'webp', mime: 'image/webp', magic: [0x52, 0x49, 0x46, 0x46] }
};
const FILE_NAME = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;

const billDir = () => process.env.EVENT_BILLS_DIR || path.join(__dirname, '..', 'uploads', 'event-bills');

function decodeBillImage(dataUrl) {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl || ''));
  if (!match) throw new Error('Bill image must be a JPEG, PNG or WebP image.');
  const format = FORMATS[match[1]];
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_BYTES) throw new Error('Bill image must be smaller than 5 MB.');
  if (!format.magic.every((byte, index) => buffer[index] === byte)) throw new Error('Bill image content does not match its type.');
  return { buffer, format };
}

async function saveBillImage(dataUrl) {
  const { buffer, format } = decodeBillImage(dataUrl);
  const fileName = `${uuidv4()}.${format.ext}`;
  await fs.mkdir(billDir(), { recursive: true });
  await fs.writeFile(path.join(billDir(), fileName), buffer, { flag: 'wx' });
  return fileName;
}

function billImagePath(fileName) {
  if (!FILE_NAME.test(String(fileName || ''))) return null;
  return path.join(billDir(), fileName);
}

function billImageMime(fileName) {
  const ext = String(fileName).split('.').pop();
  return Object.values(FORMATS).find(format => format.ext === ext)?.mime || 'application/octet-stream';
}

async function deleteBillImage(fileName) {
  const filePath = billImagePath(fileName);
  if (!filePath) return;
  try { await fs.unlink(filePath); } catch (err) { if (err.code !== 'ENOENT') throw err; }
}

module.exports = { saveBillImage, deleteBillImage, billImagePath, billImageMime, decodeBillImage };
