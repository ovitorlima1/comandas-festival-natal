(function () {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const dlg = $('#detalhe');
  const fd = $('#form-detalhe');
  let todas = [];
  let filtroStatus = '';
  let atual = null; // comanda aberta no detalhe
  let timerAtualizar = null;

  // ------------------------------------------------------------ utilidades
  async function api(url, opts = {}) {
    const res = await fetch(url, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && !url.endsWith('/login')) mostrarLogin(false);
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

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const soDigitos = (v) => (v || '').replace(/\D/g, '');
  const brl = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const dataHora = (iso) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const rotulo = { ativa: 'Ativa', devolvida: 'Devolvida', perdida: 'Perdida' };
  const sexoNome = { masculino: 'Masculino', feminino: 'Feminino' };
  const sexoCurto = { masculino: 'Masc.', feminino: 'Fem.' };

  // ------------------------------------------------------------ sessão
  function mostrarLogin(configurado) {
    clearInterval(timerAtualizar);
    $('#painel').hidden = true;
    $('#tela-login').hidden = false;
    $('#btn-sair').hidden = true;
    $('#link-sorteio').hidden = true;
    $('#aviso-config').hidden = configurado !== false;
  }

  function mostrarPainel() {
    $('#tela-login').hidden = true;
    $('#painel').hidden = false;
    $('#btn-sair').hidden = false;
    $('#link-sorteio').hidden = false;
    carregar(true);
    carregarPdv();
    clearInterval(timerAtualizar);
    timerAtualizar = setInterval(() => { if (!document.hidden && !dlg.open) carregar(true); }, 30000);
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

  $('#btn-sair').addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
    mostrarLogin(true);
  });

  // ------------------------------------------------------------ dados
  async function carregar(silencioso) {
    try {
      const [resumo, lista] = await Promise.all([api('/api/admin/resumo'), api('/api/admin/comandas')]);
      todas = lista;
      $('#k-total').textContent = resumo.total;
      const p = resumo.pessoas;
      $('#k-pessoas').textContent = p.total;
      $('#k-pessoas-sexo').textContent = `${p.masculino} masc. · ${p.feminino} fem.${p.semSexo ? ` · ${p.semSexo} sem sexo` : ''}`;
      $('#k-pessoas-agora').textContent = `${p.noEvento} no evento agora`;
      $('#k-pessoas-voltaram').textContent = (p.voltaram === 1 ? '1 saiu e voltou' : `${p.voltaram} saíram e voltaram`) + (p.soPeloNome ? ` · ${p.soPeloNome} sem CPF (só pelo nome)` : '');
      $('#k-hoje').textContent = `${resumo.hoje} hoje`;
      $('#k-sexo').textContent = `${resumo.masculino} masc. · ${resumo.feminino} fem.`;
      $('#k-ativas').textContent = resumo.ativas;
      $('#k-devolvidas').textContent = resumo.devolvidas;
      $('#k-perdidas').textContent = resumo.perdidas;
      $('#k-valor').textContent = `${brl(resumo.valorPerdas)} a cobrar`;
      render();
      if (!silencioso) toast('Lista atualizada.');
    } catch (err) {
      if (!silencioso) toast(err.message);
    }
  }

  function filtradas() {
    const q = $('#busca').value.trim().toLowerCase();
    const qd = soDigitos(q);
    return todas.filter((c) => {
      if (filtroStatus && c.status !== filtroStatus) return false;
      if (!q) return true;
      return (c.nome || '').toLowerCase().includes(q) || (c.email || '').toLowerCase().includes(q) ||
        (qd && (c.numero.includes(qd) || soDigitos(c.telefone).includes(qd) || soDigitos(c.documento).includes(qd)));
    });
  }

  function render() {
    const itens = filtradas();
    $('#linhas').innerHTML = itens.map((c) => `
      <tr data-id="${esc(c.id)}" tabindex="0">
        <td class="foto">${c.tem_foto
          ? `<img class="miniatura" loading="lazy" alt="" src="/api/admin/comandas/${esc(c.id)}/foto">`
          : '<span class="miniatura vazia">sem foto</span>'}</td>
        <td class="comanda"><span class="num">${esc(c.numero)}</span></td>
        <td class="cliente"><strong>${esc(c.nome)}</strong><small>${esc([sexoCurto[c.sexo], c.telefone, c.documento].filter(Boolean).join(' · ') || 'sem contato')}</small></td>
        <td class="sexo">${esc(sexoNome[c.sexo] || '—')}</td>
        <td class="tel">${esc(c.telefone || '—')}</td>
        <td class="doc">${esc(c.documento || '—')}</td>
        <td class="situacao"><span class="selo ${esc(c.status)}">${esc(rotulo[c.status] || c.status)}</span></td>
        <td class="data">${esc(dataHora(c.criado_em))}</td>
      </tr>`).join('');
    $('#vazio').hidden = itens.length > 0;
    const filtro = filtroStatus ? ` · ${rotulo[filtroStatus].toLowerCase()}s` : '';
    $('#contagem').textContent = `${itens.length} de ${todas.length} comanda${todas.length === 1 ? '' : 's'}${filtro}`;
    $('#btn-exportar').href = '/api/admin/exportar.csv' + (filtroStatus ? `?status=${filtroStatus}` : '');
  }

  function aplicarFiltro(status) {
    filtroStatus = status;
    $$('.filtro').forEach((x) => x.classList.toggle('ativo', x.dataset.status === status));
    $$('.kpi').forEach((x) => x.classList.toggle('selecionado', !!status && x.dataset.status === status));
    render();
  }

  $('#busca').addEventListener('input', render);
  $$('.filtro').forEach((b) => b.addEventListener('click', () => aplicarFiltro(b.dataset.status)));
  $$('.kpi').forEach((b) => b.addEventListener('click', () => aplicarFiltro(b.dataset.status)));
  $('#btn-atualizar').addEventListener('click', () => carregar());
  $('#btn-link-painel').addEventListener('click', async () => {
    try {
      const { url } = await api('/api/admin/painel/link');
      try { await navigator.clipboard.writeText(url); toast('Link do painel copiado. Ele mostra só números, sem nomes nem CPF.'); }
      catch { prompt('Copie o link do painel (somente leitura):', url); }
    } catch (err) {
      toast(err.message);
    }
  });

  // ---- Financeiro: conexão com o PDV Legal
  function mostrarPdv(st) {
    const el = $('#pdv-status');
    el.classList.remove('ok', 'erro');
    if (!st.configurado) el.textContent = 'Não conectado. Conecte para ver as vendas no painel do evento.';
    else if (st.conectado) { el.textContent = `Conectado ✓${st.salvoEm ? ` · desde ${new Date(st.salvoEm).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}`; el.classList.add('ok'); }
    else { el.textContent = `Conexão expirada (${st.erro || 'erro'}). Cole um acesso novo abaixo.`; el.classList.add('erro'); $('#pdv-ajuda').open = true; }
    $('#pdv-sair').hidden = !st.configurado;
    $('#pdv-publico').checked = st.publico !== false;
  }
  async function carregarPdv() {
    try { mostrarPdv(await api('/api/admin/pdv')); } catch { $('#pdv-status').textContent = 'Não foi possível verificar a conexão.'; }
  }
  $('#pdv-conectar').addEventListener('click', async () => {
    const texto = $('#pdv-texto').value.trim();
    const b = $('#pdv-conectar');
    b.disabled = true; b.textContent = texto ? 'Testando…' : 'Salvando…';
    try {
      mostrarPdv(await api('/api/admin/pdv', { method: 'POST', body: { texto: texto || undefined, publico: $('#pdv-publico').checked } }));
      $('#pdv-texto').value = '';
      toast(texto ? 'PDV conectado. As vendas já aparecem no painel do evento.' : 'Preferência salva.');
    } catch (err) {
      toast(err.message);
    } finally {
      b.disabled = false; b.textContent = 'Conectar';
    }
  });
  $('#pdv-publico').addEventListener('change', async () => {
    try { mostrarPdv(await api('/api/admin/pdv', { method: 'POST', body: { publico: $('#pdv-publico').checked } })); toast('Preferência salva.'); }
    catch (err) { toast(err.message); }
  });
  $('#pdv-sair').addEventListener('click', async () => {
    if (!confirm('Desconectar o PDV? O financeiro some do painel até conectar de novo.')) return;
    try { await api('/api/admin/pdv', { method: 'DELETE' }); carregarPdv(); toast('PDV desconectado.'); } catch (err) { toast(err.message); }
  });

  $('#linhas').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) abrir(tr.dataset.id);
  });
  $('#linhas').addEventListener('keydown', (e) => {
    const tr = e.target.closest('tr[data-id]');
    if (tr && e.key === 'Enter') abrir(tr.dataset.id);
  });

  // ------------------------------------------------------------ detalhe
  async function abrir(id) {
    try {
      const c = await api(`/api/admin/comandas/${id}`);
      atual = c;
      $('#d-titulo').textContent = c.numero;
      fd.numero.value = c.numero;
      fd.nome.value = c.nome || '';
      fd.telefone.value = c.telefone || '';
      fd.documento.value = c.documento || '';
      fd.email.value = c.email || '';
      fd.observacao.value = c.observacao || '';
      $$('input[name=status]', fd).forEach((r) => (r.checked = r.value === (c.status || 'ativa')));
      $$('input[name=sexo]', fd).forEach((r) => (r.checked = r.value === c.sexo));
      const fotoUrl = `/api/admin/comandas/${c.id}/foto`;
      $('#d-foto').hidden = !c.tem_foto;
      $('#d-sem-foto').hidden = c.tem_foto;
      if (c.tem_foto) { $('#d-foto').src = fotoUrl; $('#d-foto-link').href = fotoUrl; }
      else { $('#d-foto').removeAttribute('src'); $('#d-foto-link').removeAttribute('href'); }
      const tel = soDigitos(c.telefone);
      $('#btn-whats').hidden = tel.length < 10;
      if (tel.length >= 10) $('#btn-whats').href = `https://wa.me/55${tel}`;
      $('#d-meta').textContent = `Cadastrada em ${new Date(c.criado_em).toLocaleString('pt-BR')}` +
        (c.atualizado_em && c.atualizado_em !== c.criado_em ? ` · alterada em ${new Date(c.atualizado_em).toLocaleString('pt-BR')}` : '');
      $('#erro-detalhe').textContent = '';
      dlg.showModal();
    } catch (err) {
      toast(err.message);
    }
  }

  const fechar = () => dlg.close();
  $('#btn-fechar').addEventListener('click', fechar);
  $('#btn-cancelar').addEventListener('click', fechar);
  dlg.addEventListener('click', (e) => { if (e.target === dlg) fechar(); });

  fd.numero.addEventListener('input', (e) => (e.target.value = soDigitos(e.target.value)));

  fd.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!atual) return;
    $('#erro-detalhe').textContent = '';
    const dados = {
      numero: fd.numero.value,
      nome: fd.nome.value,
      telefone: fd.telefone.value,
      documento: fd.documento.value,
      email: fd.email.value,
      observacao: fd.observacao.value,
      status: fd.querySelector('input[name=status]:checked')?.value || 'ativa',
    };
    const sexo = fd.querySelector('input[name=sexo]:checked')?.value;
    if (sexo) dados.sexo = sexo; // cadastros antigos podem ficar sem sexo
    if (!dados.numero || !dados.nome.trim()) return ($('#erro-detalhe').textContent = 'Número e nome são obrigatórios.');
    const btn = $('#btn-salvar');
    btn.disabled = true;
    try {
      await api(`/api/admin/comandas/${atual.id}`, { method: 'PUT', body: dados });
      fechar();
      toast(`Comanda ${dados.numero} salva.`);
      carregar(true);
    } catch (err) {
      $('#erro-detalhe').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  $('#btn-excluir').addEventListener('click', async () => {
    if (!atual) return;
    if (!confirm(`Excluir a comanda ${atual.numero} de ${atual.nome}? Essa ação não pode ser desfeita.`)) return;
    try {
      await api(`/api/admin/comandas/${atual.id}`, { method: 'DELETE' });
      fechar();
      toast('Comanda excluída.');
      carregar(true);
    } catch (err) {
      $('#erro-detalhe').textContent = err.message;
    }
  });

  // ------------------------------------------------------------ início
  api('/api/admin/sessao')
    .then((s) => (s.autenticado ? mostrarPainel() : mostrarLogin(s.configurado)))
    .catch(() => mostrarLogin(true));
})();
