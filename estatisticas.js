// Estatísticas do evento para o painel (/painel).
//
// Cada comanda é uma "visita": entrada = hora do cadastro; saída = hora da baixa (devolvida).
// A hora da baixa vem de atualizado_em: se a comanda devolvida for editada depois, a saída muda.
// Perdidas não têm hora de saída confiável e ficam fora da permanência.
import { agruparPessoas, contarPessoas } from './pessoas.js';
import { RODADAS } from './sorteio.js';

const FUSO = process.env.FUSO_HORARIO || 'America/Recife';
const VALOR_PERDA = Number(process.env.VALOR_PERDA || 200);
const PASSO_MIN = 15; // resolução da curva de lotação
const FAIXAS = [
  { rotulo: 'até 30 min', ate: 30 },
  { rotulo: '30 min–1 h', ate: 60 },
  { rotulo: '1–2 h', ate: 120 },
  { rotulo: '2–3 h', ate: 180 },
  { rotulo: '3–4 h', ate: 240 },
  { rotulo: '4–6 h', ate: 360 },
  { rotulo: 'mais de 6 h', ate: Infinity },
];

const fmtData = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const fmtHM = new Intl.DateTimeFormat('en-GB', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const fmtHora = new Intl.DateTimeFormat('en-GB', { timeZone: FUSO, hour: '2-digit', hourCycle: 'h23' });
const diaLocal = (d) => fmtData.format(new Date(d));          // 2026-12-05
const horaLocal = (d) => Number(fmtHora.format(new Date(d)));  // 0–23
const ms = (d) => new Date(d).getTime();
const sexoDe = (c) => (c.sexo === 'masculino' || c.sexo === 'feminino' ? c.sexo : 'sem');

function mediana(v) {
  if (!v.length) return null;
  const o = [...v].sort((a, b) => a - b);
  const m = o.length >> 1;
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
}
const media = (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const arred = (v) => (v == null ? null : Math.round(v));

export function calcularEstatisticas(todas, sorteios, diaPedido, agora = Date.now()) {
  const dias = [...new Set(todas.map((c) => diaLocal(c.criado_em)))].sort();
  const hoje = diaLocal(agora);
  const dia = dias.includes(diaPedido) ? diaPedido : dias.includes(hoje) ? hoje : dias[dias.length - 1] || hoje;
  const rows = todas.filter((c) => diaLocal(c.criado_em) === dia);

  // ---------------------------------------------------------- visitas
  const visitas = rows.map((c) => {
    const entrada = ms(c.criado_em);
    let saida = null;
    if (c.status === 'devolvida') {
      const s = ms(c.atualizado_em || c.criado_em);
      if (s > entrada && s - entrada < 24 * 3600e3) saida = s;
    }
    return { c, entrada, saida, sexo: sexoDe(c) };
  });

  // ---------------------------------------------------------- entradas e saídas por hora
  const horas = Array.from({ length: 24 }, (_, h) => ({ hora: h, feminino: 0, masculino: 0, sem: 0, saidas: 0 }));
  for (const v of visitas) {
    horas[horaLocal(v.entrada)][v.sexo]++;
    if (v.saida) horas[horaLocal(v.saida)].saidas++;
  }
  const usadas = horas.filter((h) => h.feminino + h.masculino + h.sem + h.saidas > 0);
  const primeiraHora = usadas.length ? usadas[0].hora : 8;
  const ultimaHora = usadas.length ? usadas[usadas.length - 1].hora : 22;
  const horasDoDia = horas.slice(primeiraHora, ultimaHora + 1);
  const pico_entradas = horasDoDia.reduce((m, h) => (h.feminino + h.masculino + h.sem > (m?.total ?? -1) ? { hora: h.hora, total: h.feminino + h.masculino + h.sem } : m), null);

  // ---------------------------------------------------------- lotação ao longo do dia
  // presentes = comandas que entraram e ainda não saíram (perdidas contam até o fim do dia)
  const lotacao = [];
  let pico = { presentes: 0, em: null };
  if (visitas.length) {
    const passo = PASSO_MIN * 60e3;
    const inicio = Math.floor(Math.min(...visitas.map((v) => v.entrada)) / passo) * passo;
    const ultimaSaida = Math.max(...visitas.map((v) => v.saida || v.entrada));
    const fimDia = dia === hoje ? agora : ultimaSaida;
    const fim = Math.max(inicio + passo, Math.ceil(Math.min(Math.max(fimDia, ultimaSaida), inicio + 24 * 3600e3) / passo) * passo);
    for (let t = inicio; t <= fim; t += passo) {
      let presentes = 0, fem = 0, masc = 0;
      for (const v of visitas) {
        // sem hora de saída: ativa/perdida conta como presente; devolvida sem hora válida fica de fora
        const dentro = v.entrada <= t && (v.saida == null ? v.c.status !== 'devolvida' : v.saida > t);
        if (dentro) {
          presentes++;
          if (v.sexo === 'feminino') fem++;
          else if (v.sexo === 'masculino') masc++;
        }
      }
      // movimento no intervalo [t, t + passo): alimenta o mapa de calor
      let entradas = 0, saidas = 0;
      for (const v of visitas) {
        if (v.entrada >= t && v.entrada < t + passo) entradas++;
        if (v.saida && v.saida >= t && v.saida < t + passo) saidas++;
      }
      const [hh, mm] = fmtHM.format(new Date(t)).split(':').map(Number);
      lotacao.push({ t: new Date(t).toISOString(), hora: hh, min: mm, presentes, feminino: fem, masculino: masc, entradas, saidas });
      if (presentes > pico.presentes) pico = { presentes, em: new Date(t).toISOString() };
    }
  }

  // ---------------------------------------------------------- permanência
  const concluidas = visitas.filter((v) => v.saida).map((v) => ({ min: (v.saida - v.entrada) / 60e3, sexo: v.sexo }));
  const minutos = concluidas.map((x) => x.min);
  const porSexo = (sx) => concluidas.filter((x) => x.sexo === sx).map((x) => x.min);
  const faixas = FAIXAS.map((f, i) => {
    const de = i ? FAIXAS[i - 1].ate : 0;
    const dentro = (x) => x.min > de && x.min <= f.ate;
    return {
      rotulo: f.rotulo,
      feminino: concluidas.filter((x) => x.sexo === 'feminino' && dentro(x)).length,
      masculino: concluidas.filter((x) => x.sexo === 'masculino' && dentro(x)).length,
      sem: concluidas.filter((x) => x.sexo === 'sem' && dentro(x)).length,
    };
  });
  const emAndamento = visitas.filter((v) => v.c.status === 'ativa');
  const permanencia = {
    visitasConcluidas: concluidas.length,
    mediaMin: arred(media(minutos)),
    medianaMin: arred(mediana(minutos)),
    mediaFemininoMin: arred(media(porSexo('feminino'))),
    mediaMasculinoMin: arred(media(porSexo('masculino'))),
    maiorMin: arred(minutos.length ? Math.max(...minutos) : null),
    emAndamento: emAndamento.length,
    mediaEmAndamentoMin: arred(media(emAndamento.map((v) => (agora - v.entrada) / 60e3).filter((m) => m > 0 && m < 1440))),
    faixas,
  };

  // permanência por pessoa (soma das visitas de quem saiu e voltou)
  const grupos = agruparPessoas(rows);
  const tempoPessoa = grupos
    .filter((g) => g.every((c) => visitas.find((v) => v.c === c)?.saida))
    .map((g) => g.reduce((soma, c) => { const v = visitas.find((x) => x.c === c); return soma + (v.saida - v.entrada) / 60e3; }, 0));
  permanencia.mediaPorPessoaMin = arred(media(tempoPessoa));

  // ---------------------------------------------------------- pessoas, retorno e qualidade
  const pessoas = contarPessoas(rows);
  const voltaram = grupos.filter((g) => g.length > 1);
  const conta = (f) => rows.filter(f).length;
  const devolvidas = conta((c) => c.status === 'devolvida');
  const perdidas = conta((c) => c.status === 'perdida');

  const sorteio = {
    feminino: 0, masculino: 0, ausentes: 0,
    totalFeminino: RODADAS.reduce((a, r) => a + r.feminino, 0),
    totalMasculino: RODADAS.reduce((a, r) => a + r.masculino, 0),
    rodadas: RODADAS.map((r) => ({ id: r.id, titulo: r.titulo, horario: r.horario, totalFeminino: r.feminino, totalMasculino: r.masculino, feminino: 0, masculino: 0 })),
  };
  for (const s of sorteios) {
    if (s.situacao !== 'valido') { sorteio.ausentes++; continue; }
    sorteio[s.sexo] = (sorteio[s.sexo] || 0) + 1;
    const rd = sorteio.rodadas.find((r) => r.id === Number(s.rodada));
    if (rd && rd[s.sexo] != null) rd[s.sexo]++;
  }

  // entradas por hora em cada dia do evento (mapa de calor dia × hora)
  const porDia = dias.map((d) => {
    const h = Array(24).fill(0);
    for (const c of todas) if (diaLocal(c.criado_em) === d) h[horaLocal(c.criado_em)]++;
    return { dia: d, entradas: h };
  });

  return {
    dia, dias, hoje, fuso: FUSO, geradoEm: new Date(agora).toISOString(),
    resumo: {
      comandas: rows.length,
      pessoas,
      noEventoAgora: dia === hoje ? emAndamento.length : null,
      pico,
      picoEntradas: pico_entradas,
      primeiraEntrada: visitas.length ? new Date(Math.min(...visitas.map((v) => v.entrada))).toISOString() : null,
      ultimaEntrada: visitas.length ? new Date(Math.max(...visitas.map((v) => v.entrada))).toISOString() : null,
      devolvidas, perdidas, ativas: conta((c) => c.status === 'ativa'),
      taxaDevolucao: rows.length ? devolvidas / rows.length : null,
      valorPerdas: perdidas * VALOR_PERDA,
      voltaram: voltaram.length,
      visitasDeQuemVoltou: voltaram.reduce((s, g) => s + g.length, 0),
    },
    horas: horasDoDia,
    lotacao,
    permanencia,
    qualidade: {
      total: rows.length,
      comCpf: conta((c) => String(c.documento || '').replace(/\D/g, '').length >= 8),
      comTelefone: conta((c) => String(c.telefone || '').replace(/\D/g, '').length >= 10),
      comEmail: conta((c) => !!c.email),
      comFoto: conta((c) => c.tem_foto),
      semSexo: conta((c) => !c.sexo),
    },
    sorteio,
    porDia,
  };
}
