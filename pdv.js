// Integração (somente leitura) com o painel do PDV Legal: vendas do dia para a aba financeira.
//
// O PDV Legal não tem API pública: usamos a mesma consulta que o painel deles faz
// (GetDashboard.ashx), autenticada com o cookie de login "AdminTabletCloud".
// O admin cola esse acesso em /admin → "Conectar PDV" e ele fica guardado no banco.
// Quando o login do PDV expira, a consulta devolve a tela de login e o painel avisa "reconecte".
//
// Tipos de consulta usados:
//   1 = resumo de vendas (valor, quantidade, itens)   5 = vendas por hora
//   6 = formas de pagamento                            4 = 10 produtos mais vendidos
const URL_PDV = process.env.PDV_URL || 'https://admin.pdvlegal.com.br/GetDashboard.ashx';
const CHAVE = 'pdv_conexao';
const CACHE_MS = 60e3;
const FUSO = process.env.FUSO_HORARIO || 'America/Recife';
const hojeLocal = () => new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export class PdvExpirado extends Error {}

// Aceita: o comando curl inteiro copiado do navegador, a linha de cookies, ou só o valor do AdminTabletCloud.
export function lerConexao(texto) {
  const t = String(texto || '').trim();
  const auth = t.match(/AdminTabletCloud=([0-9A-Fa-f]{64,})/)?.[1] || (/^[0-9A-Fa-f]{64,}$/.test(t) ? t : '');
  if (!auth) return null;
  const lic = t.match(/codLicenciamento=(\d+)/)?.[1] || process.env.PDV_LICENCIAMENTO || '';
  const usuario = t.match(/usuario=(\d+)/)?.[1] || process.env.PDV_USUARIO || '';
  if (!lic || !usuario) return null;
  return { auth, lic, usuario };
}

const dataPdv = (dia) => { const [a, m, d] = dia.split('-'); return `${d}/${m}/${a}`; };
const brNum = (v) => Number(String(v ?? '0').replace(/\./g, '').replace(',', '.')) || 0;

async function consultar(con, dia, tipo) {
  const corpo = new URLSearchParams({
    data1: dataPdv(dia), data2: dataPdv(dia), codLicenciamento: con.lic, usuario: con.usuario,
    tipo: String(tipo), novodashboard: '1', hora1: '0', hora2: '0',
  });
  const res = await fetch(URL_PDV, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      'x-requested-with': 'XMLHttpRequest',
      cookie: `AdminTabletCloud=${con.auth}`,
    },
    body: corpo,
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
  });
  const tipoConteudo = res.headers.get('content-type') || '';
  if (res.status >= 300 && res.status < 400) throw new PdvExpirado('Login do PDV expirou.');
  if (!res.ok) throw new Error(`PDV respondeu ${res.status}`);
  if (!tipoConteudo.includes('json')) throw new PdvExpirado('Login do PDV expirou.');
  return res.json();
}

export function montarPdv(store) {
  const cache = new Map(); // dia -> { em, dados }

  async function conexao() {
    const salvo = await store.getConfig(CHAVE);
    if (salvo?.valor) {
      try { return { ...JSON.parse(salvo.valor), salvoEm: salvo.atualizado_em }; } catch { /* ignora */ }
    }
    return process.env.PDV_COOKIE ? lerConexao(process.env.PDV_COOKIE) : null;
  }

  async function financeiro(dia) {
    const con = await conexao();
    if (!con) return { configurado: false };
    const c = cache.get(dia);
    if (c && Date.now() - c.em < CACHE_MS) return c.dados;
    let dados;
    try {
      const [resumo, porHora, pagamentos, produtos] = await Promise.all([1, 5, 6, 4].map((t) => consultar(con, dia, t)));
      dados = {
        configurado: true, conectado: true, dia, consultadoEm: new Date().toISOString(),
        resumo: {
          valor: resumo.Valor || 0,
          acrescimos: resumo.ValorAcrescimos || 0,
          descontos: (resumo.ValorDescontos || 0) + (resumo.ValorDescontosItens || 0),
          vendas: resumo.Quantidade || 0,
          itens: resumo.QuantidadeItens || 0,
        },
        porHora: (porHora.labels || []).map((l, i) => ({ hora: parseInt(l, 10), valor: porHora.datasets?.[0]?.data?.[i] || 0 })),
        pagamentos: (pagamentos.Itens || []).map((x) => ({ forma: x.Descricao, valor: x.Valor || 0 })).filter((x) => x.valor > 0),
        produtos: (produtos.Itens || []).map((x) => ({ nome: String(x.Descricao || '').replace(/\s+/g, ' ').trim(), quantidade: brNum(x.Auxiliar), valor: x.Valor || 0 })),
      };
    } catch (err) {
      if (err instanceof PdvExpirado) dados = { configurado: true, conectado: false, erro: 'O login do PDV expirou. Reconecte em /admin → Conectar PDV.' };
      else { console.warn('PDV:', err.message); dados = { configurado: true, conectado: false, erro: 'Não foi possível falar com o PDV agora. Tentando de novo em 1 minuto.' }; }
    }
    cache.set(dia, { em: Date.now(), dados });
    return dados;
  }

  async function conectar(texto) {
    const con = lerConexao(texto);
    if (!con) throw new Error('Não encontrei o acesso do PDV no texto colado. Cole o comando "Copiar como cURL" da consulta GetDashboard.');
    // testa antes de salvar
    await consultar(con, hojeLocal(), 1);
    await store.setConfig(CHAVE, JSON.stringify(con));
    cache.clear();
  }

  async function status() {
    const con = await conexao();
    if (!con) return { configurado: false };
    try {
      await consultar(con, hojeLocal(), 1);
      return { configurado: true, conectado: true, salvoEm: con.salvoEm || null };
    } catch (err) {
      return { configurado: true, conectado: false, salvoEm: con.salvoEm || null, erro: err instanceof PdvExpirado ? 'Login expirado' : err.message };
    }
  }

  async function desconectar() {
    await store.setConfig(CHAVE, null);
    cache.clear();
  }

  // Mostrar o financeiro para quem abre o painel pelo link compartilhado (padrão: sim)
  const publico = async () => (await store.getConfig('financeiro_publico'))?.valor !== '0';
  const definirPublico = (sim) => store.setConfig('financeiro_publico', sim ? '1' : '0');

  return { financeiro, conectar, status, desconectar, publico, definirPublico, hoje: hojeLocal };
}
