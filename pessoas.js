// Contagem de PESSOAS (não de comandas): quem sai e volta pegando outra comanda conta uma vez só.
//
// A pessoa é identificada pelo CADASTRO (nome + CPF), nunca pelo número da comanda.
// Dois cadastros são da mesma pessoa quando:
//   1. têm o mesmo CPF/documento; ou
//   2. têm o mesmo nome completo (sem acento/maiúsculas) e NÃO têm CPFs diferentes
//      (assim dois homônimos com CPFs diferentes continuam sendo duas pessoas).
// O telefone não é usado: a mesma família costuma informar o mesmo número.
// A ligação é transitiva (união de conjuntos).

const digitos = (v) => String(v || '').replace(/\D/g, '');
const normalizarNome = (v) =>
  String(v || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function chaves(c) {
  const doc = digitos(c.documento);
  return { doc: doc.length >= 8 ? doc : '', nome: normalizarNome(c.nome) };
}

// Agrupa os cadastros por pessoa: devolve uma lista de listas (cada uma = cadastros da mesma pessoa)
export function agruparPessoas(rows) {
  const n = rows.length;
  const pai = rows.map((_, i) => i);
  const achar = (i) => (pai[i] === i ? i : (pai[i] = achar(pai[i])));
  const unir = (a, b) => { const x = achar(a), y = achar(b); if (x !== y) pai[y] = x; };

  const k = rows.map(chaves);
  const porDoc = new Map(), porNome = new Map();
  const ligar = (mapa, chave, i) => {
    if (!chave) return;
    if (mapa.has(chave)) unir(mapa.get(chave), i);
    else mapa.set(chave, i);
  };
  k.forEach((x, i) => ligar(porDoc, x.doc, i));

  // mesmo nome: liga só quando não há CPFs diferentes
  for (let i = 0; i < n; i++) {
    if (!k[i].nome) continue;
    const lista = porNome.get(k[i].nome) || [];
    lista.push(i);
    porNome.set(k[i].nome, lista);
  }
  for (const lista of porNome.values()) {
    for (let a = 0; a < lista.length; a++) {
      for (let b = a + 1; b < lista.length; b++) {
        const x = k[lista[a]], y = k[lista[b]];
        if (x.doc && y.doc && x.doc !== y.doc) continue;
        unir(lista[a], lista[b]);
      }
    }
  }

  // agrupa
  const grupos = new Map();
  rows.forEach((c, i) => {
    const g = achar(i);
    if (!grupos.has(g)) grupos.set(g, []);
    grupos.get(g).push(c);
  });

  return [...grupos.values()];
}

export function contarPessoas(rows) {
  const grupos = agruparPessoas(rows);
  const resumo = { total: 0, masculino: 0, feminino: 0, semSexo: 0, noEvento: 0, voltaram: 0, soPeloNome: 0 };
  for (const lista of grupos) {
    resumo.total++;
    // sexo do cadastro mais recente que tenha sexo
    const recente = [...lista].sort((a, b) => new Date(b.criado_em) - new Date(a.criado_em));
    const sexo = recente.find((c) => c.sexo)?.sexo;
    if (sexo === 'masculino') resumo.masculino++;
    else if (sexo === 'feminino') resumo.feminino++;
    else resumo.semSexo++;
    if (lista.some((c) => c.status === 'ativa')) resumo.noEvento++;
    if (lista.length > 1) resumo.voltaram++;
    if (lista.every((c) => !chaves(c).doc)) resumo.soPeloNome++;
  }
  return resumo;
}
