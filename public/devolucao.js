(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const soDigitos = (v) => String(v || '').replace(/\D/g, '');

  let itens = [];        // { chave, miniatura, numero, estado, conf }
  let seq = 0;
  const fila = [];       // fotos esperando leitura
  let lendo = 0;
  const PARALELO = 2;

  async function api(url, opts = {}) {
    const res = await fetch(url, {
      ...opts,
      headers: { 'Content-Type': 'application/json' },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.endsWith('/login')) mostrarLogin(true);
    if (!res.ok) throw Object.assign(new Error(data.erro || 'Falha na comunicação com o servidor.'), { status: res.status });
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('visivel');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('visivel'), 3000);
  }

  // ------------------------------------------------------------ fotos e leitura
  function adicionarFotos(files, origem) {
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue;
      const it = { chave: ++seq, miniatura: URL.createObjectURL(file), numero: '', estado: 'lendo', origem };
      itens.unshift(it);
      fila.push({ it, file });
    }
    render();
    processarFila();
  }

  function processarFila() {
    while (lendo < PARALELO && fila.length) {
      const { it, file } = fila.shift();
      lendo++;
      lerFoto(it, file).finally(() => { lendo--; processarFila(); });
    }
  }

  async function lerFoto(it, file, tentativa = 1) {
    try {
      const imagem = await window.OCRComanda.comprimirFoto(file, 1600, 0.85);
      const r = await api('/api/admin/ler-numero', { method: 'POST', body: { imagem } });
      if (!itens.includes(it)) return;
      if (!r.numero) { it.estado = 'erro'; it.msg = 'Não consegui ler. Digite o número.'; render(); return; }
      it.numero = r.numero;
      await conferir(it);
    } catch (err) {
      if (err.status === 429 && tentativa < 4) {
        await new Promise((ok) => setTimeout(ok, 1500 * tentativa));
        return lerFoto(it, file, tentativa + 1);
      }
      it.estado = 'erro';
      it.msg = `${err.message} Digite o número.`;
      render();
    }
  }

  async function conferir(it) {
    const n = soDigitos(it.numero);
    if (n.length < 6) { it.estado = 'invalido'; it.conf = null; render(); return; }
    it.estado = 'conferindo';
    render();
    try {
      const [conf] = await api('/api/admin/devolucao/conferir', { method: 'POST', body: { numeros: [n] } });
      if (!itens.includes(it) || soDigitos(it.numero) !== n) return; // mudou enquanto conferia
      it.conf = conf;
      it.estado = conf.situacao;
    } catch (err) {
      it.estado = 'erro';
      it.msg = err.message;
    }
    render();
  }

  // ------------------------------------------------------------ tela
  function descricao(it) {
    const c = it.conf;
    switch (it.estado) {
      case 'lendo': return 'Lendo o número…';
      case 'conferindo': return 'Conferindo…';
      case 'ok': return `<strong>${esc(c.nome)}</strong> · ${esc(c.status)} → será devolvida`;
      case 'ja_devolvida': return `<strong>${esc(c.nome)}</strong> · já estava devolvida`;
      case 'nao_encontrada': return 'Comanda não cadastrada.';
      case 'ambigua': return `Mais de uma comanda termina assim (${esc(c.opcoes.join(', '))}). Digite o número completo.`;
      case 'invalido': return 'Número incompleto: digite ao menos os 6 últimos.';
      case 'repetida': return `<strong>${esc(c.nome)}</strong> · já está neste lote`;
      case 'baixada': return `<strong>${esc(c.nome)}</strong> · ✓ devolvida${it.desfazerAte > Date.now() ? ` <button class="desfazer" data-desfazer="${it.chave}" type="button">Desfazer</button>` : ''}`;
      default: return esc(it.msg || 'Erro.');
    }
  }

  function marcarRepetidas() {
    const vistos = new Set();
    for (const it of [...itens].reverse()) { // a primeira adicionada vale
      if (it.estado === 'repetida') it.estado = 'ok';
      if (['ok', 'baixada'].includes(it.estado) && it.conf?.id) {
        if (vistos.has(it.conf.id) && it.estado === 'ok') it.estado = 'repetida';
        else vistos.add(it.conf.id);
      }
    }
  }

  function render() {
    marcarRepetidas();
    const lista = $('#lote');
    const focado = document.activeElement?.dataset?.chave;
    lista.innerHTML = itens.map((it) => `
      <li class="item ${it.estado}" data-chave="${it.chave}">
        ${it.miniatura ? `<img src="${it.miniatura}" alt="">` : '<span class="sem-foto">⌨️</span>'}
        <div class="meio">
          <input value="${esc(it.numero)}" data-chave="${it.chave}" inputmode="numeric" placeholder="número da comanda" ${it.estado === 'baixada' ? 'readonly' : ''} aria-label="Número da comanda">
          <span class="info">${descricao(it)}</span>
        </div>
        <button class="tirar" data-tirar="${it.chave}" type="button" aria-label="Tirar do lote" ${it.estado === 'baixada' ? 'hidden' : ''}>×</button>
      </li>`).join('');
    if (focado) {
      const inp = lista.querySelector(`input[data-chave="${focado}"]`);
      if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    }

    const prontas = itens.filter((it) => it.estado === 'ok').length;
    const pendentes = itens.filter((it) => ['lendo', 'conferindo'].includes(it.estado)).length;
    const problemas = itens.filter((it) => ['erro', 'nao_encontrada', 'ambigua', 'invalido'].includes(it.estado)).length;
    const baixadas = itens.filter((it) => it.estado === 'baixada').length;
    const partes = [itens.length === 1 ? '1 cartão' : `${itens.length} cartões`];
    if (prontas) partes.push(`${prontas} pronto${prontas === 1 ? '' : 's'} para baixa`);
    if (pendentes) partes.push(`${pendentes} lendo`);
    if (problemas) partes.push(`${problemas} com problema`);
    if (baixadas) partes.push(`${baixadas} já baixado${baixadas === 1 ? '' : 's'}`);
    $('#dev-resumo').textContent = itens.length ? partes.join(' · ') : 'Nenhum cartão ainda.';
    $('#btn-limpar').hidden = !itens.length;

    $('#barra-baixa').hidden = !prontas && !pendentes;
    $('#btn-baixar').disabled = !prontas || pendentes > 0;
    $('#btn-baixar').textContent = `Dar baixa em ${prontas} comanda${prontas === 1 ? '' : 's'}`;
    $('#baixa-info').textContent = pendentes ? `Aguarde: lendo ${pendentes}…` : problemas ? `${problemas} com problema (ficam de fora)` : 'Tudo conferido';
  }

  // ------------------------------------------------------------ eventos
  $('#in-camera').addEventListener('change', (e) => { adicionarFotos(e.target.files, 'camera'); e.target.value = ''; });
  $('#in-galeria').addEventListener('change', (e) => { adicionarFotos(e.target.files, 'galeria'); e.target.value = ''; });

  $('#form-manual').addEventListener('submit', (e) => {
    e.preventDefault();
    const n = soDigitos(e.target.numero.value);
    if (!n) return;
    const it = { chave: ++seq, numero: n, estado: 'conferindo' };
    itens.unshift(it);
    e.target.reset();
    conferir(it);
  });

  let editTimer;
  $('#lote').addEventListener('input', (e) => {
    const inp = e.target.closest('input[data-chave]');
    if (!inp) return;
    inp.value = soDigitos(inp.value);
    const it = itens.find((x) => x.chave === Number(inp.dataset.chave));
    it.numero = inp.value;
    clearTimeout(editTimer);
    editTimer = setTimeout(() => conferir(it), 500);
  });

  $('#lote').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tirar]');
    if (!b) return;
    itens = itens.filter((x) => x.chave !== Number(b.dataset.tirar));
    render();
  });

  $('#btn-limpar').addEventListener('click', () => {
    if (itens.some((it) => it.estado === 'ok') && !confirm('Limpar o lote? Os cartões ainda não baixados saem da lista.')) return;
    itens = [];
    fila.length = 0;
    $('#aviso-fotos').hidden = true;
    render();
  });

  $('#btn-baixar').addEventListener('click', async () => {
    const prontos = itens.filter((it) => it.estado === 'ok');
    if (!prontos.length) return;
    if (!confirm(`Dar baixa (devolvida) em ${prontos.length} comanda${prontos.length === 1 ? '' : 's'}?`)) return;
    const btn = $('#btn-baixar');
    btn.disabled = true;
    try {
      const r = await api('/api/admin/devolucao/baixar', { method: 'POST', body: { ids: prontos.map((it) => it.conf.id) } });
      const ok = new Set(r.resultado.filter((x) => x.ok).map((x) => x.id));
      prontos.forEach((it) => { if (ok.has(it.conf.id)) it.estado = 'baixada'; });
      toast(`${r.baixadas} comanda${r.baixadas === 1 ? '' : 's'} devolvida${r.baixadas === 1 ? '' : 's'}.`);
      orientarLimpeza();
    } catch (err) {
      toast(err.message);
    }
    render();
  });

  // O navegador não deixa um site apagar fotos do aparelho: explicamos como fazer em cada um
  function orientarLimpeza() {
    const daGaleria = itens.filter((it) => it.estado === 'baixada' && it.origem === 'galeria').length;
    const box = $('#aviso-fotos');
    if (!daGaleria) {
      box.hidden = false;
      box.innerHTML = '✅ Baixa concluída. As fotos tiradas por esta página não ficaram salvas no aparelho — não há nada para apagar.';
      return;
    }
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
    const android = /Android/.test(ua);
    const passos = ios
      ? 'No iPhone: abra <strong>Fotos</strong> → <strong>Recentes</strong> → <strong>Selecionar</strong>, toque nas fotos dos cartões (ou arraste o dedo sobre elas) → <strong>lixeira</strong>. Depois, em <strong>Álbuns → Apagados</strong>, toque em <strong>Selecionar → Apagar Tudo</strong> para liberar espaço.'
      : android
        ? 'No Android: abra a <strong>Galeria</strong> ou o <strong>Google Fotos</strong>, toque e segure a primeira foto do cartão, marque as outras e toque em <strong>Excluir / Mover para a lixeira</strong>. Para apagar de vez, esvazie a <strong>Lixeira</strong>.'
        : 'No Mac: no app <strong>Fotos</strong>, clique na primeira foto, segure <kbd>⌘</kbd> e clique nas outras, aperte <kbd>⌘</kbd>+<kbd>Delete</kbd>; depois esvazie <strong>Apagados Recentemente</strong>. Se vieram de uma pasta, selecione no Finder e aperte <kbd>⌘</kbd>+<kbd>Delete</kbd>.';
    box.hidden = false;
    box.innerHTML = `✅ Baixa concluída. <strong>${daGaleria} foto${daGaleria === 1 ? '' : 's'} veio${daGaleria === 1 ? '' : 'ram'} da galeria</strong> e continua${daGaleria === 1 ? '' : 'm'} salva${daGaleria === 1 ? '' : 's'} no aparelho — o navegador não permite que o site apague. ${passos}`;
  }

  window.addEventListener('beforeunload', (e) => {
    if (itens.some((it) => ['ok', 'lendo', 'conferindo'].includes(it.estado))) e.preventDefault();
  });

  // ------------------------------------------------------------ câmera ao vivo
  // Olha o vídeo, detecta a etiqueta amarela parada na mira, manda o quadro para a IA
  // e, se a leitura for segura e a comanda estiver em uso, dá baixa na hora.
  const video = $('#video');
  const cvPeq = document.createElement('canvas');
  const ctxPeq = cvPeq.getContext('2d', { willReadFrequently: true });
  let fluxo = null, timerVivo = null, ocupadoVivo = false;
  let usarTraseira = true, assinaturaAnterior = null, estavel = 0, assinaturaLida = null;
  const lidosVivo = new Map(); // número -> horário (evita ler o mesmo cartão de novo)

  let actx;
  function bip(ok = true) {
    try {
      actx = actx || new (window.AudioContext || window.webkitAudioContext)();
      const o = actx.createOscillator(), g = actx.createGain();
      o.frequency.value = ok ? 1320 : 330;
      g.gain.setValueAtTime(0.12, actx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + (ok ? 0.15 : 0.35));
      o.connect(g).connect(actx.destination);
      o.start(); o.stop(actx.currentTime + 0.4);
    } catch {}
  }

  function statusVivo(msg, tipo = '') {
    const el = $('#av-status');
    el.textContent = msg;
    el.className = `av-status ${tipo}`;
  }

  async function abrirCamera() {
    pararCamera(false);
    try {
      fluxo = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: usarTraseira ? 'environment' : 'user', width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
    } catch (err) {
      statusVivo(err.name === 'NotAllowedError'
        ? 'Permita o acesso à câmera no navegador e tente de novo.'
        : 'Não consegui abrir a câmera neste aparelho.', 'erro');
      return;
    }
    video.srcObject = fluxo;
    await video.play().catch(() => {});
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
    $('#btn-trocar').hidden = cams.length < 2;
    statusVivo('Mostre um cartão com a etiqueta amarela dentro da mira.');
    assinaturaAnterior = null; estavel = 0;
    timerVivo = setInterval(olhar, 350);
  }

  function pararCamera(esconder = true) {
    clearInterval(timerVivo);
    timerVivo = null;
    fluxo?.getTracks().forEach((t) => t.stop());
    fluxo = null;
    video.srcObject = null;
    if (esconder) {
      $('#ao-vivo').hidden = true;
      $('#btn-ao-vivo').hidden = false;
    }
  }

  // Assinatura pequena em tons de cinza (para saber se a imagem está parada / mudou de cartão)
  function analisarQuadro() {
    const w = 64, h = 48;
    cvPeq.width = w; cvPeq.height = h;
    ctxPeq.drawImage(video, 0, 0, w, h);
    const px = ctxPeq.getImageData(0, 0, w, h).data;
    const assinatura = new Uint8Array(w * h);
    let amarelos = 0;
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      assinatura[j] = (r * 3 + g * 6 + b) / 10;
      if (r > 140 && g > 120 && b < 120 && r - b > 60 && g - b > 50) amarelos++;
    }
    return { assinatura, amarelo: amarelos / (w * h) };
  }
  function diferenca(a, b) {
    if (!a || !b) return 255;
    let soma = 0;
    for (let i = 0; i < a.length; i++) soma += Math.abs(a[i] - b[i]);
    return soma / a.length;
  }

  async function olhar() {
    if (ocupadoVivo || !fluxo || video.readyState < 2 || document.hidden) return;
    const { assinatura, amarelo } = analisarQuadro();
    const parado = diferenca(assinatura, assinaturaAnterior) < 6;
    assinaturaAnterior = assinatura;
    const temEtiqueta = amarelo > 0.004;
    $('#ao-vivo').classList.toggle('vendo', temEtiqueta);
    if (!temEtiqueta) { estavel = 0; assinaturaLida = null; return; }
    // o mesmo cartão continua na frente da câmera: espera trocar
    if (assinaturaLida && diferenca(assinatura, assinaturaLida) < 14) return;
    estavel = parado ? estavel + 1 : 0;
    if (estavel < 2) { statusVivo('Segure o cartão parado…'); return; }
    estavel = 0;
    await lerQuadro(assinatura);
  }

  async function lerQuadro(assinatura) {
    ocupadoVivo = true;
    $('#ao-vivo').classList.add('lendo');
    statusVivo('Lendo o número…');
    try {
      // quadro em boa resolução para a IA
      const escala = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(video.videoWidth * escala);
      cv.height = Math.round(video.videoHeight * escala);
      cv.getContext('2d').drawImage(video, 0, 0, cv.width, cv.height);
      const imagem = cv.toDataURL('image/jpeg', 0.85);
      $('#flash').classList.add('on');
      setTimeout(() => $('#flash').classList.remove('on'), 60);

      const r = await api('/api/admin/ler-numero', { method: 'POST', body: { imagem } });
      assinaturaLida = assinatura;
      if (!r.numero) { statusVivo('Não consegui ler. Aproxime o cartão ou melhore a luz.', 'erro'); bip(false); return; }
      const ultimo = lidosVivo.get(r.numero);
      if (ultimo && Date.now() - ultimo < 60000) { statusVivo(`Cartão ${r.numero.slice(-6)} já foi lido. Mostre o próximo.`); return; }
      lidosVivo.set(r.numero, Date.now());

      const blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.6));
      const it = { chave: ++seq, miniatura: URL.createObjectURL(blob), numero: r.numero, estado: 'conferindo', origem: 'camera' };
      itens.unshift(it);
      await conferir(it);

      if (it.estado === 'ok' && r.certeza && $('#av-auto').checked) {
        await darBaixa(it);
      } else if (it.estado === 'ok') {
        statusVivo(`${it.conf.nome}: confira e dê baixa no fim.`, 'ok');
        bip(true);
      } else if (it.estado === 'ja_devolvida') {
        statusVivo(`${r.numero.slice(-6)} · ${it.conf.nome}: já estava devolvida.`);
        bip(true);
      } else {
        statusVivo(`${r.numero.slice(-6)}: ${it.estado === 'nao_encontrada' ? 'comanda não cadastrada' : 'confira na lista'}.`, 'erro');
        bip(false);
      }
    } catch (err) {
      statusVivo(err.status === 429 ? 'IA ocupada, segure o cartão que eu tento de novo…' : err.message, 'erro');
      if (err.status !== 429) bip(false);
    } finally {
      ocupadoVivo = false;
      $('#ao-vivo').classList.remove('lendo');
      render();
    }
  }

  async function darBaixa(it) {
    try {
      const r = await api('/api/admin/devolucao/baixar', { method: 'POST', body: { ids: [it.conf.id] } });
      if (!r.baixadas) throw new Error('Não consegui dar baixa.');
      it.estado = 'baixada';
      it.desfazerAte = Date.now() + 15000;
      setTimeout(render, 15100);
      statusVivo(`✓ ${it.conf.nome} — comanda ${it.numero.slice(-6)} devolvida. Próximo!`, 'ok');
      bip(true);
    } catch (err) {
      statusVivo(err.message, 'erro');
      bip(false);
    }
    render();
  }

  $('#lote').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-desfazer]');
    if (!b) return;
    const it = itens.find((x) => x.chave === Number(b.dataset.desfazer));
    if (!it) return;
    try {
      await api(`/api/admin/comandas/${it.conf.id}`, { method: 'PUT', body: { status: 'ativa' } });
      it.estado = 'ok';
      it.desfazerAte = 0;
      lidosVivo.delete(it.numero);
      toast(`Baixa desfeita: ${it.conf.nome} voltou para ativa.`);
    } catch (err) {
      toast(err.message);
    }
    render();
  });

  $('#btn-ao-vivo').addEventListener('click', () => {
    if (!navigator.mediaDevices?.getUserMedia) return toast('Este navegador não permite usar a câmera ao vivo.');
    $('#ao-vivo').hidden = false;
    $('#btn-ao-vivo').hidden = true;
    abrirCamera();
    $('#ao-vivo').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#btn-parar').addEventListener('click', () => pararCamera());
  $('#btn-trocar').addEventListener('click', () => { usarTraseira = !usarTraseira; abrirCamera(); });
  window.addEventListener('pagehide', () => pararCamera());

  // ------------------------------------------------------------ sessão
  function mostrarLogin(configurado) {
    $('#painel').hidden = true;
    $('#barra-baixa').hidden = true;
    $('#tela-login').hidden = false;
    $('#aviso-config').hidden = configurado !== false;
  }
  function mostrarPainel() {
    $('#tela-login').hidden = true;
    $('#painel').hidden = false;
    render();
  }
  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#erro-login').textContent = '';
    try {
      await api('/api/admin/login', { method: 'POST', body: { senha: e.target.senha.value } });
      e.target.reset();
      mostrarPainel();
    } catch (err) {
      $('#erro-login').textContent = err.message;
    }
  });

  api('/api/admin/sessao')
    .then((s) => (s.autenticado ? mostrarPainel() : mostrarLogin(s.configurado)))
    .catch(() => mostrarLogin(true));
})();
