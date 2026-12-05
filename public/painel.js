(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NS = 'http://www.w3.org/2000/svg';
  const cor = (v) => getComputedStyle(document.body).getPropertyValue(v).trim();
  const SERIES_SEXO = [
    { chave: 'feminino', nome: 'Feminino', cor: () => cor('--s-fem') },
    { chave: 'masculino', nome: 'Masculino', cor: () => cor('--s-masc') },
    { chave: 'sem', nome: 'Sem sexo informado', cor: () => cor('--s-sem') },
  ];

  const chave = new URLSearchParams(location.search).get('chave') || '';
  let dados = null, diaSel = '', timer = null, fuso = 'America/Recife';

  // ------------------------------------------------------------ formatação
  const num = (v) => (v == null ? '–' : Number(v).toLocaleString('pt-BR'));
  const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
  const hm = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: fuso }) : '–');
  function dur(min) {
    if (min == null) return '–';
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
  }
  const nomeDia = (d) => {
    const [a, m, dd] = d.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, dd, 12)).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  };

  // ------------------------------------------------------------ dica (tooltip)
  const dica = $('#dica');
  function mostrarDica(e, html) {
    dica.innerHTML = html;
    dica.hidden = false;
    const r = dica.getBoundingClientRect();
    let x = e.clientX + 14, y = e.clientY + 14;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
    dica.style.left = `${Math.max(8, x)}px`;
    dica.style.top = `${Math.max(8, y)}px`;
  }
  const esconderDica = () => (dica.hidden = true);
  const linhaDica = (c, nome, valor) => `<div class="lin"><i style="background:${c}"></i>${esc(nome)}: <b>${valor}</b></div>`;

  // ------------------------------------------------------------ SVG
  function el(tag, attrs = {}, pai) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (pai) pai.appendChild(n);
    return n;
  }
  function escalaY(max) {
    // passo "bonito" para 4 linhas de grade
    const bruto = Math.max(1, max) / 4;
    const p = 10 ** Math.floor(Math.log10(bruto));
    const passo = [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= bruto);
    return { passo: Math.max(1, Math.round(passo)), topo: Math.max(1, Math.ceil(max / Math.max(1, Math.round(passo))) * Math.max(1, Math.round(passo))) };
  }
  function moldura(alvo, { L = 40, R = 12, T = 10, B = 26, altura = 240 } = {}) {
    alvo.innerHTML = '';
    const largura = Math.max(320, alvo.clientWidth || 600);
    const svg = el('svg', { viewBox: `0 0 ${largura} ${altura}`, role: 'img' }, alvo);
    return { svg, W: largura - L - R, H: altura - T - B, L, T, largura, altura };
  }
  function eixoY(m, topo, passo) {
    const g = el('g', { class: 'eixo' }, m.svg);
    for (let v = 0; v <= topo; v += passo) {
      const y = m.T + m.H - (v / topo) * m.H;
      el('line', { x1: m.L, x2: m.L + m.W, y1: y, y2: y, class: v ? 'grade' : 'base' }, g);
      el('text', { x: m.L - 6, y: y + 4, 'text-anchor': 'end' }, g).textContent = num(v);
    }
    return g;
  }

  // Barras (empilhadas quando há mais de uma série)
  function barras(alvo, categorias, series, { titulo = '', rotuloDica = (c) => c } = {}) {
    const totais = categorias.map((_, i) => series.reduce((s, se) => s + se.valores[i], 0));
    if (!totais.some(Boolean)) return (alvo.innerHTML = '<p class="pe-vazio">Sem dados neste dia.</p>');
    const m = moldura(alvo);
    m.svg.setAttribute('aria-label', titulo);
    const { topo, passo } = escalaY(Math.max(...totais));
    eixoY(m, topo, passo);
    const banda = m.W / categorias.length;
    const larg = Math.min(46, banda * 0.7);
    const passoRotulo = Math.ceil(categorias.length / Math.max(1, Math.floor(m.W / 46)));
    categorias.forEach((cat, i) => {
      const x = m.L + i * banda + (banda - larg) / 2;
      let base = m.T + m.H;
      const visiveis = series.filter((s) => s.valores[i] > 0);
      visiveis.forEach((s, j) => {
        const h = (s.valores[i] / topo) * m.H;
        const topoSeg = j === visiveis.length - 1;
        const gap = j > 0 ? 2 : 0; // 2px de superfície entre segmentos
        const y = base - h;
        const alturaSeg = Math.max(0, h - gap);
        if (topoSeg && alturaSeg > 4) {
          const r = 4;
          el('path', { d: `M${x},${base - gap} V${y + r} Q${x},${y} ${x + r},${y} H${x + larg - r} Q${x + larg},${y} ${x + larg},${y + r} V${base - gap} Z`, fill: s.cor() }, m.svg);
        } else {
          el('rect', { x, y, width: larg, height: alturaSeg, fill: s.cor() }, m.svg);
        }
        base = y;
      });
      if (i % passoRotulo === 0) {
        el('text', { x: m.L + i * banda + banda / 2, y: m.T + m.H + 17, 'text-anchor': 'middle', class: 'eixo-x' }, m.svg).textContent = cat;
      }
      const alvoHover = el('rect', { x: m.L + i * banda, y: m.T, width: banda, height: m.H, class: 'alvo' }, m.svg);
      alvoHover.addEventListener('mousemove', (e) => {
        const linhas = series.map((s) => linhaDica(s.cor(), s.nome, num(s.valores[i]))).join('');
        mostrarDica(e, `<b>${esc(rotuloDica(cat))}</b>${series.length > 1 ? linhas + `<div>Total: <b>${num(totais[i])}</b></div>` : `<div><b>${num(totais[i])}</b></div>`}`);
      });
      alvoHover.addEventListener('mouseleave', esconderDica);
    });
    m.svg.querySelectorAll('.eixo-x').forEach((t) => t.setAttribute('style', 'font:500 11px Inter,sans-serif;fill:#6b5d4f'));
  }

  // Linha com área (uma série) + mira e dica
  function area(alvo, pontos, { titulo = '' } = {}) {
    if (!pontos.length) return (alvo.innerHTML = '<p class="pe-vazio">Sem dados neste dia.</p>');
    const m = moldura(alvo, { altura: 260 });
    m.svg.setAttribute('aria-label', titulo);
    const max = Math.max(...pontos.map((p) => p.v));
    const { topo, passo } = escalaY(max);
    eixoY(m, topo, passo);
    const t0 = pontos[0].t, t1 = pontos[pontos.length - 1].t || t0 + 1;
    const X = (t) => m.L + ((t - t0) / Math.max(1, t1 - t0)) * m.W;
    const Y = (v) => m.T + m.H - (v / topo) * m.H;
    const linha = pontos.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
    const verde = cor('--s-um');
    el('path', { d: `${linha} L${X(t1)},${m.T + m.H} L${X(t0)},${m.T + m.H} Z`, fill: verde, 'fill-opacity': 0.12 }, m.svg);
    el('path', { d: linha, fill: 'none', stroke: verde, 'stroke-width': 2, 'stroke-linejoin': 'round' }, m.svg);
    // marcações de hora no eixo x
    const umaHora = 3600e3;
    const passoH = Math.max(1, Math.ceil(((t1 - t0) / umaHora) / Math.max(1, Math.floor(m.W / 60))));
    for (let t = Math.ceil(t0 / umaHora) * umaHora; t <= t1; t += passoH * umaHora) {
      el('text', { x: X(t), y: m.T + m.H + 17, 'text-anchor': 'middle', style: 'font:500 11px Inter,sans-serif;fill:#6b5d4f' }, m.svg).textContent = hm(new Date(t).toISOString()).replace(':00', 'h');
    }
    // pico
    const pico = pontos.reduce((a, b) => (b.v > a.v ? b : a));
    el('circle', { cx: X(pico.t), cy: Y(pico.v), r: 5, fill: verde, stroke: '#fffdf8', 'stroke-width': 2 }, m.svg);
    el('text', { x: X(pico.t), y: Y(pico.v) - 10, 'text-anchor': X(pico.t) > m.L + m.W - 60 ? 'end' : 'middle', style: 'font:700 12px Inter,sans-serif;fill:#2b1a10' }, m.svg).textContent = `pico ${num(pico.v)} às ${hm(new Date(pico.t).toISOString())}`;
    // mira
    const mira = el('line', { y1: m.T, y2: m.T + m.H, class: 'mira-v', visibility: 'hidden' }, m.svg);
    const ponto = el('circle', { r: 5, fill: verde, stroke: '#fffdf8', 'stroke-width': 2, visibility: 'hidden', 'pointer-events': 'none' }, m.svg);
    const alvoHover = el('rect', { x: m.L, y: m.T, width: m.W, height: m.H, class: 'alvo' }, m.svg);
    alvoHover.addEventListener('mousemove', (e) => {
      const r = m.svg.getBoundingClientRect();
      const xv = ((e.clientX - r.left) / r.width) * m.largura;
      const t = t0 + ((xv - m.L) / m.W) * (t1 - t0);
      const p = pontos.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
      mira.setAttribute('x1', X(p.t)); mira.setAttribute('x2', X(p.t)); mira.setAttribute('visibility', 'visible');
      ponto.setAttribute('cx', X(p.t)); ponto.setAttribute('cy', Y(p.v)); ponto.setAttribute('visibility', 'visible');
      mostrarDica(e, `<b>${hm(new Date(p.t).toISOString())}</b><div><b>${num(p.v)}</b> pessoas no evento</div>` +
        linhaDica(cor('--s-fem'), 'Feminino', num(p.fem)) + linhaDica(cor('--s-masc'), 'Masculino', num(p.masc)));
    });
    alvoHover.addEventListener('mouseleave', () => { esconderDica(); mira.setAttribute('visibility', 'hidden'); ponto.setAttribute('visibility', 'hidden'); });
  }

  function tabela(alvo, cab, linhas) {
    alvo.innerHTML = `<table class="pe-tabela"><thead><tr>${cab.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
      linhas.map((l) => `<tr>${l.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
  }
  function legenda(alvo, series) {
    alvo.innerHTML = series.map((s) => `<span><i style="background:${s.cor()}"></i>${esc(s.nome)}</span>`).join('');
  }

  // ------------------------------------------------------------ tela
  function render() {
    const d = dados;
    fuso = d.fuso;
    $('#fuso').textContent = d.fuso.replace('America/', '').replace('_', ' ');
    $('#atualizado').textContent = `Atualizado às ${hm(d.geradoEm)}${d.dia === d.hoje ? ' · atualiza sozinho a cada minuto' : ''}`;
    $('#dias').innerHTML = (d.dias.length ? d.dias : [d.dia]).map((x) =>
      `<button class="pe-dia" role="tab" data-dia="${x}" aria-selected="${x === d.dia}">${x === d.hoje ? 'Hoje' : nomeDia(x)}</button>`).join('');

    const r = d.resumo, p = r.pessoas, pm = d.permanencia;
    $('#k-pessoas').textContent = num(p.total);
    $('#k-pessoas-det').textContent = `${num(p.feminino)} fem. · ${num(p.masculino)} masc.${p.semSexo ? ` · ${num(p.semSexo)} sem sexo` : ''}`;
    $('#k-agora').textContent = r.noEventoAgora == null ? '–' : num(r.noEventoAgora);
    $('#k-agora-det').textContent = r.noEventoAgora == null ? 'só para o dia de hoje' : 'com comanda ativa';
    $('#k-pico').textContent = num(r.pico.presentes);
    $('#k-pico-det').textContent = r.pico.em ? `às ${hm(r.pico.em)}` : '';
    $('#k-perm').textContent = dur(pm.mediaMin);
    $('#k-perm-det').textContent = pm.visitasConcluidas ? `mediana ${dur(pm.medianaMin)} · ${num(pm.visitasConcluidas)} saídas` : 'ninguém saiu ainda';
    $('#k-voltaram').textContent = num(r.voltaram);
    $('#k-voltaram-det').textContent = p.total ? `${pct(r.voltaram / p.total)} do público` : '';
    $('#k-comandas').textContent = num(r.comandas);
    $('#k-comandas-det').textContent = r.primeiraEntrada ? `1ª às ${hm(r.primeiraEntrada)} · última às ${hm(r.ultimaEntrada)}` : '';

    // lotação
    const pontos = d.lotacao.map((x) => ({ t: new Date(x.t).getTime(), v: x.presentes, fem: x.feminino, masc: x.masculino }));
    area($('#g-lotacao'), pontos, { titulo: 'Lotação ao longo do dia' });
    tabela($('#t-lotacao'), ['Horário', 'Pessoas', 'Feminino', 'Masculino'], d.lotacao.map((x) => [hm(x.t), x.presentes, x.feminino, x.masculino]));

    // entradas por hora
    const cats = d.horas.map((h) => `${String(h.hora).padStart(2, '0')}h`);
    const seriesEnt = SERIES_SEXO.filter((s) => d.horas.some((h) => h[s.chave] > 0) || s.chave !== 'sem')
      .map((s) => ({ ...s, valores: d.horas.map((h) => h[s.chave]) }));
    legenda($('#l-entradas'), seriesEnt);
    barras($('#g-entradas'), cats, seriesEnt, { titulo: 'Entradas por hora', rotuloDica: (c) => `${c} às ${c.replace('h', '')}h59` });
    tabela($('#t-entradas'), ['Hora', 'Feminino', 'Masculino', 'Sem sexo', 'Total', 'Saídas'],
      d.horas.map((h) => [`${String(h.hora).padStart(2, '0')}h`, h.feminino, h.masculino, h.sem, h.feminino + h.masculino + h.sem, h.saidas]));
    if (r.picoEntradas?.total) $('#g-entradas').insertAdjacentHTML('beforeend', `<p class="pe-sub">Hora de maior chegada: <b>${String(r.picoEntradas.hora).padStart(2, '0')}h</b> (${num(r.picoEntradas.total)} entradas)</p>`);

    // saídas por hora
    barras($('#g-saidas'), cats, [{ nome: 'Saídas', cor: () => cor('--s-um'), valores: d.horas.map((h) => h.saidas) }], { titulo: 'Saídas por hora' });

    // sexo
    const tot = p.feminino + p.masculino + p.semSexo;
    const partes = [['Feminino', p.feminino, cor('--s-fem')], ['Masculino', p.masculino, cor('--s-masc')], ['Sem sexo', p.semSexo, cor('--s-sem')]].filter((x) => x[1] > 0);
    $('#g-sexo').innerHTML = tot ? `
      <div class="pe-barra100" role="img" aria-label="Público por sexo">${partes.map(([n, v, c]) =>
        `<div style="flex:${v};background:${c}" title="${n}: ${v}">${v / tot >= 0.12 ? pct(v / tot) : ''}</div>`).join('')}</div>
      <div class="pe-linhas">${partes.map(([n, v, c]) =>
        `<div class="pe-linha"><span><i style="background:${c}"></i>${n}</span><strong>${num(v)} · ${pct(v / tot)}</strong></div>`).join('')}</div>`
      : '<p class="pe-vazio">Sem dados neste dia.</p>';

    // permanência
    $('#perm-kpis').innerHTML = [
      ['Média por visita', dur(pm.mediaMin)],
      ['Mediana', dur(pm.medianaMin)],
      ['Média feminino', dur(pm.mediaFemininoMin)],
      ['Média masculino', dur(pm.mediaMasculinoMin)],
      ['Média por pessoa', dur(pm.mediaPorPessoaMin)],
    ].map(([a, b]) => `<div><span>${a}</span><strong>${b}</strong></div>`).join('');
    $('#perm-sub').textContent = `Quanto tempo cada visita durou, do cadastro até a devolução. ${num(pm.visitasConcluidas)} visitas concluídas` +
      (pm.emAndamento ? ` · ${num(pm.emAndamento)} ainda no evento (em média há ${dur(pm.mediaEmAndamentoMin)}).` : '.');
    const seriesPerm = SERIES_SEXO.filter((s) => s.chave !== 'sem' || pm.faixas.some((f) => f.sem > 0))
      .map((s) => ({ ...s, valores: pm.faixas.map((f) => f[s.chave]) }));
    legenda($('#l-perm'), seriesPerm);
    barras($('#g-perm'), pm.faixas.map((f) => f.rotulo), seriesPerm, { titulo: 'Tempo de permanência' });
    tabela($('#t-perm'), ['Faixa', 'Feminino', 'Masculino', 'Sem sexo'], pm.faixas.map((f) => [f.rotulo, f.feminino, f.masculino, f.sem]));

    // situação das comandas
    const st = [['Ativas (no evento)', r.ativas, cor('--s-um')], ['Devolvidas', r.devolvidas, '#9a9590'], ['Perdidas', r.perdidas, '#b42318']];
    $('#g-status').innerHTML = `<div class="pe-linhas">${st.map(([n, v, c]) =>
      `<div class="pe-linha"><span><i style="background:${c}"></i>${n}</span><strong>${num(v)}</strong><div class="trilho"><b style="width:${r.comandas ? (v / r.comandas) * 100 : 0}%;background:${c}"></b></div></div>`).join('')}</div>
      <p class="pe-sub" style="margin-top:10px">Taxa de devolução: <b>${pct(r.taxaDevolucao)}</b>${r.perdidas ? ` · perdas: <b>${(r.valorPerdas).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</b>` : ''}</p>`;

    // qualidade
    const q = d.qualidade;
    const itensQ = [['Com CPF', q.comCpf], ['Com telefone', q.comTelefone], ['Com e-mail', q.comEmail], ['Com foto do cartão', q.comFoto], ['Com sexo informado', q.total - q.semSexo]];
    $('#g-qualidade').innerHTML = q.total ? `<div class="pe-linhas">${itensQ.map(([n, v]) =>
      `<div class="pe-linha"><span>${n}</span><strong>${pct(v / q.total)}</strong><div class="trilho"><b style="width:${(v / q.total) * 100}%"></b></div></div>`).join('')}</div>`
      : '<p class="pe-vazio">Sem dados neste dia.</p>';

    // sorteio
    const s = d.sorteio;
    $('#g-sorteio').innerHTML = `<div class="pe-linhas">
      <div class="pe-linha"><span><i style="background:${cor('--s-fem')}"></i>Feminino</span><strong>${s.feminino} de 7</strong><div class="trilho"><b style="width:${Math.min(100, (s.feminino / 7) * 100)}%;background:${cor('--s-fem')}"></b></div></div>
      <div class="pe-linha"><span><i style="background:${cor('--s-masc')}"></i>Masculino</span><strong>${s.masculino} de 7</strong><div class="trilho"><b style="width:${Math.min(100, (s.masculino / 7) * 100)}%;background:${cor('--s-masc')}"></b></div></div>
    </div>${s.ausentes ? `<p class="pe-sub" style="margin-top:10px">${s.ausentes} sorteado(s) ausente(s), substituído(s).</p>` : ''}`;
  }

  async function carregar() {
    const qs = new URLSearchParams();
    if (chave) qs.set('chave', chave);
    if (diaSel) qs.set('dia', diaSel);
    const res = await fetch(`/api/admin/painel/estatisticas?${qs}`, { cache: 'no-store' });
    if (res.status === 401) {
      $('#conteudo').hidden = true;
      $('#sem-acesso').hidden = false;
      clearInterval(timer);
      return;
    }
    if (!res.ok) throw new Error('Falha ao carregar.');
    dados = await res.json();
    diaSel = dados.dia;
    $('#sem-acesso').hidden = true;
    $('#conteudo').hidden = false;
    render();
  }

  $('#dias').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dia]');
    if (!b) return;
    diaSel = b.dataset.dia;
    carregar().catch(() => {});
  });

  let redim;
  addEventListener('resize', () => { clearTimeout(redim); redim = setTimeout(() => dados && render(), 200); });

  carregar().catch(() => { $('#atualizado').textContent = 'Sem conexão — tentando de novo…'; });
  timer = setInterval(() => { if (!document.hidden && (!dados || dados.dia === dados.hoje)) carregar().catch(() => {}); }, 60000);
})();
