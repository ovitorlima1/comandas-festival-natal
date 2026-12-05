(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NS = 'http://www.w3.org/2000/svg';
  const cor = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
  const SERIES_SEXO = [
    { chave: 'feminino', nome: 'Feminino', cor: () => cor('--s-fem') },
    { chave: 'masculino', nome: 'Masculino', cor: () => cor('--s-masc') },
    { chave: 'sem', nome: 'Sem sexo informado', cor: () => cor('--s-sem') },
  ];
  const METRICAS = {
    presentes: { nome: 'Lotação', unidade: 'pessoas no evento', sub: 'Pessoas no evento a cada 15 minutos. Toque num quadro.', topo: 'Horário mais cheio' },
    entradas: { nome: 'Entradas', unidade: 'entradas', sub: 'Comandas cadastradas a cada 15 minutos. Toque num quadro.', topo: 'Maior movimento de entrada' },
    saidas: { nome: 'Saídas', unidade: 'saídas', sub: 'Comandas devolvidas a cada 15 minutos. Toque num quadro.', topo: 'Maior movimento de saída' },
  };

  const chave = new URLSearchParams(location.search).get('chave') || '';
  let fin = null, dados = null, diaSel = '', timer = null, fuso = 'America/Recife', vista = null, metrica = 'presentes';

  // ------------------------------------------------------------ formatação
  const num = (v) => (v == null ? '–' : Number(v).toLocaleString('pt-BR'));
  const pct = (v) => (v == null || !isFinite(v) ? '–' : `${Math.round(v * 100)}%`);
  const hm = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: fuso }) : '–');
  const hh = (h) => `${String(h).padStart(2, '0')}h`;
  const faixaHora = (h, m) => { const f = (x) => `${String(Math.floor(x / 60) % 24).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; return `${f(h * 60 + m)}–${f(h * 60 + m + 15)}`; };
  function dur(min) {
    if (min == null) return '–';
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
  }
  const nomeDia = (d, curto) => {
    const [a, m, dd] = d.split('-').map(Number);
    return new Date(Date.UTC(a, m - 1, dd, 12)).toLocaleDateString('pt-BR', curto ? { day: '2-digit', month: '2-digit', timeZone: 'UTC' } : { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' });
  };
  const brl = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const brl0 = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

  // ------------------------------------------------------------ dica (tooltip) — funciona com mouse e toque
  const dica = $('#dica');
  function mostrarDica(e, html) {
    dica.innerHTML = html;
    dica.hidden = false;
    const r = dica.getBoundingClientRect();
    const toque = e.pointerType === 'touch';
    let x = e.clientX + 14, y = toque ? e.clientY - r.height - 24 : e.clientY + 14;
    if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14;
    if (y < 8) y = e.clientY + 24;
    if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14;
    dica.style.left = `${Math.max(8, x)}px`;
    dica.style.top = `${Math.max(8, y)}px`;
  }
  const esconderDica = () => { dica.hidden = true; document.querySelectorAll('.pv-cel.sel').forEach((c) => c.classList.remove('sel')); };
  const linhaDica = (c, nome, valor) => `<div class="lin"><i style="background:${c}"></i>${esc(nome)}: <b>${valor}</b></div>`;
  function ligarDica(no, fn, aoSair) {
    no.addEventListener('pointermove', fn);
    no.addEventListener('pointerdown', fn);
    no.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { esconderDica(); aoSair && aoSair(); } });
  }
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.alvo, .pv-cel')) esconderDica(); });
  addEventListener('scroll', () => esconderDica(), true);

  // ------------------------------------------------------------ SVG
  function el(tag, attrs = {}, pai) {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    if (pai) pai.appendChild(n);
    return n;
  }
  function escalaY(max) {
    const bruto = Math.max(1, max) / 4;
    const p = 10 ** Math.floor(Math.log10(bruto));
    const passo = Math.max(1, Math.round([1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= bruto)));
    return { passo, topo: Math.max(1, Math.ceil(max / passo) * passo) };
  }
  function moldura(alvo, { L = 44, R = 8, T = 18, B = 24, altura } = {}) {
    alvo.innerHTML = '';
    const largura = Math.max(280, alvo.clientWidth || 600);
    const alt = altura || (largura < 520 ? 200 : 240);
    const svg = el('svg', { viewBox: `0 0 ${largura} ${alt}`, role: 'img' }, alvo);
    return { svg, W: largura - L - R, H: alt - T - B, L, T, largura, altura: alt };
  }
  function eixoY(m, topo, passo) {
    const g = el('g', { class: 'eixo' }, m.svg);
    for (let v = 0; v <= topo; v += passo) {
      const y = m.T + m.H - (v / topo) * m.H;
      el('line', { x1: m.L, x2: m.L + m.W, y1: y, y2: y, class: v ? 'grade' : 'base' }, g);
      el('text', { x: m.L - 6, y: y + 4, 'text-anchor': 'end' }, g).textContent = v >= 10000 ? `${(v / 1000).toLocaleString('pt-BR')} mil` : num(v);
    }
  }
  const textoEixo = (m, x, txt, ancora = 'middle') =>
    (el('text', { x, y: m.T + m.H + 16, 'text-anchor': ancora, style: `font:500 11px Inter,sans-serif;fill:${cor('--tinta-2')}` }, m.svg).textContent = txt);

  // Barras (empilhadas quando há mais de uma série)
  function barras(alvo, categorias, series, { titulo = '', rotuloDica = (c) => c, formato = num } = {}) {
    const totais = categorias.map((_, i) => series.reduce((s, se) => s + se.valores[i], 0));
    if (!totais.some(Boolean)) return void (alvo.innerHTML = '<p class="pv-vazio">Sem dados neste dia.</p>');
    const m = moldura(alvo);
    m.svg.setAttribute('aria-label', titulo);
    const { topo, passo } = escalaY(Math.max(...totais));
    eixoY(m, topo, passo);
    const banda = m.W / categorias.length;
    const larg = Math.max(4, Math.min(40, banda * 0.68));
    const passoRotulo = Math.ceil(categorias.length / Math.max(1, Math.floor(m.W / 44)));
    categorias.forEach((cat, i) => {
      const x = m.L + i * banda + (banda - larg) / 2;
      let base = m.T + m.H;
      const visiveis = series.filter((s) => s.valores[i] > 0);
      visiveis.forEach((s, j) => {
        const h = (s.valores[i] / topo) * m.H;
        const gap = j > 0 ? 2 : 0; // 2px de superfície entre segmentos
        const y = base - h;
        const alturaSeg = Math.max(0, h - gap);
        if (j === visiveis.length - 1 && alturaSeg > 4) {
          const r = Math.min(4, larg / 2);
          el('path', { d: `M${x},${base - gap} V${y + r} Q${x},${y} ${x + r},${y} H${x + larg - r} Q${x + larg},${y} ${x + larg},${y + r} V${base - gap} Z`, fill: s.cor() }, m.svg);
        } else {
          el('rect', { x, y, width: larg, height: alturaSeg, fill: s.cor() }, m.svg);
        }
        base = y;
      });
      if (i % passoRotulo === 0) textoEixo(m, m.L + i * banda + banda / 2, cat);
      const alvoHover = el('rect', { x: m.L + i * banda, y: 0, width: banda, height: m.T + m.H, class: 'alvo' }, m.svg);
      ligarDica(alvoHover, (e) => {
        const linhas = series.map((s) => linhaDica(s.cor(), s.nome, formato(s.valores[i]))).join('');
        mostrarDica(e, `<b>${esc(rotuloDica(cat))}</b>${series.length > 1 ? linhas + `<div>Total: <b>${formato(totais[i])}</b></div>` : `<div><b>${formato(totais[i])}</b></div>`}`);
      });
    });
  }

  // Área de uma série, com mira e dica
  function area(alvo, pontos, { titulo = '' } = {}) {
    if (!pontos.length) return void (alvo.innerHTML = '<p class="pv-vazio">Sem dados neste dia.</p>');
    const m = moldura(alvo);
    m.svg.setAttribute('aria-label', titulo);
    const { topo, passo } = escalaY(Math.max(...pontos.map((p) => p.v)));
    eixoY(m, topo, passo);
    const t0 = pontos[0].t, t1 = Math.max(pontos[pontos.length - 1].t, t0 + 1);
    const X = (t) => m.L + ((t - t0) / (t1 - t0)) * m.W;
    const Y = (v) => m.T + m.H - (v / topo) * m.H;
    const linha = pontos.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
    const verde = cor('--s-um');
    el('path', { d: `${linha} L${X(t1)},${m.T + m.H} L${X(t0)},${m.T + m.H} Z`, fill: verde, 'fill-opacity': 0.12 }, m.svg);
    el('path', { d: linha, fill: 'none', stroke: verde, 'stroke-width': 2, 'stroke-linejoin': 'round' }, m.svg);
    const umaHora = 3600e3;
    const passoH = Math.max(1, Math.ceil(((t1 - t0) / umaHora) / Math.max(1, Math.floor(m.W / 52))));
    for (let t = Math.ceil(t0 / umaHora) * umaHora; t <= t1; t += passoH * umaHora) textoEixo(m, X(t), hm(new Date(t).toISOString()).replace(':00', 'h'));
    const pico = pontos.reduce((a, b) => (b.v > a.v ? b : a));
    el('circle', { cx: X(pico.t), cy: Y(pico.v), r: 5, fill: verde, stroke: '#fff', 'stroke-width': 2 }, m.svg);
    const ancora = X(pico.t) > m.L + m.W - 70 ? 'end' : X(pico.t) < m.L + 70 ? 'start' : 'middle';
    el('text', { x: X(pico.t), y: Y(pico.v) - 9, 'text-anchor': ancora, style: `font:700 12px Inter,sans-serif;fill:${cor('--tinta')}` }, m.svg).textContent = `pico ${num(pico.v)} às ${hm(new Date(pico.t).toISOString())}`;
    const mira = el('line', { y1: m.T, y2: m.T + m.H, class: 'mira-v', visibility: 'hidden' }, m.svg);
    const ponto = el('circle', { r: 5, fill: verde, stroke: '#fff', 'stroke-width': 2, visibility: 'hidden', 'pointer-events': 'none' }, m.svg);
    const alvoHover = el('rect', { x: m.L, y: 0, width: m.W, height: m.T + m.H, class: 'alvo' }, m.svg);
    ligarDica(alvoHover, (e) => {
      const r = m.svg.getBoundingClientRect();
      const xv = ((e.clientX - r.left) / r.width) * m.largura;
      const t = t0 + ((xv - m.L) / m.W) * (t1 - t0);
      const p = pontos.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
      mira.setAttribute('x1', X(p.t)); mira.setAttribute('x2', X(p.t)); mira.setAttribute('visibility', 'visible');
      ponto.setAttribute('cx', X(p.t)); ponto.setAttribute('cy', Y(p.v)); ponto.setAttribute('visibility', 'visible');
      mostrarDica(e, `<b>${hm(new Date(p.t).toISOString())}</b><div><b>${num(p.v)}</b> pessoas no evento</div>` +
        linhaDica(cor('--s-fem'), 'Feminino', num(p.fem)) + linhaDica(cor('--s-masc'), 'Masculino', num(p.masc)));
    }, () => { mira.setAttribute('visibility', 'hidden'); ponto.setAttribute('visibility', 'hidden'); });
  }

  // Minigráfico do destaque (sem eixos)
  function spark(alvo, pontos) {
    alvo.innerHTML = '';
    if (pontos.length < 2) return;
    const W = 300, H = 56;
    const max = Math.max(1, ...pontos.map((p) => p.v));
    const t0 = pontos[0].t, t1 = pontos[pontos.length - 1].t;
    const X = (t) => ((t - t0) / Math.max(1, t1 - t0)) * W;
    const Y = (v) => H - 4 - (v / max) * (H - 10);
    const linha = pontos.map((p, i) => `${i ? 'L' : 'M'}${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ');
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none' }, alvo);
    const verde = cor('--s-um');
    el('path', { d: `${linha} L${W},${H} L0,${H} Z`, fill: verde, 'fill-opacity': 0.1 }, svg);
    el('path', { d: linha, fill: 'none', stroke: verde, 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' }, svg);
  }

  // ------------------------------------------------------------ mapa de calor
  const nivel = (v, max) => (v <= 0 ? 0 : Math.max(1, Math.min(5, Math.ceil((v / max) * 5))));
  function escalaCalor(max, unidade) {
    return `<span class="pv-escala">menos ${[0, 1, 2, 3, 4, 5].map((n) => `<i style="background:var(--q${n})"></i>`).join('')} mais</span><span>máx. ${num(max)} ${esc(unidade)}</span>`;
  }
  function textoSlot(s, met) {
    const quando = met === 'presentes' ? `às ${String(s.hora).padStart(2, '0')}:${String(s.min).padStart(2, '0')}` : faixaHora(s.hora, s.min);
    return `<b>${quando}</b><div><b>${num(s[met])}</b> ${METRICAS[met].unidade}</div>` +
      (met === 'presentes' ? linhaDica(cor('--s-fem'), 'Feminino', num(s.feminino)) + linhaDica(cor('--s-masc'), 'Masculino', num(s.masculino))
        : `<div style="opacity:.8">${met === 'entradas' ? `${num(s.saidas)} saídas` : `${num(s.entradas)} entradas`} no mesmo intervalo</div>`);
  }
  function mapaCalor(alvo, slots, met) {
    if (!slots.length) return void (alvo.innerHTML = '<p class="pv-vazio">Sem dados neste dia.</p>');
    const horas = [];
    for (const s of slots) if (!horas.includes(s.hora)) horas.push(s.hora);
    const quartos = [0, 15, 30, 45];
    const max = Math.max(1, ...slots.map((s) => s[met]));
    const topo = slots.reduce((a, b) => (b[met] > a[met] ? b : a));
    const largo = alvo.clientWidth >= 700 && horas.length > 4; // no computador: horas nas colunas
    const cel = (h, q) => {
      const i = slots.findIndex((s) => s.hora === h && s.min === q);
      if (i < 0) return '<div class="pv-cel fora"></div>';
      const s = slots[i], v = s[met];
      return `<div class="pv-cel n${nivel(v, max)}${s === topo && v > 0 ? ' topo' : ''}" data-i="${i}" role="cell" aria-label="${esc(faixaHora(h, q))}: ${num(v)} ${esc(METRICAS[met].unidade)}">${v || ''}</div>`;
    };
    let html;
    if (largo) {
      html = `<div class="pv-calor" role="table" style="grid-template-columns:36px repeat(${horas.length},minmax(0,1fr))">
        <div></div>${horas.map((h) => `<div class="cab">${hh(h)}</div>`).join('')}
        ${quartos.map((q) => `<div class="hora">:${String(q).padStart(2, '0')}</div>${horas.map((h) => cel(h, q)).join('')}`).join('')}</div>`;
    } else {
      html = `<div class="pv-calor" role="table">
        <div></div>${quartos.map((q) => `<div class="cab">:${String(q).padStart(2, '0')}</div>`).join('')}
        ${horas.map((h) => `<div class="hora">${hh(h)}</div>${quartos.map((q) => cel(h, q)).join('')}`).join('')}</div>`;
    }
    html += `<div class="pv-calor-pe">${escalaCalor(max, METRICAS[met].unidade)}</div>`;
    if (topo[met] > 0) html += `<p class="pv-destaque">${METRICAS[met].topo}: <b>${met === 'presentes' ? `${String(topo.hora).padStart(2, '0')}:${String(topo.min).padStart(2, '0')}` : faixaHora(topo.hora, topo.min)}</b> · <b>${num(topo[met])}</b> ${esc(METRICAS[met].unidade)}</p>`;
    alvo.innerHTML = html;
    const grade = $('.pv-calor', alvo);
    const mostrar = (e) => {
      const c = e.target.closest('.pv-cel[data-i]');
      if (!c) return;
      document.querySelectorAll('.pv-cel.sel').forEach((x) => x !== c && x.classList.remove('sel'));
      c.classList.add('sel');
      mostrarDica(e, textoSlot(slots[c.dataset.i], met));
    };
    grade.addEventListener('pointerdown', mostrar);
    grade.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && mostrar(e));
    grade.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && esconderDica());
  }
  // dia × hora (entradas), para comparar os dias do evento
  function mapaDias(alvo, porDia) {
    const usadas = [];
    for (let h = 0; h < 24; h++) if (porDia.some((d) => d.entradas[h] > 0)) usadas.push(h);
    if (!usadas.length) return void (alvo.innerHTML = '<p class="pv-vazio">Sem dados.</p>');
    const horas = [];
    for (let h = usadas[0]; h <= usadas[usadas.length - 1]; h++) horas.push(h);
    const max = Math.max(1, ...porDia.flatMap((d) => d.entradas));
    alvo.innerHTML = `<div class="pv-rolagem"><div class="pv-calor pv-calor-dias" role="table" style="grid-template-columns:auto repeat(${horas.length},34px)">
      <div></div>${horas.map((h) => `<div class="cab">${hh(h)}</div>`).join('')}
      ${porDia.map((d, di) => `<div class="hora">${d.dia === dados.hoje ? 'Hoje' : nomeDia(d.dia)}</div>${horas.map((h) =>
        `<div class="pv-cel n${nivel(d.entradas[h], max)}" data-d="${di}" data-h="${h}" aria-label="${esc(nomeDia(d.dia))} ${hh(h)}: ${num(d.entradas[h])} entradas">${d.entradas[h] || ''}</div>`).join('')}`).join('')}
    </div></div><div class="pv-calor-pe">${escalaCalor(max, 'entradas por hora')}</div>`;
    const grade = $('.pv-calor', alvo);
    const mostrar = (e) => {
      const c = e.target.closest('.pv-cel[data-d]');
      if (!c) return;
      const d = porDia[c.dataset.d], h = Number(c.dataset.h);
      mostrarDica(e, `<b>${esc(nomeDia(d.dia))} · ${hh(h)}</b><div><b>${num(d.entradas[h])}</b> entradas</div>`);
    };
    grade.addEventListener('pointerdown', mostrar);
    grade.addEventListener('pointermove', (e) => e.pointerType === 'mouse' && mostrar(e));
    grade.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && esconderDica());
  }

  // ------------------------------------------------------------ peças de HTML
  function tabelaHtml(cab, linhas) {
    return `<details><summary>Ver tabela</summary><table class="pv-tabela"><thead><tr>${cab.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${
      linhas.map((l) => `<tr>${l.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></details>`;
  }
  const legendaHtml = (series) => series.map((s) => `<span><i style="background:${s.cor()}"></i>${esc(s.nome)}</span>`).join('');
  const miniHtml = (itens) => `<div class="pv-mini">${itens.map(([a, b, c]) => `<div><span>${esc(a)}</span><strong>${b}</strong>${c ? `<small>${c}</small>` : ''}</div>`).join('')}</div>`;
  const bloco = (titulo, sub, corpo) => `<section class="pv-bloco"><h3>${esc(titulo)}</h3>${sub ? `<p class="pv-sub">${sub}</p>` : ''}${corpo}</section>`;
  function medidores(itens, total) {
    return `<div class="pv-linhas">${itens.map(([n, v, c, rot]) =>
      `<div class="pv-linha"><span>${c ? `<i style="background:${c}"></i>` : ''}${esc(n)}</span><strong>${rot ?? num(v)}</strong><div class="trilho"><b style="width:${total ? Math.min(100, (v / total) * 100) : 0}%${c ? `;background:${c}` : ''}"></b></div></div>`).join('')}</div>`;
  }
  function sexoHtml(p) {
    const tot = p.feminino + p.masculino + p.semSexo;
    if (!tot) return '<p class="pv-vazio">Sem dados neste dia.</p>';
    const partes = [['Feminino', p.feminino, cor('--s-fem')], ['Masculino', p.masculino, cor('--s-masc')], ['Sem sexo', p.semSexo, cor('--s-sem')]].filter((x) => x[1] > 0);
    return `<div class="pv-barra100" role="img" aria-label="Público por sexo">${partes.map(([n, v, c]) =>
      `<div style="flex:${v};background:${c}" title="${n}: ${v}">${v / tot >= 0.12 ? pct(v / tot) : ''}</div>`).join('')}</div>
      <div class="pv-linhas">${partes.map(([n, v, c]) => `<div class="pv-linha"><span><i style="background:${c}"></i>${n}</span><strong>${num(v)} · ${pct(v / tot)}</strong></div>`).join('')}</div>`;
  }
  const segHtml = () => `<div class="pv-seg" role="tablist" aria-label="O que mostrar no mapa">${Object.entries(METRICAS).map(([k, v]) =>
    `<button data-metrica="${k}" role="tab" aria-selected="${k === metrica}">${v.nome}</button>`).join('')}</div>`;
  const pontosLotacao = () => dados.lotacao.map((x) => ({ t: new Date(x.t).getTime(), v: x.presentes, fem: x.feminino, masc: x.masculino }));
  const seriesEntradas = () => SERIES_SEXO.filter((s) => s.chave !== 'sem' || dados.horas.some((h) => h.sem > 0))
    .map((s) => ({ ...s, valores: dados.horas.map((h) => h[s.chave]) }));
  const catsHoras = () => dados.horas.map((h) => hh(h.hora));
  const ehHoje = () => dados.dia === dados.hoje;

  // ------------------------------------------------------------ telas de detalhe
  const VISTAS = {
    agora: {
      titulo: 'Lotação',
      render(c) {
        const r = dados.resumo, pm = dados.permanencia;
        c.innerHTML = miniHtml([
          ...(ehHoje() ? [['No evento agora', num(r.noEventoAgora), pm.emAndamento ? `em média há ${dur(pm.mediaEmAndamentoMin)}` : '']] : []),
          ['Pico de lotação', num(r.pico.presentes), r.pico.em ? `às ${hm(r.pico.em)}` : ''],
          ['Primeira entrada', hm(r.primeiraEntrada), ''],
          ['Última entrada', hm(r.ultimaEntrada), ''],
          ['Entradas', num(r.comandas), 'comandas no dia'],
          ['Saídas', num(r.devolvidas), 'comandas devolvidas'],
        ]) +
          bloco('Lotação ao longo do dia', 'Toque ou arraste no gráfico para ver cada horário.', '<div class="pv-grafico" id="d-area"></div>') +
          bloco('Mapa de calor da lotação', METRICAS.presentes.sub, '<div id="d-calor"></div>') +
          bloco('Tabela', '', tabelaHtml(['Horário', 'Pessoas', 'Fem.', 'Masc.', 'Entr.', 'Saíd.'], dados.lotacao.map((x) => [hm(x.t), x.presentes, x.feminino, x.masculino, x.entradas, x.saidas])));
        area($('#d-area', c), pontosLotacao(), { titulo: 'Lotação ao longo do dia' });
        mapaCalor($('#d-calor', c), dados.lotacao, 'presentes');
      },
    },
    calor: {
      titulo: 'Mapa de calor',
      render(c) {
        const top = [...dados.lotacao].filter((s) => s[metrica] > 0).sort((a, b) => b[metrica] - a[metrica]).slice(0, 5);
        c.innerHTML = segHtml() +
          bloco(METRICAS[metrica].nome + ' por horário', METRICAS[metrica].sub, '<div id="d-calor"></div>') +
          bloco('Horários de maior ' + (metrica === 'presentes' ? 'lotação' : metrica === 'entradas' ? 'entrada' : 'saída'), '',
            top.length ? `<ol class="pv-ranking">${top.map((s) => `<li><span>${metrica === 'presentes' ? `às ${String(s.hora).padStart(2, '0')}:${String(s.min).padStart(2, '0')}` : faixaHora(s.hora, s.min)}</span><b>${num(s[metrica])}</b></li>`).join('')}</ol>` : '<p class="pv-vazio">Sem dados.</p>') +
          (dados.porDia.length > 1 ? bloco('Comparar dias', 'Entradas por hora em cada dia do evento. Arraste para o lado no celular.', '<div id="d-dias"></div>') : '');
        mapaCalor($('#d-calor', c), dados.lotacao, metrica);
        if (dados.porDia.length > 1) mapaDias($('#d-dias', c), dados.porDia);
      },
    },
    pessoas: {
      titulo: 'Público',
      render(c) {
        const p = dados.resumo.pessoas, q = dados.qualidade;
        c.innerHTML = miniHtml([
          ['Pessoas únicas', num(p.total), `${num(dados.resumo.comandas)} comandas`],
          ['Feminino', num(p.feminino), pct(p.total ? p.feminino / p.total : null)],
          ['Masculino', num(p.masculino), pct(p.total ? p.masculino / p.total : null)],
          ['Saíram e voltaram', num(p.voltaram), 'contadas uma vez'],
          ['Ainda no evento', ehHoje() ? num(p.noEvento) : '–', ehHoje() ? 'pessoas' : 'só para hoje'],
          ['Só pelo nome', num(p.soPeloNome), 'cadastro sem CPF'],
        ]) +
          bloco('Público por sexo', 'Pessoas únicas (quem voltou conta uma vez).', sexoHtml(p)) +
          bloco('Como as pessoas são contadas', '', `<p class="pv-texto">Cada pessoa é identificada pelo <b>CPF</b>. Sem CPF, pelo <b>nome completo</b> (ignorando acentos e maiúsculas). Quem sai e volta com outra comanda conta <b>uma vez</b>. Dois homônimos com CPFs diferentes contam como duas pessoas.</p>`) +
          bloco('Qualidade do cadastro', 'Quanto mais CPF, mais exata a contagem.', q.total ? medidores([
            ['Com CPF', q.comCpf, null, pct(q.comCpf / q.total)],
            ['Com telefone', q.comTelefone, null, pct(q.comTelefone / q.total)],
            ['Com e-mail', q.comEmail, null, pct(q.comEmail / q.total)],
            ['Com sexo informado', q.total - q.semSexo, null, pct((q.total - q.semSexo) / q.total)],
            ['Com foto do cartão', q.comFoto, null, pct(q.comFoto / q.total)],
          ], q.total) : '<p class="pv-vazio">Sem dados.</p>');
      },
    },
    permanencia: {
      titulo: 'Tempo de permanência',
      render(c) {
        const pm = dados.permanencia;
        const series = SERIES_SEXO.filter((s) => s.chave !== 'sem' || pm.faixas.some((f) => f.sem > 0)).map((s) => ({ ...s, valores: pm.faixas.map((f) => f[s.chave]) }));
        c.innerHTML = miniHtml([
          ['Média por visita', dur(pm.mediaMin), `${num(pm.visitasConcluidas)} visitas concluídas`],
          ['Mediana', dur(pm.medianaMin), 'metade ficou menos que isso'],
          ['Média por pessoa', dur(pm.mediaPorPessoaMin), 'soma as visitas de quem voltou'],
          ['Média feminino', dur(pm.mediaFemininoMin), ''],
          ['Média masculino', dur(pm.mediaMasculinoMin), ''],
          ['Maior permanência', dur(pm.maiorMin), ''],
        ]) +
          (pm.emAndamento ? bloco('Ainda no evento', '', `<p class="pv-texto"><b>${num(pm.emAndamento)}</b> comandas ativas, em média há <b>${dur(pm.mediaEmAndamentoMin)}</b>. Elas entram no cálculo quando forem devolvidas.</p>`) : '') +
          bloco('Quanto tempo as pessoas ficaram', 'Visitas concluídas por faixa de tempo, por sexo.', `<div class="pv-legenda">${legendaHtml(series)}</div><div class="pv-grafico" id="d-perm"></div>` +
            tabelaHtml(['Faixa', 'Fem.', 'Masc.', 'Sem sexo'], pm.faixas.map((f) => [f.rotulo, f.feminino, f.masculino, f.sem])));
        barras($('#d-perm', c), pm.faixas.map((f) => f.rotulo), series, { titulo: 'Tempo de permanência' });
      },
    },
    voltaram: {
      titulo: 'Saíram e voltaram',
      render(c) {
        const r = dados.resumo, p = r.pessoas, pm = dados.permanencia;
        c.innerHTML = miniHtml([
          ['Pessoas que voltaram', num(r.voltaram), p.total ? `${pct(r.voltaram / p.total)} do público` : ''],
          ['Comandas dessas pessoas', num(r.visitasDeQuemVoltou), r.voltaram ? `${(r.visitasDeQuemVoltou / r.voltaram).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} por pessoa` : ''],
          ['Permanência por pessoa', dur(pm.mediaPorPessoaMin), `por visita: ${dur(pm.mediaMin)}`],
        ]) +
          bloco('O que isso mostra', '', `<p class="pv-texto">São pessoas que devolveram a comanda, saíram e entraram de novo com <b>outra comanda</b> no mesmo dia. Elas aparecem <b>uma vez</b> na contagem de pessoas. A ligação é feita pelo CPF ou, sem CPF, pelo nome completo.</p>`) +
          bloco('Retorno no público', '', medidores([
            ['Vieram uma vez', p.total - r.voltaram, cor('--s-um')],
            ['Saíram e voltaram', r.voltaram, cor('--dourado')],
          ], p.total));
      },
    },
    comandas: {
      titulo: 'Comandas',
      render(c) {
        const r = dados.resumo;
        c.innerHTML = miniHtml([
          ['Total no dia', num(r.comandas), ''],
          ['Ativas', num(r.ativas), 'pessoas no evento'],
          ['Devolvidas', num(r.devolvidas), `${pct(r.taxaDevolucao)} do total`],
          ['Perdidas', num(r.perdidas), r.perdidas ? brl(r.valorPerdas) : 'nenhuma'],
        ]) +
          bloco('Situação dos cartões', '', medidores([
            ['Ativas (no evento)', r.ativas, cor('--s-um')],
            ['Devolvidas', r.devolvidas, cor('--s-sem')],
            ['Perdidas', r.perdidas, '#b42318'],
          ], r.comandas)) +
          bloco('Saídas por hora', 'Comandas devolvidas em cada hora.', '<div class="pv-grafico" id="d-saidas"></div>');
        barras($('#d-saidas', c), catsHoras(), [{ nome: 'Saídas', cor: () => cor('--s-um'), valores: dados.horas.map((h) => h.saidas) }], { titulo: 'Saídas por hora', rotuloDica: (x) => `${x} às ${x.replace('h', '')}h59` });
      },
    },
    entradas: {
      titulo: 'Entradas por hora',
      render(c) {
        const r = dados.resumo, series = seriesEntradas();
        const linhas = dados.horas.map((h) => [hh(h.hora), h.feminino, h.masculino, h.sem, h.feminino + h.masculino + h.sem, h.saidas]);
        c.innerHTML = miniHtml([
          ['Hora de maior chegada', r.picoEntradas?.total ? hh(r.picoEntradas.hora) : '–', r.picoEntradas?.total ? `${num(r.picoEntradas.total)} entradas` : ''],
          ['Primeira entrada', hm(r.primeiraEntrada), ''],
          ['Última entrada', hm(r.ultimaEntrada), ''],
        ]) +
          bloco('Entradas por hora, por sexo', 'Toque numa barra para ver os números.', `<div class="pv-legenda">${legendaHtml(series)}</div><div class="pv-grafico" id="d-ent"></div>`) +
          bloco('Entradas × saídas', 'Quanto entrou e quanto saiu em cada hora.', '<div class="pv-legenda" id="d-es-l"></div><div class="pv-grafico" id="d-es"></div>' +
            tabelaHtml(['Hora', 'Fem.', 'Masc.', 'Sem sexo', 'Entradas', 'Saídas'], linhas)) +
          (dados.porDia.length > 1 ? bloco('Comparar dias', 'Entradas por hora em cada dia do evento.', '<div id="d-dias"></div>') : '');
        barras($('#d-ent', c), catsHoras(), series, { titulo: 'Entradas por hora', rotuloDica: (x) => `${x} às ${x.replace('h', '')}h59` });
        // entradas e saídas lado a lado (duas barras finas por hora)
        const es = [{ nome: 'Entradas', cor: () => cor('--s-um'), chave: 'e' }, { nome: 'Saídas', cor: () => cor('--q2'), chave: 's' }];
        $('#d-es-l', c).innerHTML = legendaHtml(es);
        barrasLado($('#d-es', c), catsHoras(), [dados.horas.map((h) => h.feminino + h.masculino + h.sem), dados.horas.map((h) => h.saidas)], es);
        if (dados.porDia.length > 1) mapaDias($('#d-dias', c), dados.porDia);
      },
    },
    sorteio: {
      titulo: 'Sorteio',
      render(c) {
        const s = dados.sorteio;
        const total = s.totalFeminino + s.totalMasculino, feitos = s.feminino + s.masculino;
        c.innerHTML = miniHtml([
          ['Prêmios entregues', `${num(feitos)} de ${num(total)}`, pct(total ? feitos / total : 0)],
          ['Feminino', `${num(s.feminino)} de ${num(s.totalFeminino)}`, ''],
          ['Masculino', `${num(s.masculino)} de ${num(s.totalMasculino)}`, ''],
        ]) +
          s.rodadas.map((rd) => bloco(rd.titulo, `${rd.totalFeminino} femininos e ${rd.totalMasculino} masculinos`, medidores([
            ['Feminino', rd.feminino, cor('--s-fem'), `${rd.feminino} de ${rd.totalFeminino}`],
            ['Masculino', rd.masculino, cor('--s-masc'), `${rd.masculino} de ${rd.totalMasculino}`],
          ].map((x, i) => [...x.slice(0, 3), x[3]]), 1).replace(/width:([\d.]+)%/g, (m0, w) => m0))).join('') +
          bloco('Regras', '', `<p class="pv-texto">Concorrem só as <b>comandas ativas</b> (pessoa ainda no evento). Quem é sorteado não concorre de novo. ${s.ausentes ? `<b>${s.ausentes}</b> sorteado(s) ausente(s) foram substituídos.` : ''}</p>`);
        // larguras corretas por rodada
        c.querySelectorAll('.pv-bloco').forEach((b, i) => {
          const rd = s.rodadas[i];
          if (!rd) return;
          const ws = [rd.totalFeminino ? rd.feminino / rd.totalFeminino : 0, rd.totalMasculino ? rd.masculino / rd.totalMasculino : 0];
          b.querySelectorAll('.trilho b').forEach((t, j) => (t.style.width = `${Math.min(100, ws[j] * 100)}%`));
        });
      },
    },
  };

  // ------------------------------------------------------------ financeiro (PDV Legal)
  function finOk() { return fin && fin.conectado && fin.resumo; }
  function porPessoaHora() {
    // vendas da hora ÷ média de pessoas no evento naquela hora
    return fin.porHora.map((h) => {
      const slots = dados.lotacao.filter((s) => s.hora === h.hora);
      const media = slots.length ? slots.reduce((a, s) => a + s.presentes, 0) / slots.length : 0;
      return { ...h, media, porPessoa: media >= 1 ? h.valor / media : null };
    });
  }
  VISTAS.financeiro = {
    titulo: 'Financeiro',
    render(c) {
      if (!finOk()) {
        c.innerHTML = bloco('Financeiro indisponível', '', `<p class="pv-texto">${esc(fin?.erro || 'O PDV ainda não foi conectado.')}</p>`);
        return;
      }
      const r = fin.resumo, pessoas = dados.resumo.pessoas.total;
      const ticket = r.vendas ? r.valor / r.vendas : null;
      const horas = fin.porHora.filter((h) => h.valor > 0);
      const h0 = horas.length ? horas[0].hora : 0, h1 = horas.length ? horas[horas.length - 1].hora : 23;
      const faixa = fin.porHora.filter((h) => h.hora >= h0 && h.hora <= h1);
      const pph = porPessoaHora().filter((h) => h.hora >= h0 && h.hora <= h1);
      const melhor = horas.reduce((a, b) => (b.valor > (a?.valor ?? -1) ? b : a), null);
      const totalPg = fin.pagamentos.reduce((a, x) => a + x.valor, 0);
      const maxProd = Math.max(1, ...fin.produtos.map((p) => p.quantidade));
      c.innerHTML = miniHtml([
        ['Faturamento', brl(r.valor), `${num(r.vendas)} vendas`],
        ['Ticket médio', ticket == null ? '–' : brl(ticket), 'por venda'],
        ['Gasto por pessoa', pessoas ? brl(r.valor / pessoas) : '–', `${num(pessoas)} pessoas únicas`],
        ['Itens vendidos', num(r.itens), r.vendas ? `${(r.itens / r.vendas).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} por venda` : ''],
        ['Melhor hora', melhor ? hh(melhor.hora) : '–', melhor ? brl0(melhor.valor) : ''],
        ['Descontos', brl(r.descontos), r.acrescimos ? `acréscimos ${brl(r.acrescimos)}` : ''],
      ]) +
        bloco('Vendas por hora', 'Faturamento de cada hora no PDV.', '<div class="pv-grafico" id="d-fin-hora"></div>' +
          tabelaHtml(['Hora', 'Vendas (R$)', 'Pessoas no evento (média)', 'R$ por pessoa'], pph.map((h) => [hh(h.hora), brl(h.valor), h.media ? h.media.toFixed(0) : '–', h.porPessoa == null ? '–' : brl(h.porPessoa)]))) +
        bloco('Quanto cada pessoa gasta, por hora', 'Vendas da hora divididas pela média de pessoas no evento naquela hora.', '<div class="pv-grafico" id="d-fin-pp"></div>') +
        bloco('Formas de pagamento', '', totalPg ? medidores(fin.pagamentos.sort((a, b) => b.valor - a.valor).map((x) => [x.forma.charAt(0) + x.forma.slice(1).toLowerCase(), x.valor, null, `${brl0(x.valor)} · ${pct(x.valor / totalPg)}`]), totalPg) : '<p class="pv-vazio">Sem dados.</p>') +
        bloco('Produtos mais vendidos', 'Os 10 com mais unidades no dia.', fin.produtos.length ? `<div class="pv-linhas">${fin.produtos.map((p, i) =>
          `<div class="pv-produto"><span>${i + 1}. ${esc(p.nome.charAt(0) + p.nome.slice(1).toLowerCase())}</span><strong>${num(p.quantidade)} un.</strong><div class="trilho"><b style="width:${(p.quantidade / maxProd) * 100}%"></b></div><small>${brl(p.valor)}</small></div>`).join('')}</div>` : '<p class="pv-vazio">Sem dados.</p>') +
        `<p class="pv-nota">Dados do PDV Legal (somente leitura), consultados às ${hm(fin.consultadoEm)} e atualizados a cada minuto.</p>`;
      barras($('#d-fin-hora', c), faixa.map((h) => hh(h.hora)), [{ nome: 'Vendas', cor: () => cor('--s-um'), valores: faixa.map((h) => h.valor) }],
        { titulo: 'Vendas por hora', rotuloDica: (x) => `${x} às ${x.replace('h', '')}h59`, formato: brl });
      barras($('#d-fin-pp', c), pph.map((h) => hh(h.hora)), [{ nome: 'R$ por pessoa', cor: () => cor('--q3'), valores: pph.map((h) => h.porPessoa || 0) }],
        { titulo: 'Gasto por pessoa por hora', rotuloDica: (x) => `${x} às ${x.replace('h', '')}h59`, formato: brl });
    },
  };
  function renderFin() {
    const card = $('#fin-card');
    if (!fin || fin.oculto || !fin.configurado) return void (card.hidden = true);
    card.hidden = false;
    const ok = finOk();
    card.classList.toggle('desligado', !ok);
    $('#f-erro').hidden = ok;
    if (!ok) {
      $('#f-valor').textContent = '–';
      $('#f-lin').innerHTML = '';
      $('#f-erro').textContent = fin.erro || 'PDV indisponível.';
      return;
    }
    const r = fin.resumo, pessoas = dados?.resumo.pessoas.total || 0;
    $('#f-valor').textContent = brl(r.valor);
    $('#f-lin').innerHTML = `<span><b>${num(r.vendas)}</b> vendas</span><span>ticket <b>${r.vendas ? brl(r.valor / r.vendas) : '–'}</b></span>${pessoas ? `<span><b>${brl(r.valor / pessoas)}</b> por pessoa</span>` : ''}`;
  }

  // Duas barras lado a lado por categoria (entradas × saídas)
  function barrasLado(alvo, categorias, valores, series) {
    const max = Math.max(...valores.flat());
    if (!max) return void (alvo.innerHTML = '<p class="pv-vazio">Sem dados neste dia.</p>');
    const m = moldura(alvo);
    const { topo, passo } = escalaY(max);
    eixoY(m, topo, passo);
    const banda = m.W / categorias.length;
    const larg = Math.max(3, Math.min(18, (banda * 0.7) / 2));
    const passoRotulo = Math.ceil(categorias.length / Math.max(1, Math.floor(m.W / 44)));
    categorias.forEach((cat, i) => {
      const centro = m.L + i * banda + banda / 2;
      series.forEach((s, j) => {
        const v = valores[j][i];
        if (!v) return;
        const h = (v / topo) * m.H, x = centro - larg - 1 + j * (larg + 2), y = m.T + m.H - h;
        const r = Math.min(3, larg / 2, h);
        el('path', { d: `M${x},${m.T + m.H} V${y + r} Q${x},${y} ${x + r},${y} H${x + larg - r} Q${x + larg},${y} ${x + larg},${y + r} V${m.T + m.H} Z`, fill: s.cor() }, m.svg);
      });
      if (i % passoRotulo === 0) textoEixo(m, centro, cat);
      const alvoHover = el('rect', { x: m.L + i * banda, y: 0, width: banda, height: m.T + m.H, class: 'alvo' }, m.svg);
      ligarDica(alvoHover, (e) => mostrarDica(e, `<b>${esc(cat)}</b>${series.map((s, j) => linhaDica(s.cor(), s.nome, num(valores[j][i]))).join('')}`));
    });
  }

  // ------------------------------------------------------------ navegação entre telas
  const folha = $('#folha'), rol = $('#folha-rol');
  let fechando;
  function renderVista(manterRolagem) {
    if (!vista || !dados) return;
    const topo = rol.scrollTop;
    $('#folha-titulo').textContent = VISTAS[vista].titulo;
    VISTAS[vista].render($('#folha-conteudo'));
    rol.scrollTop = manterRolagem ? topo : 0;
  }
  function abrir(v, empilhar = true) {
    if (!VISTAS[v]) return;
    clearTimeout(fechando);
    vista = v;
    folha.hidden = false;
    document.body.style.overflow = 'hidden';
    renderVista(false);
    requestAnimationFrame(() => requestAnimationFrame(() => folha.classList.add('aberta')));
    if (empilhar) history.pushState({ vista: v }, '', `#${v}`);
    $('.pv-voltar', folha).focus({ preventScroll: true });
  }
  function fechar() {
    if (!vista) return;
    esconderDica();
    const antes = vista;
    vista = null;
    folha.classList.remove('aberta');
    document.body.style.overflow = '';
    fechando = setTimeout(() => (folha.hidden = true), 300);
    const volta = document.querySelector(`.pv-main [data-abrir="${antes}"]`);
    volta && volta.focus({ preventScroll: true });
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-abrir]');
    if (a) return abrir(a.dataset.abrir);
    if (e.target.closest('[data-fechar]')) return history.state?.vista ? history.back() : fechar();
    const m = e.target.closest('[data-metrica]');
    if (m) {
      metrica = m.dataset.metrica;
      renderCalorPrincipal();
      if (vista === 'calor') renderVista(true);
    }
  });
  addEventListener('popstate', () => {
    const v = location.hash.slice(1);
    if (VISTAS[v]) abrir(v, false); else fechar();
  });
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && vista) (history.state?.vista ? history.back() : fechar()); });

  // ------------------------------------------------------------ tela principal
  function renderCalorPrincipal() {
    document.querySelectorAll('.pv-main [data-metrica]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.metrica === metrica)));
    $('#calor-sub').textContent = METRICAS[metrica].sub;
    mapaCalor($('#m-calor'), dados.lotacao, metrica);
  }
  function render() {
    const d = dados;
    fuso = d.fuso;
    $('#fuso').textContent = d.fuso.replace('America/', '').replace('_', ' ');
    $('#vivo').hidden = false;
    $('#vivo').classList.toggle('parado', !ehHoje());
    $('#vivo-txt').textContent = ehHoje() ? `Ao vivo · ${hm(d.geradoEm)}` : 'Dia encerrado';
    $('#dias').innerHTML = (d.dias.length ? d.dias : [d.dia]).map((x) =>
      `<button class="pv-dia" role="tab" data-dia="${x}" aria-selected="${x === d.dia}">${x === d.hoje ? 'Hoje' : nomeDia(x)}</button>`).join('');

    const r = d.resumo, p = r.pessoas, pm = d.permanencia, s = d.sorteio;
    // destaque
    if (ehHoje()) {
      $('#h-rot').textContent = 'No evento agora';
      $('#h-num').textContent = num(r.noEventoAgora);
      $('#h-det').textContent = r.pico.presentes ? `pico ${num(r.pico.presentes)} às ${hm(r.pico.em)}` : '';
    } else {
      $('#h-rot').textContent = 'Público do dia';
      $('#h-num').textContent = num(p.total);
      $('#h-det').textContent = r.pico.presentes ? `pico ${num(r.pico.presentes)} às ${hm(r.pico.em)}` : '';
    }
    $('#h-pe').textContent = 'Ver lotação hora a hora';
    spark($('#h-spark'), pontosLotacao());

    $('#k-pessoas').textContent = num(p.total);
    $('#k-pessoas-det').textContent = `${num(p.feminino)} fem. · ${num(p.masculino)} masc.`;
    $('#k-pico').textContent = num(r.pico.presentes);
    $('#k-pico-det').textContent = r.pico.em ? `às ${hm(r.pico.em)}` : '';
    $('#k-perm').textContent = dur(pm.mediaMin);
    $('#k-perm-det').textContent = pm.visitasConcluidas ? `mediana ${dur(pm.medianaMin)}` : 'ninguém saiu ainda';
    $('#k-voltaram').textContent = num(r.voltaram);
    $('#k-voltaram-det').textContent = p.total ? `${pct(r.voltaram / p.total)} do público` : '';
    $('#k-comandas').textContent = num(r.comandas);
    $('#k-comandas-det').textContent = `${num(r.ativas)} ativas · ${num(r.devolvidas)} devolvidas`;
    $('#k-sorteio').textContent = `${num(s.feminino + s.masculino)}/${num(s.totalFeminino + s.totalMasculino)}`;
    $('#k-sorteio-det').textContent = `${s.feminino}/${s.totalFeminino} fem. · ${s.masculino}/${s.totalMasculino} masc.`;

    renderCalorPrincipal();
    const series = seriesEntradas();
    $('#l-entradas').innerHTML = legendaHtml(series);
    barras($('#m-entradas'), catsHoras(), series, { titulo: 'Entradas por hora', rotuloDica: (x) => `${x} às ${x.replace('h', '')}h59` });
    $('#m-sexo').innerHTML = sexoHtml(p);
    renderFin();
  }

  async function carregar() {
    const qs = new URLSearchParams();
    if (chave) qs.set('chave', chave);
    if (diaSel) qs.set('dia', diaSel);
    const res = await fetch(`/api/admin/painel/estatisticas?${qs}`, { cache: 'no-store' });
    if (res.status === 401) {
      $('#conteudo').hidden = true;
      $('#sem-acesso').hidden = false;
      $('#vivo').hidden = true;
      clearInterval(timer);
      return;
    }
    if (!res.ok) throw new Error('Falha ao carregar.');
    dados = await res.json();
    diaSel = dados.dia;
    const qf = new URLSearchParams(qs); qf.set('dia', dados.dia);
    fin = await fetch(`/api/admin/painel/financeiro?${qf}`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    $('#sem-acesso').hidden = true;
    $('#conteudo').hidden = false;
    render();
    if (vista) renderVista(true);
  }

  $('#dias').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dia]');
    if (!b) return;
    diaSel = b.dataset.dia;
    carregar().catch(() => {});
  });

  let redim, larguraAnterior = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth === larguraAnterior) return; // barra do navegador do celular mudando de altura
    larguraAnterior = innerWidth;
    clearTimeout(redim);
    redim = setTimeout(() => { if (dados) { render(); if (vista) renderVista(true); } }, 200);
  });

  const inicial = location.hash.slice(1);
  carregar()
    .then(() => {
      if (dados && VISTAS[inicial]) {
        history.replaceState(null, '', location.pathname + location.search);
        abrir(inicial);
      }
    })
    .catch(() => { $('#vivo').hidden = false; $('#vivo-txt').textContent = 'Sem conexão'; });
  timer = setInterval(() => { if (!document.hidden && (!dados || ehHoje())) carregar().catch(() => {}); }, 60000);
})();
