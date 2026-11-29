import { Router } from 'express';
import multer from 'multer';
import rateLimit from 'express-rate-limit';
import { auth } from '../middleware/auth.js';
import { bad } from '../lib/http.js';
import { niroConfigured, niroTranscribeAudio } from '../lib/niro.js';

// Modo Auto de los músicos: el teléfono graba de a trozos cortos lo que se canta y acá se transcribe con Niro IA.
const r = Router();
r.use(auth);

const audioUpload = multer({
  storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => /^(audio|video)\//.test(file.mimetype) ? cb(null, true) : cb(bad('Se esperaba un audio'))
});
// Un trozo cada ~2,5 s mientras se canta: hasta 40 por minuto por persona (cada llamada consume créditos de Niro).
const limiter = rateLimit({ windowMs: 60 * 1000, limit: 40, keyGenerator: req => req.user.id, standardHeaders: true, legacyHeaders: false,
  message: { error: 'Demasiados audios seguidos.' } });

r.get('/status', (_req, res) => res.json({ ai: niroConfigured() }));

const lastLog = new Map();
r.post('/transcribe', limiter, audioUpload.single('file'), async (req, res) => {
  if (!req.file) throw bad('Falta el audio');
  const started = Date.now();
  const out = await niroTranscribeAudio(req.file.buffer, req.file.originalname || 'audio.webm', req.file.mimetype);
  // Registro para verificar el flujo (Registros del sitio): qué se escuchó, de quién y cuánto tardó.
  const who = req.user.fullName || req.user.email || req.user.id;
  const now = Date.now();
  if (out.text || now - (lastLog.get(who) || 0) > 30000) {
    lastLog.set(who, now);
    console.log(`[voz] ${who}: ${out.text ? `«${out.text.slice(0, 160)}»` : '(sin voz)'} · ${Math.round(req.file.size / 1024)} KB ${req.file.mimetype} · ${now - started} ms`);
  }
  res.json({ text: out.text, ms: now - started });
});

export default r;
