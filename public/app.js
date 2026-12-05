// Tela da equipe: só cadastra comandas. Consulta, edição e exportação ficam em /admin.
(function () {
  const $ = (s, el = document) => el.querySelector(s);

  const form = $('#form-comanda');
  const inputFoto = $('#input-foto');
  const preview = $('#preview');
  const campoNumero = $('.campo-numero');
  const dicaNumero = $('#dica-numero');
  const DICA_PADRAO = 'Preenchido pela foto. Confira com o cartão antes de salvar.';
  let fotoAtual = null;   // File da última foto
  let fotoDataUrl = null; // versão comprimida para salvar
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
    toastTimer = setTimeout(() => t.classList.remove('visivel'), 3000);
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

  // ------------------------------------------------------------ sessão (senha opcional da equipe)
  function mostrarLogin() {
    $('#app').hidden = true;
    $('#tela-login').hidden = false;
    $('#btn-sair').hidden = true;
  }
  function mostrarApp(protegido) {
    $('#tela-login').hidden = true;
    $('#app').hidden = false;
    $('#btn-sair').hidden = !protegido;
    if (!iaDisponivel) setTimeout(() => window.OCRComanda?.aquecer(), 800);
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

  // ------------------------------------------------------------ foto + leitura do número
  function estadoNumero(estado, dica) {
    campoNumero.classList.remove('lido', 'duvida');
    if (estado) campoNumero.classList.add(estado);
    dicaNumero.textContent = dica;
  }

  async function processarFoto(file) {
    fotoAtual = file;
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
      const { existe } = await api(`/api/comandas/existe/${encodeURIComponent(numero)}`);
      if (existe) estadoNumero('duvida', `Atenção: a comanda ${numero} está em uso por outra pessoa. Se o cartão foi devolvido, dê baixa no admin antes.`);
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

  form.addEventListener('change', (e) => {
    if (e.target.name === 'sexo') $('.campo-sexo').classList.remove('invalido');
  });

  // ------------------------------------------------------------ salvar
  function limparForm() {
    form.reset();
    fotoAtual = null;
    fotoDataUrl = null;
    preview.hidden = true;
    preview.removeAttribute('src');
    $('#captura-vazia').hidden = false;
    $('#foto-acoes').hidden = true;
    $('#erro-form').textContent = '';
    $('.campo-sexo').classList.remove('invalido');
    estadoNumero(null, DICA_PADRAO);
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#erro-form').textContent = '';
    const dados = {
      numero: form.numero.value,
      nome: form.nome.value,
      sexo: form.querySelector('input[name=sexo]:checked')?.value || '',
      telefone: form.telefone.value,
      documento: form.documento.value,
      email: form.email.value,
      observacao: form.observacao.value,
      foto: fotoDataUrl,
    };
    if (!dados.numero) return ($('#erro-form').textContent = 'Informe o número da comanda.'), form.numero.focus();
    if (!dados.nome.trim()) return ($('#erro-form').textContent = 'Informe o nome do cliente.'), form.nome.focus();
    if (!dados.sexo) {
      $('.campo-sexo').classList.add('invalido');
      $('#erro-form').textContent = 'Marque se o cliente é masculino ou feminino.';
      return form.querySelector('input[name=sexo]').focus();
    }

    const btn = $('#btn-salvar');
    btn.disabled = true;
    try {
      await api('/api/comandas', { method: 'POST', body: dados });
      toast(`Comanda ${dados.numero} cadastrada para ${dados.nome.trim().split(' ')[0]}.`);
      limparForm();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      $('#erro-form').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  // ------------------------------------------------------------ início
  api('/api/sessao')
    .then((s) => {
      iaDisponivel = !!s.ia;
      s.autenticado ? mostrarApp(s.protegido) : mostrarLogin();
    })
    .catch(() => mostrarApp(false));
})();
