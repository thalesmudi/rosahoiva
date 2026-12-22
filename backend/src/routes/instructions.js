const express = require('express');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const multer = require('multer');
const defaultPrisma = require('../prisma');
const { authMiddleware: defaultAuth, adminOnly: defaultAdmin } = require('../middleware/auth');

const UPLOAD_DIR = path.join(__dirname, '..', '..', 'uploads');
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const TYPES = new Map([
  ['.pdf', new Set(['application/pdf'])],
  ['.txt', new Set(['text/plain'])],
  ['.md', new Set(['text/markdown', 'text/plain'])]
]);

function safeDisplayName(value) {
  const base = path.basename(String(value || '').replace(/\\/g, '/'));
  return base.replace(/[\u0000-\u001f\u007f]/g, '').replace(/[^a-zA-Z0-9._ -]/g, '_').slice(0, 180) || 'instruction-file';
}

function isAllowedFile(file) {
  const extension = path.extname(file.originalname || '').toLowerCase();
  return TYPES.has(extension) && TYPES.get(extension).has(String(file.mimetype || '').toLowerCase());
}

function validUploadedContent(filePath, originalName) {
  const extension = path.extname(originalName || '').toLowerCase();
  const buffer = fs.readFileSync(filePath);
  if (extension === '.pdf') return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  return !buffer.includes(0);
}

function publicInstruction(instruction) {
  if (!instruction) return instruction;
  return {
    ...instruction,
    fileUrl: instruction.fileUrl ? `/api/instructions/${instruction.id}/file` : null,
    fileName: instruction.fileName ? safeDisplayName(instruction.fileName) : null
  };
}

function resolveStoredFile(fileUrl, uploadDir) {
  if (typeof fileUrl !== 'string' || !fileUrl) return null;
  const normalized = fileUrl.replace(/\\/g, '/');
  let storedName;
  if (/^\/uploads\/[A-Za-z0-9._-]+$/.test(normalized)) storedName = normalized.slice('/uploads/'.length);
  else if (/^[A-Za-z0-9._-]+$/.test(normalized)) storedName = normalized;
  if (!storedName || storedName === '.' || storedName === '..') {
    return null;
  }
  const root = path.resolve(uploadDir);
  const candidate = path.resolve(root, storedName);
  return candidate.startsWith(`${root}${path.sep}`) ? candidate : null;
}

function createInstructionsRouter({
  io = { emit() {} },
  prisma = defaultPrisma,
  authMiddleware = defaultAuth,
  adminOnly = defaultAdmin,
  uploadDir = UPLOAD_DIR
} = {}) {
  fs.mkdirSync(uploadDir, { recursive: true });
  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, uploadDir),
    filename: (_req, file, cb) => cb(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`)
  });
  const upload = multer({
    storage,
    limits: { fileSize: MAX_FILE_SIZE, files: 1, fields: 10, fieldSize: 64 * 1024 },
    fileFilter: (_req, file, cb) => cb(isAllowedFile(file) ? null : new Error('Vain kelvolliset PDF-, TXT- ja MD-tiedostot sallitaan'), isAllowedFile(file))
  });
  const router = express.Router();

  router.get('/', authMiddleware, async (req, res, next) => {
    try {
      const instructions = await prisma.instruction.findMany({
        orderBy: { createdAt: 'desc' },
        include: {
          receipts: req.user.role === 'ADMIN'
            ? { include: { user: { select: { id: true, name: true, username: true } } }, orderBy: { readAt: 'desc' } }
            : { where: { userId: req.user.id } }
        }
      });
      const totalNurses = req.user.role === 'ADMIN' ? await prisma.user.count({ where: { role: 'HOITAJA' } }) : undefined;
      return res.json({ instructions: instructions.map(publicInstruction), totalNurses });
    } catch (err) { return next(err); }
  });

  router.post('/', authMiddleware, adminOnly, (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (err) return res.status(err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE' ? 413 : 400)
        .json({ error: err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE' ? 'Tiedosto ylittÃ¤Ã¤ sallitun koon' : 'Tiedosto ei ole sallittua tyyppiÃ¤ tai lomake on virheellinen' });
      next();
    });
  }, async (req, res, next) => {
    try {
      const { title, category, content } = req.body || {};
      const cleanTitle = typeof title === 'string' ? title.trim() : '';
      const cleanContent = typeof content === 'string' ? content.trim() : '';
      if (!cleanTitle || cleanTitle.length > 200 || (!cleanContent && !req.file) || cleanContent.length > 50000) {
        if (req.file) fs.rmSync(req.file.path, { force: true });
        return res.status(400).json({ error: 'Otsikko ja kelvollinen sisÃ¤ltÃ¶ tai tiedosto vaaditaan' });
      }

      if (req.file && !validUploadedContent(req.file.path, req.file.originalname)) {
        fs.rmSync(req.file.path, { force: true });
        return res.status(400).json({ error: 'Tiedoston sisÃ¤ltÃ¶ ei vastaa ilmoitettua tyyppiÃ¤' });
      }

      let textContent = cleanContent || null;
      if (!textContent && req.file && ['.txt', '.md'].includes(path.extname(req.file.originalname).toLowerCase())) {
        textContent = fs.readFileSync(req.file.path, 'utf8');
        if (textContent.length > 50000) {
          fs.rmSync(req.file.path, { force: true });
          return res.status(400).json({ error: 'Tekstitiedosto ylittÃ¤Ã¤ sallitun sisÃ¤llÃ¶n pituuden' });
        }
      }

      const id = randomUUID();
      const instruction = await prisma.instruction.create({
        data: {
          id,
          title: cleanTitle,
          category: typeof category === 'string' && category.trim() ? category.trim().slice(0, 100) : 'Yleinen',
          content: textContent,
          fileUrl: req.file ? req.file.filename : null,
          fileName: req.file ? safeDisplayName(req.file.originalname) : null,
          fileType: req.file?.mimetype || null
        },
        include: { receipts: true }
      });
      const result = publicInstruction(instruction);
      io.emit('new_instruction', result);
      return res.status(201).json(result);
    } catch (err) {
      if (req.file) fs.rmSync(req.file.path, { force: true });
      return next(err);
    }
  });

  router.get('/:id/file', authMiddleware, async (req, res, next) => {
    try {
      const instruction = await prisma.instruction.findUnique({ where: { id: req.params.id } });
      if (!instruction || !instruction.fileUrl) return res.status(404).json({ error: 'Tiedostoa ei lÃ¶ytynyt' });
      const filePath = resolveStoredFile(instruction.fileUrl, uploadDir);
      if (!filePath || !fs.existsSync(filePath)) return res.status(404).json({ error: 'Tiedostoa ei lÃ¶ytynyt' });
      res.set('X-Content-Type-Options', 'nosniff');
      res.set('Content-Security-Policy', "default-src 'none'; sandbox");
      return res.download(filePath, safeDisplayName(instruction.fileName || path.basename(filePath)), (err) => {
        if (err && !res.headersSent) next(err);
      });
    } catch (err) { return next(err); }
  });

  router.post('/:id/ack', authMiddleware, async (req, res, next) => {
    try {
      const exists = await prisma.instruction.findUnique({ where: { id: req.params.id } });
      if (!exists) return res.status(404).json({ error: 'Ohjetta ei lÃ¶ytynyt' });
      const receipt = await prisma.readReceipt.upsert({
        where: { instructionId_userId: { instructionId: req.params.id, userId: req.user.id } },
        update: { readAt: new Date() },
        create: { instructionId: req.params.id, userId: req.user.id },
        include: { user: { select: { id: true, name: true, username: true } } }
      });
      io.to('admins').emit('instruction_acknowledged', { instructionId: req.params.id, receipt });
      return res.json(receipt);
    } catch (err) { return next(err); }
  });

  router.delete('/:id', authMiddleware, adminOnly, async (req, res, next) => {
    try {
      const inst = await prisma.instruction.findUnique({ where: { id: req.params.id } });
      if (!inst) return res.status(404).json({ error: 'Ohjetta ei lÃ¶ytynyt' });
      await prisma.instruction.delete({ where: { id: req.params.id } });
      const filePath = resolveStoredFile(inst.fileUrl, uploadDir);
      if (filePath) fs.rmSync(filePath, { force: true });
      return res.json({ deleted: true });
    } catch (err) { return next(err); }
  });
  return router;
}

module.exports = createInstructionsRouter;
module.exports.safeDisplayName = safeDisplayName;
module.exports.isAllowedFile = isAllowedFile;
module.exports.validUploadedContent = validUploadedContent;
module.exports.resolveStoredFile = resolveStoredFile;
