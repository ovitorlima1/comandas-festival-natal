// Sorteio entre as comandas (montado dentro do admin: /api/admin/sorteio/*, exige login do admin).
//
// Regras:
// - Cada rodada tem uma quantidade de prêmios por sexo (RODADAS abaixo).
// - Concorrem só comandas ATIVAS (cliente ainda no evento) com sexo informado.
// - Quem já foi sorteado (inclusive marcado como ausente) não concorre de novo.
// - "Ausente" libera a vaga daquele prêmio para um novo sorteio.
// - O sorteio é feito no servidor com crypto.randomInt e fica gravado no banco.
import express from 'express';
import crypto from 'node:crypto';

export const RODADAS = [
  // 14 prêmios no total: 7 femininos e 7 masculinos
  // A rodada das 11h já foi feita com 5F + 2M; a das 15h completa os 7 de cada
  { id: 1, titulo: 'Rodada das 11h', horario: '11h', feminino: 5, masculino: 2 },
  { id: 2, titulo: 'Rodada das 15h', horario: '15h', feminino: 2, masculino: 5 },
];
const SEXOS = ['feminino', 'masculino'];
const DIGITOS_SORTEIO = 6; // as maquininhas registram os 6 últimos dígitos da comanda

export const finalComanda = (numero) => String(numero).slice(-DIGITOS_SORTEIO).padStart(DIGITOS_SORTEIO, '0');

function publico(s) {
  return {
    id: s.id,
    rodada: Number(s.rodada),
    sexo: s.sexo,
    numero: s.numero,
    final: finalComanda(s.numero),
    nome: s.nome,
    situacao: s.situacao,
    criado_em: s.criado_em,
  };
}

export function montarSorteio(store) {
  const r = express.Router();
  let ocupado = false; // evita dois sorteios simultâneos

  async function estado() {
    const [comandas, sorteios] = await Promise.all([store.list(''), store.listSorteios()]);
    const jaSorteados = new Set(sorteios.map((s) => s.comanda_id));
    const elegiveis = (sexo) => comandas.filter((c) => c.status === 'ativa' && c.sexo === sexo && !jaSorteados.has(c.id));
    const validos = sorteios.filter((s) => s.situacao === 'valido');
    const rodadas = RODADAS.map((rd) => ({
      ...rd,
      feitos: Object.fromEntries(SEXOS.map((sx) => [sx, validos.filter((s) => Number(s.rodada) === rd.id && s.sexo === sx).length])),
    }));
    return { comandas, sorteios, elegiveis, rodadas };
  }

  r.get('/', async (_req, res) => {
    try {
      const { sorteios, elegiveis, rodadas } = await estado();
      res.json({
        rodadas,
        elegiveis: { feminino: elegiveis('feminino').length, masculino: elegiveis('masculino').length },
        sorteios: sorteios.map(publico),
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ erro: 'Erro ao carregar o sorteio.' });
    }
  });

  r.post('/', async (req, res) => {
    const rodada = Number(req.body?.rodada);
    const sexo = String(req.body?.sexo || '');
    const rd = RODADAS.find((x) => x.id === rodada);
    if (!rd) return res.status(400).json({ erro: 'Rodada inválida.' });
    if (!SEXOS.includes(sexo)) return res.status(400).json({ erro: 'Escolha feminino ou masculino.' });
    if (ocupado) return res.status(409).json({ erro: 'Já existe um sorteio em andamento.' });
    ocupado = true;
    try {
      const { comandas, elegiveis, rodadas } = await estado();
      const feitos = rodadas.find((x) => x.id === rodada).feitos[sexo];
      if (feitos >= rd[sexo]) {
        return res.status(400).json({ erro: `Os ${rd[sexo]} prêmios ${sexo === 'feminino' ? 'femininos' : 'masculinos'} da ${rd.titulo.toLowerCase()} já foram sorteados.` });
      }
      const lista = elegiveis(sexo);
      if (!lista.length) {
        return res.status(400).json({ erro: `Não há comandas ativas ${sexo === 'feminino' ? 'femininas' : 'masculinas'} disponíveis para sortear.` });
      }
      const escolhida = lista[crypto.randomInt(lista.length)];
      const s = await store.addSorteio({ rodada, sexo, comanda_id: escolhida.id, numero: escolhida.numero, nome: escolhida.nome });
      // Cartões diferentes podem ter os mesmos 6 últimos números: avisa para conferir o número completo
      const fim = finalComanda(escolhida.numero);
      const mesmoFinal = comandas.filter((c) => c.status === 'ativa' && c.id !== escolhida.id && finalComanda(c.numero) === fim).length;
      res.status(201).json({ ...publico(s), posicao: feitos + 1, total: rd[sexo], concorrentes: lista.length, mesmoFinal });
    } catch (err) {
      console.error(err);
      res.status(500).json({ erro: 'Erro ao sortear. Tente de novo.' });
    } finally {
      ocupado = false;
    }
  });

  // Ganhador não apareceu: libera a vaga (ele não concorre de novo)
  r.post('/:id/ausente', async (req, res) => {
    const s = await store.setSituacaoSorteio(req.params.id, 'ausente').catch(() => null);
    s ? res.json(publico(s)) : res.status(404).json({ erro: 'Sorteio não encontrado.' });
  });

  // Desfaz o "ausente" (marcado por engano), se ainda houver vaga
  r.post('/:id/valido', async (req, res) => {
    const { sorteios, rodadas } = await estado();
    const alvo = sorteios.find((x) => x.id === req.params.id);
    if (!alvo) return res.status(404).json({ erro: 'Sorteio não encontrado.' });
    const rd = rodadas.find((x) => x.id === Number(alvo.rodada));
    if (rd.feitos[alvo.sexo] >= rd[alvo.sexo]) return res.status(400).json({ erro: 'Essa vaga já foi preenchida por outro sorteio.' });
    res.json(publico(await store.setSituacaoSorteio(alvo.id, 'valido')));
  });

  // Apaga todos os sorteios (para testes antes do evento). Exige confirmação textual.
  r.post('/zerar', async (req, res) => {
    if (req.body?.confirmacao !== 'ZERAR') return res.status(400).json({ erro: 'Digite ZERAR para confirmar.' });
    await store.zerarSorteios();
    res.json({ ok: true });
  });

  return r;
}
