// Área de administração: /admin (página) e /api/admin/* (API), protegidas por ADMIN_PASSWORD.
import express from 'express';
import crypto from 'node:crypto';
import { ValidationError } from './db.js';
import { montarSorteio } from './sorteio.js';

const COOKIE = 'comandas_admin';
const VALOR_PERDA = Number(process.env.VALOR_PERDA || 200);

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

function iguais(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function montarAdmin(store) {
  const SENHA = process.env.ADMIN_PASSWORD || '';
  const SEGREDO = process.env.SESSION_SECRET || crypto.createHash('sha256').update('admin:' + SENHA).digest('hex');
  const token = () => crypto.createHmac('sha256', SEGREDO).update('admin:' + SENHA).digest('hex');
  const logado = (req) => !!SENHA && iguais(readCookie(req, COOKIE) || '', token());

  const r = express.Router();

  r.get('/sessao', (req, res) => res.json({ configurado: !!SENHA, autenticado: logado(req) }));

  r.post('/login', (req, res) => {
    if (!SENHA) return res.status(503).json({ erro: 'Defina ADMIN_PASSWORD nos Secrets para usar o admin.' });
    if (!iguais(req.body?.senha || '', SENHA)) return res.status(401).json({ erro: 'Senha incorreta.' });
    const secure = req.secure ? '; Secure' : '';
    res.setHeader('Set-Cookie', `${COOKIE}=${token()}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${60 * 60 * 12}${secure}`);
    res.json({ ok: true });
  });

  r.post('/logout', (_req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
    res.json({ ok: true });
  });

  r.use((req, res, next) => (logado(req) ? next() : res.status(401).json({ erro: 'Faça login no admin.' })));

  r.use('/sorteio', montarSorteio(store));

  const wrap = (fn) => (req, res) =>
    fn(req, res).catch((err) => {
      if (err instanceof ValidationError) return res.status(400).json({ erro: err.message });
      if (err?.code === '23505') return res.status(400).json({ erro: 'Essa comanda já está cadastrada.' });
      console.error(err);
      res.status(500).json({ erro: 'Erro interno. Tente novamente.' });
    });

  r.get('/resumo', wrap(async (_req, res) => {
    const rows = await store.list('');
    const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const conta = (s) => rows.filter((c) => c.status === s).length;
    res.json({
      total: rows.length,
      ativas: conta('ativa'),
      devolvidas: conta('devolvida'),
      perdidas: conta('perdida'),
      valorPerdas: conta('perdida') * VALOR_PERDA,
      hoje: rows.filter((c) => new Date(c.criado_em).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) === hoje).length,
      semContato: rows.filter((c) => !c.telefone && !c.email).length,
      masculino: rows.filter((c) => c.sexo === 'masculino').length,
      feminino: rows.filter((c) => c.sexo === 'feminino').length,
    });
  }));

  r.get('/comandas', wrap(async (req, res) => {
    res.json(await store.list(String(req.query.q || '').trim()));
  }));

  r.get('/comandas/:id', wrap(async (req, res) => {
    const row = await store.get(req.params.id);
    if (!row) return res.status(404).json({ erro: 'Comanda não encontrada.' });
    const { foto, ...resto } = row;
    res.json({ ...resto, tem_foto: !!foto });
  }));

  r.get('/comandas/:id/foto', wrap(async (req, res) => {
    const row = await store.get(req.params.id);
    const m = /^data:(image\/[a-z]+);base64,(.+)$/.exec(row?.foto || '');
    if (!m) return res.status(404).end();
    res.setHeader('Content-Type', m[1]);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(Buffer.from(m[2], 'base64'));
  }));

  r.put('/comandas/:id', wrap(async (req, res) => {
    const { foto, ...dados } = req.body || {}; // a foto não é editada pelo admin
    const row = await store.update(req.params.id, dados);
    if (!row) return res.status(404).json({ erro: 'Comanda não encontrada.' });
    const { foto: _f, ...resto } = row;
    res.json(resto);
  }));

  r.delete('/comandas/:id', wrap(async (req, res) => {
    (await store.remove(req.params.id)) ? res.json({ ok: true }) : res.status(404).json({ erro: 'Comanda não encontrada.' });
  }));

  r.get('/exportar.csv', wrap(async (req, res) => {
    let rows = await store.list('');
    if (req.query.status) rows = rows.filter((c) => c.status === req.query.status);
    const cols = ['numero', 'nome', 'sexo', 'telefone', 'documento', 'email', 'status', 'observacao', 'criado_em', 'atualizado_em'];
    const esc = (v) => `"${String(v instanceof Date ? v.toISOString() : v ?? '').replace(/"/g, '""')}"`;
    const csv = [cols.join(';'), ...rows.map((c) => cols.map((k) => esc(c[k])).join(';'))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="comandas${req.query.status ? '-' + req.query.status : ''}.csv"`);
    res.send('﻿' + csv);
  }));

  return { router: r, configurado: !!SENHA };
}
