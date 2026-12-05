// Área de administração: /admin (página) e /api/admin/* (API), protegidas por ADMIN_PASSWORD.
import express from 'express';
import crypto from 'node:crypto';
import { ValidationError } from './db.js';
import { montarSorteio } from './sorteio.js';
import { contarPessoas } from './pessoas.js';
import { calcularEstatisticas } from './estatisticas.js';
import Anthropic from '@anthropic-ai/sdk';
import { visaoAtiva, lerNumeroComIA } from './visao.js';
import { montarPdv } from './pdv.js';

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

  // Painel do evento (somente leitura, só números agregados — sem nomes/CPF).
  // Acesso: login do admin OU o link com ?chave= (derivada da senha do admin; trocar a senha invalida o link).
  const chavePainel = () => (SENHA ? crypto.createHmac('sha256', SEGREDO).update('painel:' + SENHA).digest('hex').slice(0, 24) : '');
  r.get('/painel/estatisticas', async (req, res) => {
    const chave = String(req.query.chave || '');
    if (!logado(req) && !(chavePainel() && iguais(chave, chavePainel()))) return res.status(401).json({ erro: 'Link do painel inválido.' });
    try {
      const [rows, sorteios] = await Promise.all([store.list(''), store.listSorteios()]);
      res.setHeader('Cache-Control', 'no-store');
      res.json(calcularEstatisticas(rows, sorteios, String(req.query.dia || '')));
    } catch (err) {
      console.error(err);
      res.status(500).json({ erro: 'Erro ao calcular as estatísticas.' });
    }
  });

  // Financeiro (vendas do PDV Legal). Pelo link compartilhado só aparece se o admin permitir.
  const pdv = montarPdv(store);
  r.get('/painel/financeiro', async (req, res) => {
    const admin = logado(req);
    const porLink = !admin && chavePainel() && iguais(String(req.query.chave || ''), chavePainel());
    if (!admin && !porLink) return res.status(401).json({ erro: 'Link do painel inválido.' });
    res.setHeader('Cache-Control', 'no-store');
    if (porLink && !(await pdv.publico())) return res.json({ oculto: true });
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.dia || '')) ? String(req.query.dia) : pdv.hoje();
    try {
      res.json(await pdv.financeiro(dia));
    } catch (err) {
      console.error(err);
      res.status(500).json({ erro: 'Erro ao consultar o financeiro.' });
    }
  });

  r.use((req, res, next) => (logado(req) ? next() : res.status(401).json({ erro: 'Faça login no admin.' })));

  // Conexão com o PDV (só admin)
  r.get('/pdv', async (_req, res) => res.json({ ...(await pdv.status()), publico: await pdv.publico() }));
  r.post('/pdv', async (req, res) => {
    try {
      if (typeof req.body?.publico === 'boolean') await pdv.definirPublico(req.body.publico);
      if (req.body?.texto) await pdv.conectar(req.body.texto);
      res.json({ ...(await pdv.status()), publico: await pdv.publico() });
    } catch (err) {
      res.status(400).json({ erro: err.message.includes('expirou') ? 'Esse acesso do PDV já está expirado. Entre no PDV Legal de novo e copie outra vez.' : err.message });
    }
  });
  r.delete('/pdv', async (_req, res) => { await pdv.desconectar(); res.json({ ok: true }); });

  r.get('/painel/link', (req, res) => res.json({ chave: chavePainel(), url: `${req.protocol}://${req.get('host')}/painel?chave=${chavePainel()}` }));

  r.use('/sorteio', montarSorteio(store));

  const wrap = (fn) => (req, res) =>
    fn(req, res).catch((err) => {
      if (err instanceof ValidationError) return res.status(400).json({ erro: err.message });
      if (err?.code === '23505') return res.status(400).json({ erro: 'Esse número já está em uso em outra comanda ativa.' });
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
      pessoas: contarPessoas(rows),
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

  // ---------------------------------------------------------- devolução em lote
  // Leitura do número pela IA (mesma da página de cadastro, mas com o login do admin)
  r.post('/ler-numero', async (req, res) => {
    if (!visaoAtiva) return res.status(501).json({ erro: 'Leitura por IA não configurada.' });
    try {
      res.json(await lerNumeroComIA(req.body?.imagem));
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) {
        console.warn('Claude API limite de uso (429)', err.message);
        return res.status(429).json({ erro: 'IA ocupada, tente de novo.' });
      }
      if (err instanceof Anthropic.APIError) {
        console.error('Claude API', err.status, err.message);
        return res.status(502).json({ erro: 'Falha na leitura por IA.' });
      }
      console.error(err);
      res.status(400).json({ erro: err.message });
    }
  });

  // Confere uma lista de números: aceita o número completo ou os 6 últimos dígitos
  function localizar(rows, numero) {
    const n = String(numero || '').replace(/\D/g, '');
    if (n.length < 6) return { numero: n, situacao: 'invalido' };
    let achadas = rows.filter((c) => c.numero === n);
    if (!achadas.length) {
      achadas = rows.filter((c) => c.numero.endsWith(n.slice(-6)));
      const numeros = [...new Set(achadas.map((c) => c.numero))];
      if (numeros.length > 1) return { numero: n, situacao: 'ambigua', opcoes: numeros };
    }
    if (!achadas.length) return { numero: n, situacao: 'nao_encontrada' };
    // o cartão pode ter sido reusado: vale a comanda em uso; se todas já voltaram, mostra a mais recente
    const emUso = achadas.find((c) => c.status !== 'devolvida');
    const c = emUso || achadas[0];
    return { numero: n, situacao: emUso ? 'ok' : 'ja_devolvida', id: c.id, comanda: c.numero, nome: c.nome, status: c.status };
  }

  r.post('/devolucao/conferir', wrap(async (req, res) => {
    const numeros = Array.isArray(req.body?.numeros) ? req.body.numeros.slice(0, 300) : [];
    const rows = await store.list('');
    res.json(numeros.map((n) => localizar(rows, n)));
  }));

  // Dá baixa (status "devolvida") em várias comandas de uma vez
  r.post('/devolucao/baixar', wrap(async (req, res) => {
    const ids = [...new Set(Array.isArray(req.body?.ids) ? req.body.ids.slice(0, 300) : [])];
    const resultado = [];
    for (const id of ids) {
      const row = await store.update(String(id), { status: 'devolvida' }).catch(() => null);
      resultado.push({ id, ok: !!row, numero: row?.numero, nome: row?.nome });
    }
    res.json({ baixadas: resultado.filter((x) => x.ok).length, resultado });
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
