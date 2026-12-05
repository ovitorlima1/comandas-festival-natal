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
      case 'baixada': return `<strong>${esc(c.nome)}</strong> · ✓ devolvida`;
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
