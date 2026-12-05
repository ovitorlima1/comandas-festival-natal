import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { createStore, ValidationError } from './db.js';
import { visaoAtiva, lerNumeroComIA } from './visao.js';
import { montarAdmin } from './admin.js';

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

// ------------------------------------------------------------ admin (senha própria: ADMIN_PASSWORD)
const admin = montarAdmin(store);
app.use('/api/admin', admin.router);
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'admin.html')));
app.get('/devolucao', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'devolucao.html')));
app.get('/painel', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'painel.html')));
app.get('/sorteio', (_req, res) => res.sendFile(path.join(__dirname, 'public', 'sorteio.html')));

app.use('/api', (req, res, next) => (authed(req) ? next() : res.status(401).json({ erro: 'Faça login.' })));

// ------------------------------------------------------------ cadastro (tela da equipe)
// A equipe só cadastra. Ver, editar, excluir e exportar ficam no /admin.
const wrap = (fn) => (req, res) =>
  fn(req, res).catch((err) => {
    if (err instanceof ValidationError) return res.status(400).json({ erro: err.message });
    if (err?.code === '23505') return res.status(400).json({ erro: 'Essa comanda está em uso. Dê baixa (devolvida) antes de cadastrar outra pessoa.' });
    console.error(err);
    res.status(500).json({ erro: 'Erro interno. Tente novamente.' });
  });

// Só diz se o número já foi usado, sem expor dados do cliente
app.get('/api/comandas/existe/:numero', wrap(async (req, res) => {
  res.json({ existe: await store.existe(String(req.params.numero).replace(/\D/g, '')) });
}));

app.post('/api/comandas', wrap(async (req, res) => {
  const { id, numero, nome, criado_em } = await store.create(req.body || {});
  res.status(201).json({ id, numero, nome, criado_em });
}));

app.post('/api/ler-numero', async (req, res) => {
  if (!visaoAtiva) return res.status(501).json({ erro: 'Leitura por IA não configurada.' });
  try {
    res.json(await lerNumeroComIA(req.body?.imagem));
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) console.warn('Claude API limite de uso (429)', err.message);
    if (err instanceof Anthropic.RateLimitError) return res.status(429).json({ erro: 'IA ocupada, tente de novo.' });
    if (err instanceof Anthropic.APIError) {
      console.error('Claude API', err.status, err.message);
      return res.status(502).json({ erro: 'Falha na leitura por IA.' });
    }
    console.error(err);
    res.status(400).json({ erro: err.message });
  }
});

app.use(express.static(path.join(__dirname, 'public')));

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Comandas rodando na porta ${PORT} — armazenamento: ${store.kind}` +
    `${APP_PASSWORD ? ' — protegido por senha' : ''} — leitura: ${visaoAtiva ? 'IA (Claude) + OCR local' : 'OCR local'}` +
    ` — admin: ${admin.configurado ? 'ativo' : 'defina ADMIN_PASSWORD'}`);
});
