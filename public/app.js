(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const form = $('#form-comanda');
  const inputFoto = $('#input-foto');
  const preview = $('#preview');
  const campoNumero = $('.campo-numero');
  const dicaNumero = $('#dica-numero');
  let fotoAtual = null;      // File da última foto
  let fotoDataUrl = null;    // versão comprimida para salvar
  let fotoAlterada = false;
  let filtroStatus = '';
  let todas = [];
  let iaDisponivel = false; // leitura por Claude no servidor (se ANTHROPIC_API_KEY existir)

  // ------------------------------------------------------------ utilidades
  async function api(url, opts = {}) {
    const res = await fetch(url, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && url !== '/api/login') mostrarLogin();
    if (!res.ok) throw new Error(data.erro || 'Falha na comunicação com o servidor.');
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('visivel');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('visivel'), 2600);
  }

  const soDigitos = (v) => (v || '').replace(/\D/g, '');
  function mascaraTelefone(v) {
    const d = soDigitos(v).slice(0, 11);
    if (d.length <= 2) return d;
    if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
    if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  }
  function mascaraCPF(v) {
    const d = soDigitos(v);
    if (d.length > 11) return v; // outro documento: não mascara
    return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ------------------------------------------------------------ sessão
  function mostrarLogin() {
    $('#app').hidden = true;
    $('#tela-login').hidden = false;
    $('#btn-sair').hidden = true;
  }
  function mostrarApp(protegido) {
    $('#tela-login').hidden = true;
    $('#app').hidden = false;
    $('#btn-sair').hidden = !protegido;
    carregarLista();
    setTimeout(() => window.OCRComanda?.aquecer(), 800);
  }

  $('#form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#erro-login').textContent = '';
    try {
      await api('/api/login', { method: 'POST', body: { senha: e.target.senha.value } });
      e.target.reset();
      mostrarApp(true);
    } catch (err) {
      $('#erro-login').textContent = err.message;
    }
  });
  $('#btn-sair').addEventListener('click', async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    mostrarLogin();
  });

  // ------------------------------------------------------------ abas
  function irPara(aba) {
    $$('.aba').forEach((b) => {
      const ativa = b.dataset.aba === aba;
      b.classList.toggle('ativa', ativa);
      b.setAttribute('aria-selected', ativa);
    });
    $('#aba-cadastro').hidden = aba !== 'cadastro';
    $('#aba-lista').hidden = aba !== 'lista';
    if (aba === 'lista') carregarLista();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  $$('.aba').forEach((b) => b.addEventListener('click', () => irPara(b.dataset.aba)));

  // ------------------------------------------------------------ foto + OCR
  function estadoNumero(estado, dica) {
    campoNumero.classList.remove('lido', 'duvida');
    if (estado) campoNumero.classList.add(estado);
    dicaNumero.textContent = dica;
  }

  async function processarFoto(file) {
    fotoAtual = file;
    fotoAlterada = true;
    preview.src = URL.createObjectURL(file);
    preview.hidden = false;
    $('#captura-vazia').hidden = true;
    $('#foto-acoes').hidden = false;
    fotoDataUrl = await window.OCRComanda.comprimirFoto(file);
    await lerNumero();
  }

  async function lerNumero() {
    if (!fotoAtual) return;
    const status = $('#ocr-status');
    status.hidden = false;
    $('#btn-reler').disabled = true;
    try {
      let r = null;
      if (iaDisponivel) {
        $('#ocr-texto').textContent = 'Lendo o número com IA…';
        try {
          const imagem = await window.OCRComanda.comprimirFoto(fotoAtual, 1600, 0.85);
          r = await api('/api/ler-numero', { method: 'POST', body: { imagem } });
          if (!r.numero) r = null;
        } catch { r = null; }
      }
      if (!r) {
        if (!window.Tesseract) throw new Error('Leitor indisponível (sem internet?)');
        r = await window.OCRComanda.lerNumeroComanda(fotoAtual, (m) => ($('#ocr-texto').textContent = m));
      }
      if (r.numero) {
        form.numero.value = r.numero;
        if (r.certeza) {
          estadoNumero('lido', 'Número lido da foto. Confira com o cartão antes de salvar.');
        } else {
          estadoNumero('duvida', `Leitura incerta (esperado ${window.OCRComanda.DIGITOS_ESPERADOS} dígitos). Confira e corrija se preciso.`);
        }
        await avisarDuplicada(r.numero);
        if (!form.nome.value) form.nome.focus({ preventScroll: true });
      } else {
        estadoNumero('duvida', 'Não consegui ler o número. Digite-o ou tire outra foto mais de perto e com boa luz.');
        form.numero.focus();
      }
    } catch (err) {
      estadoNumero('duvida', `Leitura automática falhou: ${err.message}. Digite o número.`);
    } finally {
      status.hidden = true;
      $('#btn-reler').disabled = false;
    }
  }

  async function avisarDuplicada(numero) {
    try {
      const lista = await api(`/api/comandas?q=${encodeURIComponent(numero)}`);
      const igual = lista.find((c) => c.numero === numero && c.id !== form.id.value);
      if (igual) estadoNumero('duvida', `Atenção: a comanda ${numero} já está cadastrada para ${igual.nome}.`);
    } catch { /* silencioso */ }
  }

  inputFoto.addEventListener('change', () => {
    const f = inputFoto.files?.[0];
    if (f) processarFoto(f);
    inputFoto.value = '';
  });
  $('#btn-refoto').addEventListener('click', () => inputFoto.click());
  $('#btn-reler').addEventListener('click', lerNumero);

  // ------------------------------------------------------------ máscaras
  form.telefone.addEventListener('input', (e) => (e.target.value = mascaraTelefone(e.target.value)));
  form.documento.addEventListener('input', (e) => (e.target.value = mascaraCPF(e.target.value)));
  form.numero.addEventListener('input', (e) => {
    e.target.value = soDigitos(e.target.value);
    estadoNumero(null, 'Confira com o cartão antes de salvar.');
  });
  form.numero.addEventListener('change', (e) => e.target.value && avisarDuplicada(e.target.value));

  // ------------------------------------------------------------ salvar / editar
  function limparForm() {
    form.reset();
    form.id.value = '';
    fotoAtual = null;
    fotoDataUrl = null;
    fotoAlterada = false;
    preview.hidden = true;
    preview.removeAttribute('src');
    $('#captura-vazia').hidden = false;
    $('#foto-acoes').hidden = true;
    $('#campo-status').hidden = true;
    $('#btn-cancelar').hidden = true;
    $('#btn-excluir').hidden = true;
    $('#btn-salvar').textContent = 'Salvar comanda';
    $('#erro-form').textContent = '';
    estadoNumero(null, 'Preenchido pela foto. Confira com o cartão antes de salvar.');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#erro-form').textContent = '';
    const dados = {
      numero: form.numero.value,
      nome: form.nome.value,
      telefone: form.telefone.value,
      documento: form.documento.value,
      email: form.email.value,
      observacao: form.observacao.value,
    };
    if (!dados.numero) return ($('#erro-form').textContent = 'Informe o número da comanda.'), form.numero.focus();
    if (!dados.nome.trim()) return ($('#erro-form').textContent = 'Informe o nome do cliente.'), form.nome.focus();
    if (fotoAlterada) dados.foto = fotoDataUrl;

    const id = form.id.value;
    const btn = $('#btn-salvar');
    btn.disabled = true;
    try {
      if (id) {
        dados.status = form.status.value;
        await api(`/api/comandas/${id}`, { method: 'PUT', body: dados });
        toast(`Comanda ${dados.numero} atualizada.`);
        limparForm();
        irPara('lista');
      } else {
        await api('/api/comandas', { method: 'POST', body: dados });
        toast(`Comanda ${dados.numero} cadastrada para ${dados.nome.split(' ')[0]}.`);
        limparForm();
        carregarLista();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    } catch (err) {
      $('#erro-form').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  async function editar(id) {
    try {
      const c = await api(`/api/comandas/${id}`);
      limparForm();
      irPara('cadastro');
      form.id.value = c.id;
      form.numero.value = c.numero;
      form.nome.value = c.nome || '';
      form.telefone.value = c.telefone || '';
      form.documento.value = c.documento || '';
      form.email.value = c.email || '';
      form.observacao.value = c.observacao || '';
      form.status.value = c.status || 'ativa';
      if (c.foto) {
        preview.src = c.foto;
        preview.hidden = false;
        $('#captura-vazia').hidden = true;
      }
      $('#campo-status').hidden = false;
      $('#btn-cancelar').hidden = false;
      $('#btn-excluir').hidden = false;
      $('#btn-salvar').textContent = 'Salvar alterações';
      estadoNumero(null, `Cadastrada em ${new Date(c.criado_em).toLocaleString('pt-BR')}.`);
    } catch (err) {
      toast(err.message);
    }
  }

  $('#btn-cancelar').addEventListener('click', () => { limparForm(); irPara('lista'); });
  $('#btn-excluir').addEventListener('click', async () => {
    const id = form.id.value;
    if (!id || !confirm(`Excluir a comanda ${form.numero.value}? Essa ação não pode ser desfeita.`)) return;
    try {
      await api(`/api/comandas/${id}`, { method: 'DELETE' });
      toast('Comanda excluída.');
      limparForm();
      irPara('lista');
    } catch (err) {
      toast(err.message);
    }
  });

  // ------------------------------------------------------------ lista
  async function carregarLista() {
    try {
      todas = await api('/api/comandas');
      $('#contador').textContent = todas.length;
      renderLista();
    } catch { /* login tratado em api() */ }
  }

  function renderLista() {
    const q = $('#busca').value.trim().toLowerCase();
    const qd = soDigitos(q);
    const itens = todas.filter((c) => {
      if (filtroStatus && c.status !== filtroStatus) return false;
      if (!q) return true;
      return (c.nome || '').toLowerCase().includes(q) ||
        (qd && (c.numero.includes(qd) || soDigitos(c.telefone).includes(qd) || soDigitos(c.documento).includes(qd)));
    });
    $('#lista').innerHTML = itens.map((c) => `
      <li class="item" data-id="${esc(c.id)}" tabindex="0">
        <span class="num">${esc(c.numero)}</span>
        <span class="quem">
          <strong>${esc(c.nome)}</strong>
          <small>${esc([c.telefone, c.documento].filter(Boolean).join(' · ') || 'sem contato')}</small>
        </span>
        <span class="selo ${esc(c.status)}">${esc(c.status)}</span>
      </li>`).join('');
    $('#vazio').hidden = itens.length > 0;
  }

  $('#lista').addEventListener('click', (e) => {
    const li = e.target.closest('.item');
    if (li) editar(li.dataset.id);
  });
  $('#lista').addEventListener('keydown', (e) => {
    const li = e.target.closest('.item');
    if (li && e.key === 'Enter') editar(li.dataset.id);
  });
  $('#busca').addEventListener('input', renderLista);
  $$('.filtro').forEach((b) => b.addEventListener('click', () => {
    $$('.filtro').forEach((x) => x.classList.toggle('ativo', x === b));
    filtroStatus = b.dataset.status;
    renderLista();
  }));

  // ------------------------------------------------------------ início
  api('/api/sessao')
    .then((s) => {
      iaDisponivel = !!s.ia;
      s.autenticado ? mostrarApp(s.protegido) : mostrarLogin();
    })
    .catch(() => mostrarApp(false));
})();
