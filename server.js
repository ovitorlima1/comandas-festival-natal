import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { createStore, ValidationError } from './db.js';
import { visaoAtiva, lerNumeroComIA } from './visao.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('comandas:' + APP_PASSWORD).digest('hex');
const COOKIE = 'comandas_sessao';

const store = await createStore();
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '3mb' }));

// ------------------------------------------------------------ senha opcional
const token = () => crypto.createHmac('sha256', SECRET).update(APP_PASSWORD).digest('hex');

function readCookie(req, name) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function authed(req) {
  if (!APP_PASSWORD) return true;
  const got = readCookie(req, COOKIE);
  const want = token();
  return !!got && got.length === want.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

app.get('/api/sessao', (req, res) =>
  res.json({ protegido: !!APP_PASSWORD, autenticado: authed(req), ia: visaoAtiva }));

app.post('/api/login', (req, res) => {
  const senha = String(req.body?.senha || '');
  const ok = APP_PASSWORD && senha.length === APP_PASSWORD.length &&
    crypto.timingSafeEqual(Buffer.from(senha), Buffer.from(APP_PASSWORD));
  if (!ok) return res.status(401).json({ erro: 'Senha incorreta.' });
  const secure = req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${token()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${secure}`);
  res.json({ ok: true });
});

app.post('/api/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

app.use('/api', (req, res, next) => (authed(req) ? next() : res.status(401).json({ erro: 'Faça login.' })));

// ------------------------------------------------------------ comandas
const wrap = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    if (err instanceof ValidationError) return res.status(400).json({ erro: err.message });
    if (err?.code === '23505') return res.status(400).json({ erro: 'Essa comanda já está cadastrada.' });
    console.error(err);
    res.status(500).json({ erro: 'Erro interno. Tente novamente.' });
  });

app.get('/api/comandas', wrap(async (req, res) => {
  res.json(await store.list(String(req.query.q || '').trim()));
}));

app.get('/api/comandas/:id', wrap(async (req, res) => {
  const row = await store.get(req.params.id);
  row ? res.json(row) : res.status(404).json({ erro: 'Comanda não encontrada.' });
}));

app.post('/api/comandas', wrap(async (req, res) => {
  res.status(201).json(await store.create(req.body || {}));
}));

app.put('/api/comandas/:id', wrap(async (req, res) => {
  const row = await store.update(req.params.id, req.body || {});
  row ? res.json(row) : res.status(404).json({ erro: 'Comanda não encontrada.' });
}));

app.delete('/api/comandas/:id', wrap(async (req, res) => {
  (await store.remove(req.params.id)) ? res.json({ ok: true }) : res.status(404).json({ erro: 'Comanda não encontrada.' });
}));

app.post('/api/ler-numero', async (req, res) => {
  if (!visaoAtiva) return res.status(501).json({ erro: 'Leitura por IA não configurada.' });
  try {
    res.json(await lerNumeroComIA(req.body?.imagem));
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ erro: 'IA ocupada, tente de novo.' });
    if (err instanceof Anthropic.APIError) {
      console.error('Claude API', err.status, err.message);
      return res.status(502).json({ erro: 'Falha na leitura por IA.' });
    }
    console.error(err);
    res.status(400).json({ erro: err.message });
  }
});

app.get('/api/exportar.csv', wrap(async (_req, res) => {
  const rows = await store.list('');
  const cols = ['numero', 'nome', 'telefone', 'documento', 'email', 'status', 'observacao', 'criado_em'];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [cols.join(';'), ...rows.map((r) => cols.map((c) => esc(r[c] instanceof Date ? r[c].toISOString() : r[c])).join(';'))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="comandas.csv"');
  res.send('﻿' + csv);
}));

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Comandas rodando na porta ${PORT} — armazenamento: ${store.kind}` +
    `${APP_PASSWORD ? ' — protegido por senha' : ''} — leitura: ${visaoAtiva ? 'IA (Claude) + OCR local' : 'OCR local'}`);
});
