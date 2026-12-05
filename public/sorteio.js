(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const DIGITOS = 6;
  const reduzido = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let estado = null;      // resposta de GET /api/admin/sorteio
  let rodadaSel = null;   // id da rodada escolhida
  let sexoSel = null;     // 'feminino' | 'masculino'
  let girando = false;
  let ultimo = null;      // último sorteio revelado
  let somLigado = localStorage.getItem('sorteio-som') !== 'off';

  const plural = { feminino: 'femininos', masculino: 'masculinos' };
  const ganhador = (sexo) => (sexo === 'feminino' ? 'Ganhadora' : 'Ganhador');
  const ordinal = (n) => `${n}º`; // "prêmio" é masculino

  // ------------------------------------------------------------ utilidades
  async function api(url, opts = {}) {
    const res = await fetch(url, {
      ...opts,
      headers: { 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.endsWith('/login')) mostrarLogin(true);
    if (!res.ok) throw new Error(data.erro || 'Falha na comunicação com o servidor.');
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('visivel');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('visivel'), 3200);
  }

  // ------------------------------------------------------------ som (WebAudio, sem arquivos)
  let ctx;
  function audio() {
    if (!somLigado) return null;
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tom(freq, dur, { tipo = 'square', vol = 0.06, quando = 0 } = {}) {
    const a = audio();
    if (!a) return;
    const t0 = a.currentTime + quando;
    const o = a.createOscillator(), g = a.createGain();
    o.type = tipo;
    o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(a.destination);
    o.start(t0);
    o.stop(t0 + dur + 0.02);
  }
  const somTick = () => tom(1400 + Math.random() * 300, 0.03, { vol: 0.025 });
  const somParada = () => tom(220, 0.12, { tipo: 'triangle', vol: 0.12 });
  function somFanfarra() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tom(f, i === 5 ? 0.6 : 0.16, { tipo: 'sawtooth', vol: 0.05, quando: i * 0.13 }));
    [262, 330, 392].forEach((f) => tom(f, 0.9, { tipo: 'triangle', vol: 0.05, quando: 0.65 }));
  }
  function atualizarBotaoSom() {
    $('#btn-som').textContent = somLigado ? '🔊' : '🔇';
    $('#btn-som').setAttribute('aria-pressed', String(somLigado));
  }
  $('#btn-som').addEventListener('click', () => {
    somLigado = !somLigado;
    localStorage.setItem('sorteio-som', somLigado ? 'on' : 'off');
    atualizarBotaoSom();
  });
  atualizarBotaoSom();

  $('#btn-tela').addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });

  // ------------------------------------------------------------ máquina
  const VOLTAS_BASE = 3;
  const rolos = [];
  function montarMaquina() {
    const visor = $('#visor');
    visor.innerHTML = '';
    for (let i = 0; i < DIGITOS; i++) {
      const voltas = VOLTAS_BASE + i + 1;
      const rolo = document.createElement('div');
      rolo.className = 'rolo';
      const fita = document.createElement('div');
      fita.className = 'fita';
      let html = '';
      for (let k = 0; k < (voltas + 1) * 10; k++) html += `<span>${k % 10}</span>`;
      fita.innerHTML = html;
      rolo.appendChild(fita);
      visor.appendChild(rolo);
      rolos.push({ rolo, fita, voltas, digito: 0 });
    }
    // lâmpadas em volta do letreiro
    const caixa = $('#lampadas');
    const n = 26;
    let html = '';
    for (let k = 0; k < n; k++) {
      const p = k / n; // percorre o contorno do retângulo
      let x, y;
      if (p < 0.35) { x = (p / 0.35) * 100; y = 0; }
      else if (p < 0.5) { x = 100; y = ((p - 0.35) / 0.15) * 100; }
      else if (p < 0.85) { x = 100 - ((p - 0.5) / 0.35) * 100; y = 100; }
      else { x = 0; y = 100 - ((p - 0.85) / 0.15) * 100; }
      html += `<span class="lampada" style="left:${x}%;top:${y}%"></span>`;
    }
    caixa.innerHTML = html;
  }

  // Gira os rolos até o número final; resolve quando o último parar.
  function girarAte(final) {
    const digitos = final.padStart(DIGITOS, '0').split('').map(Number);
    const maquina = $('#maquina');
    maquina.classList.add('girando');
    const tick = setInterval(somTick, 70);
    const paradas = rolos.map((r, i) => new Promise((ok) => {
      r.rolo.classList.remove('parou');
      // volta para a posição equivalente na primeira volta, sem animação
      r.fita.style.transition = 'none';
      r.fita.style.setProperty('--i', r.digito);
      void r.fita.offsetHeight;
      const dur = reduzido ? 0.3 : 2.2 + i * 0.75;
      r.fita.style.transition = `transform ${dur}s cubic-bezier(.12,.72,.22,1.03)`;
      r.fita.style.setProperty('--i', r.voltas * 10 + digitos[i]);
      setTimeout(() => {
        r.digito = digitos[i];
        r.rolo.classList.add('parou');
        somParada();
        ok();
      }, dur * 1000);
    }));
    return Promise.all(paradas).then(() => {
      clearInterval(tick);
      maquina.classList.remove('girando');
    });
  }

  function puxarAlavanca() {
    const alav = $('#alavanca');
    alav.style.setProperty('--alt', `${alav.offsetHeight}px`);
    alav.classList.add('puxada');
    setTimeout(() => alav.classList.remove('puxada'), 450);
  }

  // ------------------------------------------------------------ estado / telas
  const rodadaAtual = () => estado.rodadas.find((r) => r.id === rodadaSel);
  const restam = (rd, sx) => rd[sx] - rd.feitos[sx];

  function escolherPadrao() {
    const aberta = estado.rodadas.find((r) => restam(r, 'feminino') + restam(r, 'masculino') > 0);
    if (!rodadaSel) rodadaSel = (aberta || estado.rodadas[0]).id;
    const rd = rodadaAtual();
    if (!sexoSel || restam(rd, sexoSel) <= 0) {
      sexoSel = restam(rd, 'feminino') > 0 ? 'feminino' : restam(rd, 'masculino') > 0 ? 'masculino' : sexoSel || 'feminino';
    }
  }

  async function carregar() {
    estado = await api('/api/admin/sorteio');
    escolherPadrao();
    render();
  }

  function render() {
    const rd = rodadaAtual();
    $('#rodadas').innerHTML = estado.rodadas.map((r) => {
      const feitos = r.feitos.feminino + r.feitos.masculino, total = r.feminino + r.masculino;
      return `<button class="rodada ${feitos >= total ? 'completa' : ''}" data-id="${r.id}" aria-pressed="${r.id === rodadaSel}">
        ${esc(r.titulo)} <small>${feitos}/${total}</small></button>`;
    }).join('');
    $$('.sexo').forEach((b) => {
      const sx = b.dataset.sexo;
      b.setAttribute('aria-checked', String(sx === sexoSel));
      b.classList.toggle('completo', restam(rd, sx) <= 0);
      $('span', b).textContent = `${rd.feitos[sx]}/${rd[sx]}`;
    });

    const falta = restam(rd, sexoSel);
    const elegiveis = estado.elegiveis[sexoSel];
    $('#faixa').textContent = falta > 0
      ? `${rd.titulo} · prêmio ${sexoSel} ${rd.feitos[sexoSel] + 1} de ${rd[sexoSel]}`
      : `${rd.titulo} · prêmios ${plural[sexoSel]} completos`;
    $('#concorrendo').textContent = `${elegiveis} comanda${elegiveis === 1 ? '' : 's'} ${sexoSel === 'feminino' ? 'feminina' : 'masculina'}${elegiveis === 1 ? '' : 's'} ativa${elegiveis === 1 ? '' : 's'} concorrendo`;
    const bloqueado = girando || falta <= 0 || elegiveis === 0;
    $('#btn-sortear').disabled = bloqueado;
    $('#alavanca').disabled = bloqueado;

    renderGanhadores(rd);
  }

  function renderGanhadores(rd) {
    $('#titulo-ganhadores').textContent = `Ganhadores · ${rd.horario}`;
    const daRodada = estado.sorteios.filter((s) => s.rodada === rd.id);
    const blocos = ['feminino', 'masculino'].map((sx) => {
      const validos = daRodada.filter((s) => s.sexo === sx && s.situacao === 'valido');
      const vagas = [];
      for (let i = 0; i < rd[sx]; i++) {
        const s = validos[i];
        vagas.push(s
          ? `<li class="vaga ${sx}"><span class="pos">${i + 1}</span>
               <span class="quem"><strong>${esc(s.nome)}</strong><small>${esc(s.final)}</small></span>
               <button class="mini" data-ausente="${esc(s.id)}" title="Não compareceu: libera a vaga">Ausente</button></li>`
          : `<li class="vaga vazia"><span class="pos">${i + 1}</span><span class="quem">a sortear</span><span></span></li>`);
      }
      return `<h3><span>${sx === 'feminino' ? 'Feminino' : 'Masculino'}</span><span>${validos.length}/${rd[sx]}</span></h3><ol>${vagas.join('')}</ol>`;
    });
    const ausentes = daRodada.filter((s) => s.situacao === 'ausente');
    const htmlAus = ausentes.length
      ? `<div class="ausentes"><h3><span>Ausentes (não concorrem mais)</span><span>${ausentes.length}</span></h3><ul style="list-style:none;margin:0;padding:0">${ausentes.map((s) =>
          `<li><s>${esc(s.final)} · ${esc(s.nome)}</s><button class="mini" data-valido="${esc(s.id)}">Desfazer</button></li>`).join('')}</ul></div>`
      : '';
    $('#lista-ganhadores').innerHTML = blocos.join('') + htmlAus;
  }

  $('#rodadas').addEventListener('click', (e) => {
    const b = e.target.closest('.rodada');
    if (!b || girando) return;
    rodadaSel = Number(b.dataset.id);
    sexoSel = null;
    escolherPadrao();
    render();
  });
  $('#sexos').addEventListener('click', (e) => {
    const b = e.target.closest('.sexo');
    if (!b || girando) return;
    sexoSel = b.dataset.sexo;
    render();
  });

  $('#lista-ganhadores').addEventListener('click', async (e) => {
    const aus = e.target.closest('[data-ausente]');
    const val = e.target.closest('[data-valido]');
    try {
      if (aus) {
        const s = estado.sorteios.find((x) => x.id === aus.dataset.ausente);
        if (!confirm(`Marcar ${s.nome} (final ${s.final}) como ausente? A vaga volta a ficar aberta e essa comanda não concorre mais.`)) return;
        await api(`/api/admin/sorteio/${s.id}/ausente`, { method: 'POST' });
        sexoSel = s.sexo;
        toast('Vaga liberada. Pode sortear de novo.');
      } else if (val) {
        await api(`/api/admin/sorteio/${val.dataset.valido}/valido`, { method: 'POST' });
        toast('Ausência desfeita.');
      } else return;
      await carregar();
    } catch (err) {
      toast(err.message);
    }
  });

  $('#btn-zerar').addEventListener('click', async () => {
    const txt = prompt('Isso apaga TODOS os sorteios já feitos (use só para testar antes do evento).\nDigite ZERAR para confirmar:');
    if (txt === null) return;
    try {
      await api('/api/admin/sorteio/zerar', { method: 'POST', body: { confirmacao: txt.trim().toUpperCase() } });
      rodadaSel = null; sexoSel = null;
      await carregar();
      toast('Sorteios apagados.');
    } catch (err) {
      toast(err.message);
    }
  });

  // ------------------------------------------------------------ sortear
  async function sortear() {
    if (girando || !estado) return;
    const rd = rodadaAtual();
    if (restam(rd, sexoSel) <= 0) return toast(`Os prêmios ${plural[sexoSel]} desta rodada já saíram.`);
    girando = true;
    render();
    audio(); // libera o áudio no gesto do usuário
    puxarAlavanca();
    try {
      const s = await api('/api/admin/sorteio', { method: 'POST', body: { rodada: rd.id, sexo: sexoSel } });
      await girarAte(s.final);
      ultimo = s;
      await new Promise((ok) => setTimeout(ok, reduzido ? 0 : 350));
      revelar(s, rd);
    } catch (err) {
      $('#maquina').classList.remove('girando');
      $('#maquina').classList.add('erro');
      setTimeout(() => $('#maquina').classList.remove('erro'), 450);
      toast(err.message);
    } finally {
      girando = false;
      carregar().catch(() => {});
    }
  }

  function revelar(s, rd) {
    $('#v-titulo').textContent = `${ganhador(s.sexo)}!`;
    $('#v-nome').textContent = s.nome;
    $('#v-final').textContent = s.final;
    $('#v-numero').textContent = `Comanda completa: ${s.numero}`;
    $('#v-alerta').hidden = !s.mesmoFinal;
    $('#v-alerta').textContent = s.mesmoFinal
      ? `Atenção: ${s.mesmoFinal === 1 ? 'outra comanda em uso também termina' : `outras ${s.mesmoFinal} comandas em uso também terminam`} em ${s.final}. Confira o número completo e o nome.`
      : '';
    $('#v-posicao').textContent = `${ordinal(s.posicao)} prêmio ${s.sexo} de ${s.total} · ${rd.titulo}`;
    $('#btn-ausente').textContent = `${s.sexo === 'feminino' ? 'Ela' : 'Ele'} não está — sortear outro`;
    $('#revelacao').hidden = false;
    $('#btn-continuar').focus();
    somFanfarra();
    confete();
  }

  function fecharRevelacao() {
    $('#revelacao').hidden = true;
    pararConfete();
  }
  $('#btn-continuar').addEventListener('click', fecharRevelacao);
  $('#btn-ausente').addEventListener('click', async () => {
    if (!ultimo) return;
    try {
      await api(`/api/admin/sorteio/${ultimo.id}/ausente`, { method: 'POST' });
      fecharRevelacao();
      sexoSel = ultimo.sexo;
      await carregar();
      toast(`${ultimo.nome} marcado como ausente. Sorteando outro…`);
      setTimeout(sortear, 700);
    } catch (err) {
      toast(err.message);
    }
  });

  $('#btn-sortear').addEventListener('click', sortear);
  $('#alavanca').addEventListener('click', sortear);
  document.addEventListener('keydown', (e) => {
    if ($('#palco').hidden || /^(INPUT|TEXTAREA|SELECT|BUTTON|A)$/.test(e.target.tagName)) return; // botões focados usam o clique nativo
    if (e.key === 'Escape' && !$('#revelacao').hidden) return fecharRevelacao();
    if (e.code !== 'Space' && e.key !== 'Enter') return;
    e.preventDefault();
    if (!$('#revelacao').hidden) fecharRevelacao();
    else sortear();
  });

  // ------------------------------------------------------------ confete
  const cv = $('#confete');
  const c2d = cv.getContext('2d');
  let pecas = [], animando = null, fimConfete = 0;
  const cores = ['#c8102e', '#1f5d3a', '#f0c45c', '#ffe7a3', '#ffffff', '#2e8b57'];
  function confete() {
    if (reduzido) return;
    cv.width = innerWidth * devicePixelRatio;
    cv.height = innerHeight * devicePixelRatio;
    c2d.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    pecas = Array.from({ length: 220 }, () => ({
      x: innerWidth / 2 + (Math.random() - 0.5) * 200,
      y: innerHeight * 0.45,
      vx: (Math.random() - 0.5) * 18,
      vy: -Math.random() * 18 - 6,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.4,
      w: 6 + Math.random() * 8,
      h: 8 + Math.random() * 10,
      cor: cores[(Math.random() * cores.length) | 0],
    }));
    fimConfete = performance.now() + 6000;
    if (!animando) animando = requestAnimationFrame(quadro);
  }
  function quadro(t) {
    c2d.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of pecas) {
      p.vy += 0.35; p.vx *= 0.99; p.vy *= 0.99;
      p.x += p.vx; p.y += p.vy; p.r += p.vr;
      c2d.save();
      c2d.translate(p.x, p.y);
      c2d.rotate(p.r);
      c2d.fillStyle = p.cor;
      c2d.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
      c2d.restore();
    }
    pecas = pecas.filter((p) => p.y < innerHeight + 40);
    if (t < fimConfete && pecas.length) animando = requestAnimationFrame(quadro);
    else pararConfete();
  }
  function pararConfete() {
    if (animando) cancelAnimationFrame(animando);
    animando = null;
    pecas = [];
    c2d.clearRect(0, 0, cv.width, cv.height);
  }

  // ------------------------------------------------------------ sessão
  function mostrarLogin(configurado) {
    $('#palco').hidden = true;
    $('#tela-login').hidden = false;
    $('#aviso-config').hidden = configurado !== false;
  }
  async function mostrarPalco() {
    $('#tela-login').hidden = true;
    $('#palco').hidden = false;
    try { await carregar(); } catch (err) { toast(err.message); }
  }
  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#erro-login').textContent = '';
    try {
      await api('/api/admin/login', { method: 'POST', body: { senha: e.target.senha.value } });
      e.target.reset();
      mostrarPalco();
    } catch (err) {
      $('#erro-login').textContent = err.message;
    }
  });

  montarMaquina();
  api('/api/admin/sessao')
    .then((s) => (s.autenticado ? mostrarPalco() : mostrarLogin(s.configurado)))
    .catch(() => mostrarLogin(true));
})();
