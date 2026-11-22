(function () {
  const C = window.Sitio, esc = C.esc;
  const $ = (s) => document.querySelector(s);
  const LS = 'sitio_painel';

  let token = null, chave = null, D = null, versao = 0, sujo = false, aba = 'reservas';
  let cal = null, editando = null, dataSel = null;
  let ONLINE = []; // reservas feitas pelo site (tabela própria no banco)
  let CONTRATOS = new Map(); // contratos das reservas lançadas no painel, por id da reserva

  /* ---------- Utilidades ---------- */
  function b64DeBytes(u) {
    let s = '';
    for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function bytesDeB64(b) {
    const bin = atob(b.replace(/\s/g, ''));
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }
  function toast(msg, erro) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false; t.classList.toggle('ruim', !!erro);
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, erro ? 7000 : 3500);
  }
  function definir(obj, caminho, v) {
    const p = caminho.split('.');
    const ult = p.pop();
    p.reduce((o, k) => o[k], obj)[ult] = v;
  }
  const num = (v) => (v === '' || v == null ? null : Number(v));

  /* ---------- API (Vercel + Neon) ---------- */
  async function api(caminho, { method = 'GET', body } = {}) {
    const r = await fetch('api/' + caminho, {
      method, cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { localStorage.removeItem(LS); throw new Error(j.erro || 'Sessão expirada. Entre novamente.'); }
    if (!r.ok) throw new Error(j.erro || 'Erro no servidor (' + r.status + ').');
    return j;
  }
  async function carregar() {
    const j = await api('dados?admin=1');
    D = j.dados ? C.normalizar(j.dados) : C.padrao();
    versao = j.versao;
    await carregarOnline();
  }
  async function carregarOnline() {
    try { ONLINE = await api('reservas'); } catch (e) { ONLINE = []; toast(e.message, true); }
    try { CONTRATOS = new Map((await api('contrato?painel=1')).map((c) => [c.id, c])); } catch (e) { CONTRATOS = new Map(); }
  }
  // Reservas do painel + reservas online que seguram datas, no formato usado pelo calendário.
  const ST_ON = { confirmada: 'confirmada', aguardando: 'pendente', conflito: 'pendente' };
  function todas() {
    return D.reservas.concat(ONLINE.filter((r) => ST_ON[r.status]).map((r) => ({
      id: 'on-' + r.id, inicio: r.inicio, fim: r.fim, status: ST_ON[r.status], online: r,
      _d: { nome: r.nome, telefone: r.telefone, valor: r.total, sinal: r.valor_pago },
    })));
  }
  const ocupacaoGeral = (ignorar) => C.ocupacao({ reservas: todas() }, ignorar, !!D.precos.bloquearSaida, C.porDia(D));
  const estadia = (inicio, fim) => C.estadiaTxt(D, C.qtdDias(D, inicio, fim));
  async function salvar() {
    const out = JSON.parse(JSON.stringify(D, (k, v) => (k === '_d' ? undefined : v)));
    for (let i = 0; i < D.reservas.length; i++) out.reservas[i].priv = await cifrar(D.reservas[i]._d || {});
    versao = (await api('dados', { method: 'PUT', body: { dados: out, versao } })).versao;
    sujo = false; barra();
  }
  async function publicar(msg) {
    const b = $('#btPublicar');
    b.disabled = true; b.textContent = 'Publicando…';
    try { await salvar(msg); toast('Publicado!'); return true; }
    catch (e) { toast(e.message, true); return false; }
    finally { b.disabled = false; b.textContent = 'Publicar alterações'; }
  }
  function marcar() { sujo = true; barra(); }
  function barra() { $('#publicar').hidden = !sujo; }
  window.addEventListener('beforeunload', (e) => { if (sujo) { e.preventDefault(); e.returnValue = ''; } });

  /* ---------- Criptografia dos dados dos hóspedes ---------- */
  async function derivar(senha, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: bytesDeB64(salt), iterations: 250000, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }
  async function cifrar(obj) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, chave, new TextEncoder().encode(JSON.stringify(obj))));
    const u = new Uint8Array(12 + ct.length); u.set(iv); u.set(ct, 12);
    return b64DeBytes(u);
  }
  async function decifrar(b) {
    const u = bytesDeB64(b);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.slice(0, 12) }, chave, u.slice(12));
    return JSON.parse(new TextDecoder().decode(pt));
  }
  async function abrirReservas() {
    for (const r of D.reservas) {
      try { r._d = r.priv ? await decifrar(r.priv) : {}; } catch (e) { r._d = {}; }
    }
  }

  /* ---------- Entrada ---------- */
  const erroEntrada = (m) => { $('#erroEntrada').textContent = m || ''; };
  function telaEntrada() {
    $('#app').hidden = true; $('#entrada').hidden = false;
    $('#fToken').hidden = false; $('#fSenha').hidden = true;
  }
  function pedirSenha() {
    const novo = !D.cripto;
    $('#fToken').hidden = true; $('#fSenha').hidden = false;
    $('#senha2L').hidden = !novo; $('#senha2').required = novo;
    $('#senhaTxt').textContent = novo
      ? 'Crie uma senha para o painel. Ela protege os dados dos hóspedes (nome, telefone e valores). Guarde bem: sem ela esses dados não podem ser recuperados.'
      : 'Digite a senha do painel.';
    $('#senha').focus();
  }
  $('#fToken').addEventListener('submit', async (e) => {
    e.preventDefault(); erroEntrada();
    try {
      const r = await fetch('api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ senha: $('#token').value }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.erro || 'Não foi possível entrar (erro ' + r.status + ').');
      token = j.token;
      await carregar(); pedirSenha();
    } catch (err) { erroEntrada(err.message); }
  });
  $('#fSenha').addEventListener('submit', async (e) => {
    e.preventDefault(); erroEntrada();
    const senha = $('#senha').value;
    try {
      if (D.cripto) {
        chave = await derivar(senha, D.cripto.salt);
        try { await decifrar(D.cripto.check); } catch (x) { chave = null; throw new Error('Senha incorreta.'); }
      } else {
        if (senha !== $('#senha2').value) throw new Error('As senhas não são iguais.');
        const salt = b64DeBytes(crypto.getRandomValues(new Uint8Array(16)));
        chave = await derivar(senha, salt);
        D.cripto = { salt, check: await cifrar({ ok: 1 }) };
        await salvar('Configura o painel');
      }
      const bruta = new Uint8Array(await crypto.subtle.exportKey('raw', chave));
      localStorage.setItem(LS, JSON.stringify({ token, chave: b64DeBytes(bruta) }));
      await entrar();
    } catch (err) { erroEntrada(err.message); }
  });
  async function entrar() {
    await abrirReservas();
    const [y, m] = C.hoje().split('-').map(Number);
    cal = { y, m };
    $('#entrada').hidden = true; $('#app').hidden = false;
    desenhar();
  }
  $('#sair').onclick = () => {
    if (sujo && !confirm('Há alterações não publicadas. Sair mesmo assim?')) return;
    sujo = false; localStorage.removeItem(LS); location.reload();
  };
  (async function inicio() {
    let s = null;
    try { s = JSON.parse(localStorage.getItem(LS)); } catch (e) { /* sem sessão */ }
    if (!s || !s.token) return telaEntrada();
    try {
      token = s.token;
      await carregar();
      if (!D.cripto) { telaEntrada(); return pedirSenha(); }
      chave = await crypto.subtle.importKey('raw', bytesDeB64(s.chave), 'AES-GCM', true, ['encrypt', 'decrypt']);
      await decifrar(D.cripto.check);
      await entrar();
    } catch (e) { telaEntrada(); erroEntrada(e.message && !/operation/i.test(e.message) ? e.message : 'Entre novamente.'); }
  })();

  /* ---------- Navegação ---------- */
  $('#abas').onclick = (e) => { const b = e.target.closest('[data-aba]'); if (b) { aba = b.dataset.aba; desenhar(); if (aba === 'reservas') carregarOnline().then(() => { if (aba === 'reservas' && !document.querySelector('dialog[open]')) desenhar(); }); } };
  $('#btPublicar').onclick = () => publicar();
  function desenhar() {
    document.querySelectorAll('#abas button').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
    $('#painel').innerHTML = ({ reservas: vReservas, precos: vPrecos, fotos: vFotos, site: vSite })[aba]();
    if (aba === 'site') previaMapa();
    if (aba === 'precos') carregarChave();
    barra();
  }
  const painel = $('#painel');
  painel.addEventListener('input', (e) => {
    const el = e.target, k = el.dataset.k;
    if (!k) return;
    let v = el.value;
    if (el.dataset.tipo === 'num') v = v === '' ? (el.dataset.vazio === 'null' ? null : 0) : Number(v);
    if (el.dataset.tipo === 'linhas') v = v.split('\n').map((x) => x.trim()).filter(Boolean);
    if (el.dataset.tipo === 'bool') v = el.checked;
    definir(D, k, v); marcar();
    if (k === 'precos.cobranca') desenhar();
    if (/^site\.(mapa|endereco|cidade)$/.test(k)) { clearTimeout(previaMapa.t); previaMapa.t = setTimeout(previaMapa, 700); }
  });
  function previaMapa() {
    const fr = $('#mapaPrev'), av = $('#mapaAviso');
    if (!fr) return;
    const local = C.localMapa(D.site);
    const curto = /goo\.gl|maps\.app/i.test(D.site.mapa || '');
    av.textContent = curto
      ? 'Links curtos (maps.app.goo.gl) não trazem a localização. Cole as coordenadas ou o link completo do navegador.'
      : local.exato ? 'Usando a localização exata. Confira o alfinete abaixo.'
        : 'Sem localização exata: o mapa procura pelo endereço + cidade e pode errar o ponto.';
    av.classList.toggle('alerta', curto || !local.exato);
    const url = C.mapaEmbed(local.q);
    if (fr.src !== url) fr.src = url;
  }
  painel.addEventListener('change', (e) => {
    if (e.target.id === 'envio') return enviarFotos(e.target.files);
    if (e.target.dataset.k && $('#calAdmin')) atualizarCal();
  });
  painel.addEventListener('click', (e) => {
    const b = e.target.closest('[data-a]');
    if (b && acoes[b.dataset.a]) acoes[b.dataset.a](b.dataset);
  });

  /* ---------- Calendário do painel ---------- */
  function calendario() {
    const ocup = ocupacaoGeral(), hoje = C.hoje();
    const cel = C.gradeMes(cal.y, cal.m).map((d) => {
      if (!d) return '<span></span>';
      const r = ocup.get(d), p = C.precoNoite(D, d);
      const cls = ['cd'];
      const limpeza = ocup.limpeza.has(d);
      if (d === hoje) cls.push('hoje');
      if (limpeza) cls.push('st-limpeza');
      else if (r) cls.push('st-' + r.status);
      else if (p.tipo !== 'semana') cls.push('esp-' + p.tipo);
      const rot = limpeza ? 'Limpeza' : r ? (r.status === 'bloqueio' ? 'Bloqueado' : ((r._d && r._d.nome) || 'Reserva').split(' ')[0])
        : (p.valor > 0 ? C.moeda(p.valor) : '—');
      return `<button type="button" class="${cls.join(' ')}" data-a="dia" data-d="${d}" title="${esc(p.rotulo)}"><b>${+d.slice(8)}</b><small>${esc(rot)}</small></button>`;
    }).join('');
    return `<div class="cal" id="calAdmin">
      <div class="cal-topo"><button type="button" class="bt bt-liso" data-a="mes" data-n="-1" aria-label="Mês anterior">‹</button>
      <strong>${C.MESES[cal.m - 1]} ${cal.y}</strong>
      <button type="button" class="bt bt-liso" data-a="mes" data-n="1" aria-label="Próximo mês">›</button></div>
      <div class="cal-grade">${C.DIAS_C.map((x) => `<i>${x}</i>`).join('')}${cel}</div>
      <p class="leg"><span class="p st-confirmada"></span>Confirmada <span class="p st-pendente"></span>Pendente
      <span class="p st-bloqueio"></span>Bloqueio ${D.precos.bloquearSaida ? '<span class="p st-limpeza"></span>Limpeza ' : ''}<span class="p esp-feriado"></span>Feriado / especial</p></div>`;
  }

  // Atualiza os dias sem trocar os botões: trocar o elemento no meio de um toque faria o clique se perder.
  function atualizarCal() {
    const tmp = document.createElement('div');
    tmp.innerHTML = calendario();
    const novos = tmp.querySelectorAll('.cd'), atuais = document.querySelectorAll('#calAdmin .cd');
    novos.forEach((n, i) => {
      const a = atuais[i];
      a.className = n.className; a.title = n.title;
      a.querySelector('small').textContent = n.querySelector('small').textContent;
    });
  }

  const acoes = {
    mes(d) {
      const x = new Date(Date.UTC(cal.y, cal.m - 1 + Number(d.n), 1));
      cal = { y: x.getUTCFullYear(), m: x.getUTCMonth() + 1 };
      $('#calAdmin').outerHTML = calendario();
    },
    dia(d) {
      if (aba === 'reservas') {
        const r = ocupacaoGeral().get(d.d);
        if (r && r.online) return destacarOnline(r.online.id);
        r ? abrirReserva(r) : abrirReserva(null, d.d);
      }
      else abrirData(d.d);
    },
    nova() { abrirReserva(null); },
    bloquear() { abrirReserva(null, null, 'bloqueio'); },
    editar(d) { abrirReserva(D.reservas.find((r) => r.id === d.id)); },
    async salvarChave() {
      const bt = $('#btChave'), chave = $('#chaveInput').value.trim();
      bt.disabled = true; bt.textContent = 'Testando…';
      try {
        desenharChave(await api('pagamento', { method: 'PUT', body: { chave, handle: D.precos.online.handle } }));
        toast('Chave testada e salva.');
      } catch (e) { toast(e.message, true); bt.disabled = false; bt.textContent = 'Testar e salvar'; }
    },
    trocarChave() { desenharChave({ configurada: false, trocando: true }); },
    cancelarChave() { carregarChave(); },
    async removerChave() {
      if (!confirm('Remover a chave de API? Sem ela a reserva online fica desligada até você salvar uma nova chave.')) return;
      try { desenharChave(await api('pagamento', { method: 'DELETE' })); toast('Chave removida.'); } catch (e) { toast(e.message, true); }
    },
    onConfirmar(d) { acaoOnline(d.id, 'confirmar', 'Confirmar esta reserva como paga? Use quando o pagamento foi recebido por fora ou o conflito foi resolvido.'); },
    copiarContrato(d) { copiar(linkContrato(d.token)); },
    async gerarContratoOnline(d) {
      try {
        const c = await api('contrato', { method: 'PUT', body: { online: d.id } });
        const r = ONLINE.find((x) => x.id === d.id);
        if (r) r.contrato = c;
        desenhar(); toast('Contrato gerado. Agora é só enviar ao cliente.');
      } catch (e) { toast(e.message, true); }
    },
    gerarContrato(d) { abrirContrato(D.reservas.find((r) => r.id === d.id)); },
    restaurarContrato() {
      if (!confirm('Trocar o texto atual pelo modelo padrão? O que você escreveu no modelo será perdido.')) return;
      D.contrato.modelo = C.CONTRATO_PADRAO; marcar(); desenhar();
    },
    contratoPorDia() {
      D.contrato.modelo = String(D.contrato.modelo || '').replace(/\{noites\}\s*noite\(s\)/g, '{estadia}').replace(/\{noites\}/g, '{estadia}');
      marcar(); desenhar(); toast('Modelo ajustado. Confira o texto e salve.');
    },
    onCancelar(d) { acaoOnline(d.id, 'cancelar', 'Cancelar esta reserva? As datas voltam a ficar livres. O estorno, se houver, é feito no app da InfinitePay.'); },

    addFeriado() { D.feriados.push({ data: C.hoje(), nome: '', preco: null }); marcar(); desenhar(); },
    delFeriado(d) { D.feriados.splice(+d.i, 1); marcar(); desenhar(); },
    gerarFeriados() {
      const ano = Number($('#anoFer').value);
      const tem = new Set(D.feriados.map((f) => f.data));
      C.feriadosDoAno(ano).forEach((f) => { if (!tem.has(f.data)) D.feriados.push(f); });
      D.feriados.sort((a, b) => a.data.localeCompare(b.data));
      marcar(); desenhar(); toast('Feriados de ' + ano + ' adicionados.');
    },
    limparFeriados() { const h = C.hoje(); D.feriados = D.feriados.filter((f) => f.data >= h); marcar(); desenhar(); },
    addPeriodo() { D.precos.periodos.push({ id: C.id(), nome: '', inicio: '', fim: '', preco: 0, minNoites: 1 }); marcar(); desenhar(); },
    delPeriodo(d) { D.precos.periodos.splice(+d.i, 1); marcar(); desenhar(); },
    delData(d) { delete D.precos.datas[d.d]; marcar(); desenhar(); },

    addComod() { D.site.comodidades.push({ icone: '✨', nome: '', detalhe: '' }); marcar(); desenhar(); },
    delComod(d) { D.site.comodidades.splice(+d.i, 1); marcar(); desenhar(); },
    moverComod(d) { mover(D.site.comodidades, +d.i, +d.n); },
    moverFoto(d) { mover(D.fotos, +d.i, +d.n); },
    delFoto(d) { excluirFoto(+d.i); },
  };
  function mover(lista, i, n) {
    const j = i + n;
    if (j < 0 || j >= lista.length) return;
    [lista[i], lista[j]] = [lista[j], lista[i]];
    marcar(); desenhar();
  }

  /* ---------- Reservas ---------- */
  const ROT = { confirmada: 'Confirmada', pendente: 'Pendente', bloqueio: 'Bloqueio' };
  function cartaoReserva(r) {
    const d = r._d || {}, c = CONTRATOS.get(r.id);
    const tel = (d.telefone || '').replace(/\D/g, '');
    const falta = d.valor != null && d.sinal != null ? d.valor - d.sinal : null;
    return `<li class="res st-${r.status}">
      <div><strong>${r.status === 'bloqueio' ? 'Bloqueio' : esc(d.nome || 'Sem nome')}</strong>
        <span class="selo">${ROT[r.status]}</span>
        <p>${C.dataLonga(r.inicio)} → ${C.dataLonga(r.fim)} · ${estadia(r.inicio, r.fim)}</p>
        ${d.valor != null ? `<p>${C.moeda(d.valor)}${d.sinal ? ` · sinal ${C.moeda(d.sinal)}` : ''}${falta > 0 ? ` · falta ${C.moeda(falta)}` : ''}</p>` : ''}
        ${d.obs ? `<p class="obs">${esc(d.obs)}</p>` : ''}
        ${r.status !== 'bloqueio' ? contratoInfo(c) : ''}</div>
      <div class="res-acoes">
        ${tel ? `<a class="bt bt-liso" target="_blank" rel="noopener" href="https://wa.me/${tel.length <= 11 ? '55' + tel : tel}">WhatsApp</a>` : ''}
        ${r.status === 'bloqueio' ? '' : c ? botoesContrato(c, d.nome, r.inicio, r.fim, tel)
          + (c.status !== 'assinado' ? `<button type="button" class="bt bt-liso" data-a="gerarContrato" data-id="${r.id}">Atualizar contrato</button>` : '')
          : `<button type="button" class="bt bt-liso" data-a="gerarContrato" data-id="${r.id}">Gerar contrato</button>`}
        <button type="button" class="bt bt-liso" data-a="editar" data-id="${r.id}">Editar</button></div></li>`;
  }
  function vReservas() {
    const hoje = C.hoje();
    const ord = [...D.reservas].sort((a, b) => a.inicio.localeCompare(b.inicio));
    const prox = ord.filter((r) => r.fim >= hoje), pass = ord.filter((r) => r.fim < hoje).reverse();
    return `<div class="cab"><h1>Reservas</h1>
        <button type="button" class="bt bt-pri" data-a="nova">+ Nova reserva</button>
        <button type="button" class="bt bt-liso" data-a="bloquear">Bloquear datas</button></div>
      <p class="dica">Toque em um dia livre para criar uma reserva, ou em um dia ocupado para editar.</p>
      ${calendario()}
      ${vOnline()}
      <h2>Próximas (${prox.length})</h2>
      ${prox.length ? `<ul class="lista">${prox.map(cartaoReserva).join('')}</ul>` : '<p class="vazio">Nenhuma reserva futura.</p>'}
      ${pass.length ? `<details><summary>Reservas passadas (${pass.length})</summary><ul class="lista">${pass.map(cartaoReserva).join('')}</ul></details>` : ''}`;
  }
  /* ---------- Chave de API da InfinitePay ---------- */
  async function carregarChave() {
    try { desenharChave(await api('pagamento')); } catch (e) { desenharChave({ erro: e.message }); }
  }
  function desenharChave(st) {
    const el = $('#chaveIP');
    if (!el) return;
    if (st.erro) { el.innerHTML = `<p class="dica alerta">${esc(st.erro)}</p>`; return; }
    if (st.configurada) {
      el.innerHTML = `<p class="chave-ok">Chave de API configurada (…${esc(st.final)})${st.origem === 'vercel' ? ' pela Vercel' : ''}. Os links vencem junto com o prazo da reserva e a opção de juros acima vale.</p>
        <div class="acoes"><button type="button" class="bt bt-liso" data-a="trocarChave">Trocar chave</button>
        ${st.origem === 'painel' ? '<button type="button" class="bt bt-perigo" data-a="removerChave">Remover</button>' : ''}</div>`;
      return;
    }
    el.innerHTML = `<label>Chave de API da InfinitePay (obrigatória para a reserva online)
        <input type="password" id="chaveInput" autocomplete="off" placeholder="inchk_..."></label>
      <div class="acoes"><button type="button" class="bt bt-pri" id="btChave" data-a="salvarChave">Testar e salvar</button>
      ${st.trocando ? '<button type="button" class="bt bt-liso" data-a="cancelarChave">Cancelar</button>' : ''}</div>
      <p class="dica">${st.trocando ? '' : 'Sem chave a reserva online fica desligada: é a chave que faz o link de pagamento vencer junto com o prazo configurado. '}A chave é gerada no app da InfinitePay, testada com a InfiniteTag acima e guardada só no servidor; ela não aparece mais depois de salva.</p>`;
  }

  /* ---------- Reservas online ---------- */
  const ROT_ON = { aguardando: 'Aguardando pagamento', confirmada: 'Paga', conflito: 'Conflito de datas', cancelada: 'Cancelada', expirada: 'Não pagou' };
  const MODO_ON = { sinal: 'sinal', caucao: 'caução', integral: 'valor total' };
  function cartaoOnline(r) {
    const tel = (r.telefone || '').replace(/\D/g, '');
    const falta = r.modo === 'caucao' ? r.total : Math.max(0, r.total - r.valor_pago);
    const pg = r.pagamento ? ` · ${r.pagamento.capture_method === 'pix' ? 'Pix' : 'cartão'}${r.pagamento.installments > 1 ? ' ' + r.pagamento.installments + 'x' : ''}` : '';
    const ativa = ['aguardando', 'confirmada', 'conflito'].includes(r.status);
    return `<li class="res on-${r.status}" id="on-${r.id}">
      <div><strong>${esc(r.nome)}</strong> <span class="selo">${ROT_ON[r.status] || r.status}</span> <span class="selo">${esc(r.codigo)}</span>
        <p>${C.dataLonga(r.inicio)} → ${C.dataLonga(r.fim)} · ${estadia(r.inicio, r.fim)}${r.hospedes ? ` · ${r.hospedes} pessoas` : ''}</p>
        <p>Total ${C.moeda(r.total)} · ${MODO_ON[r.modo]} ${C.moeda(r.valor_cobrado)} · pago ${C.moeda(r.valor_pago)}${pg}${falta > 0 && r.status !== 'cancelada' ? ` · falta ${C.moeda(falta)}` : ''}</p>
        ${r.email ? `<p>${esc(r.email)}</p>` : ''}
        ${r.obs ? `<p class="obs">${esc(r.obs)}</p>` : ''}
        ${r.status === 'conflito' ? '<p class="erro">O pagamento chegou depois do prazo ou as datas já tinham outra reserva. Combine com o cliente: confirme ou cancele e estorne no app da InfinitePay.</p>' : ''}
        ${contratoInfo(r.contrato)}</div>
      <div class="res-acoes">
        ${tel ? `<a class="bt bt-liso" target="_blank" rel="noopener" href="https://wa.me/${tel.length <= 11 ? '55' + tel : tel}">WhatsApp</a>` : ''}
        ${r.contrato ? botoesContrato(r.contrato, r.nome, r.inicio, r.fim, tel)
          : (r.status === 'confirmada' ? `<button type="button" class="bt bt-liso" data-a="gerarContratoOnline" data-id="${r.id}">Gerar contrato</button>` : '')}
        ${['aguardando', 'conflito', 'expirada'].includes(r.status) ? `<button type="button" class="bt bt-liso" data-a="onConfirmar" data-id="${r.id}">Confirmar</button>` : ''}
        ${ativa ? `<button type="button" class="bt bt-perigo" data-a="onCancelar" data-id="${r.id}">Cancelar</button>` : ''}</div></li>`;
  }
  /* ---------- Contratos (reservas online e reservas lançadas no painel) ---------- */
  const linkContrato = (token) => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}contrato.html?t=${encodeURIComponent(token)}`;
  const dataHoraCurta = (iso) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
  function zapContrato(c, nome, inicio, fim, tel) {
    const txt = `Olá, ${String(nome || '').split(' ')[0]}! Aqui está o contrato da sua reserva ${c.codigo} no ${D.site.nome} (${C.brData(inicio)} a ${C.brData(fim)}). `
      + `É só abrir o link, conferir, preencher seus dados e assinar pelo celular até ${dataHoraCurta(c.prazo)}:\n${linkContrato(c.token)}`;
    return `https://wa.me/${tel.length <= 11 ? '55' + tel : tel}?text=${encodeURIComponent(txt)}`;
  }
  function botoesContrato(c, nome, inicio, fim, tel) {
    return `<a class="bt bt-liso" target="_blank" rel="noopener" href="${esc(linkContrato(c.token))}">Ver contrato</a>
      ${c.status !== 'assinado' ? `<button type="button" class="bt bt-liso" data-a="copiarContrato" data-token="${esc(c.token)}">Copiar link</button>
        ${tel ? `<a class="bt bt-pri" target="_blank" rel="noopener" href="${esc(zapContrato(c, nome, inicio, fim, tel))}">Enviar contrato</a>` : ''}` : ''}`;
  }
  function contratoInfo(c) {
    if (!c) return '';
    if (c.status === 'assinado') return `<p class="ct-ok">Contrato assinado em ${dataHoraCurta(c.assinado_em)}</p>`;
    const atrasado = new Date(c.prazo) < new Date();
    return `<p class="${atrasado ? 'erro' : 'ct-pend'}">Contrato ${atrasado ? 'não assinado e o prazo já passou' : 'aguardando assinatura'} (prazo ${dataHoraCurta(c.prazo)})</p>`;
  }
  async function copiar(txt) {
    try { await navigator.clipboard.writeText(txt); toast('Link copiado.'); }
    catch (e) { prompt('Copie o link do contrato:', txt); }
  }

  function vOnline() {
    if (!ONLINE.length) return D.precos.online.ativo ? '<h2>Reservas online</h2><p class="vazio">Nenhuma reserva feita pelo site ainda.</p>' : '';
    const hoje = C.hoje();
    const vivas = ONLINE.filter((r) => r.fim >= hoje && ['aguardando', 'confirmada', 'conflito'].includes(r.status));
    const resto = ONLINE.filter((r) => !vivas.includes(r)).reverse();
    return `<h2>Reservas online (${vivas.length})</h2>
      ${vivas.length ? `<ul class="lista">${vivas.map(cartaoOnline).join('')}</ul>` : '<p class="vazio">Nenhuma reserva online ativa.</p>'}
      ${resto.length ? `<details><summary>Canceladas, não pagas e passadas (${resto.length})</summary><ul class="lista">${resto.map(cartaoOnline).join('')}</ul></details>` : ''}`;
  }
  function destacarOnline(id) {
    const el = document.getElementById('on-' + id);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.add('pisca'); setTimeout(() => el.classList.remove('pisca'), 1600);
  }
  async function acaoOnline(id, acao, pergunta) {
    if (!confirm(pergunta)) return;
    try {
      await api('reservas', { method: 'PATCH', body: { id, acao } });
      await carregarOnline(); desenhar();
      toast(acao === 'confirmar' ? 'Reserva confirmada.' : 'Reserva cancelada.');
    } catch (e) { toast(e.message, true); }
  }

  function abrirReserva(r, inicio, status) {
    editando = r || null;
    const d = (r && r._d) || {};
    $('#rTitulo').textContent = r ? 'Editar reserva' : (status === 'bloqueio' ? 'Bloquear datas' : 'Nova reserva');
    $('#rStatus').value = r ? r.status : (status || 'confirmada');
    $('#rInicio').value = r ? r.inicio : (inicio || '');
    $('#rFim').value = r ? r.fim : (inicio ? (C.porDia(D) ? inicio : C.addDias(inicio, 1)) : '');
    $('#rNome').value = d.nome || ''; $('#rTel').value = d.telefone || '';
    $('#rValor').value = d.valor != null ? d.valor : ''; $('#rSinal').value = d.sinal != null ? d.sinal : '';
    $('#rObs').value = d.obs || '';
    $('#rExcluir').hidden = !r; $('#rErro').textContent = '';
    ajustarReserva();
    $('#dlgReserva').showModal();
  }
  function ajustarReserva() {
    const a = $('#rInicio').value, b = $('#rFim').value;
    $('#rHospede').hidden = $('#rStatus').value === 'bloqueio';
    let t = '';
    if (C.datasValidas(D, a, b)) {
      const o = C.orcamento(D, a, b);
      t = `${C.estadiaTxt(D, o.n)}. ` + (o.consulta ? `Há ${C.unidade(D, 2)} sem preço na tabela.`
        : `Pela tabela: ${C.moeda(o.total)}${o.limpeza ? ' (com limpeza)' : ''}. <button type="button" class="link" id="rUsar" data-v="${o.total}">Usar este valor</button>`);
    }
    $('#rTabela').innerHTML = t;
  }
  ['rInicio', 'rFim', 'rStatus'].forEach((id) => $('#' + id).addEventListener('change', ajustarReserva));
  $('#rTabela').addEventListener('click', (e) => { if (e.target.id === 'rUsar') $('#rValor').value = e.target.dataset.v; });
  $('#rCancelar').onclick = () => $('#dlgReserva').close();
  $('#fReserva').addEventListener('submit', async (e) => {
    e.preventDefault();
    const a = $('#rInicio').value, b = $('#rFim').value, st = $('#rStatus').value;
    if (!C.datasValidas(D, a, b)) { $('#rErro').textContent = C.porDia(D) ? 'A saída não pode ser antes da entrada.' : 'A saída precisa ser depois da entrada.'; return; }
    const ocup = ocupacaoGeral(editando && editando.id);
    // Bloqueio de uso próprio não precisa de dia de limpeza; reservas, sim (quando a opção está ligada).
    const choque = C.conflito(ocup, a, b, st !== 'bloqueio' && !!D.precos.bloquearSaida, C.porDia(D));
    if (choque) {
      $('#rErro').textContent = ocup.limpeza.has(choque) || choque > C.ultimoDia(a, b, C.porDia(D))
        ? `O dia ${C.brData(choque)} é dia de limpeza (saída de uma reserva e entrada de outra no mesmo dia). Escolha outras datas ou desligue a opção em Preços.`
        : `O dia ${C.brData(choque)} já está ocupado por outra reserva.`;
      return;
    }
    const antes = JSON.stringify(D.reservas, (k, v) => (k === '_d' ? undefined : v));
    const antesD = D.reservas.map((r) => r._d);
    const r = editando || { id: C.id() };
    if (!editando) D.reservas.push(r);
    Object.assign(r, { inicio: a, fim: b, status: st });
    r._d = st === 'bloqueio' ? { obs: $('#rObs').value.trim() } : {
      ...(r._d || {}), // mantém e-mail, hóspedes e forma de pagamento informados no contrato
      nome: $('#rNome').value.trim(), telefone: $('#rTel').value.trim(),
      valor: num($('#rValor').value), sinal: num($('#rSinal').value), obs: $('#rObs').value.trim(),
    };
    await gravarReservas(antes, antesD, 'Atualiza reservas');
  });
  $('#rExcluir').onclick = async () => {
    if (!editando || !confirm('Excluir esta reserva? As datas voltam a ficar disponíveis no site.')) return;
    const antes = JSON.stringify(D.reservas, (k, v) => (k === '_d' ? undefined : v));
    const antesD = D.reservas.map((r) => r._d);
    D.reservas = D.reservas.filter((r) => r !== editando);
    await gravarReservas(antes, antesD, 'Remove reserva');
  };
  // Reservas são publicadas na hora; se falhar, volta ao estado anterior.
  async function gravarReservas(antes, antesD, msg) {
    const bt = $('#rSalvar'); bt.disabled = true; bt.textContent = 'Salvando…';
    try {
      await salvar(msg);
      $('#dlgReserva').close(); desenhar();
      toast('Salvo!');
    } catch (err) {
      D.reservas = JSON.parse(antes); D.reservas.forEach((r, i) => { r._d = antesD[i]; });
      $('#rErro').textContent = err.message;
    } finally { bt.disabled = false; bt.textContent = 'Salvar'; }
  }

  /* ---------- Contrato de reserva lançada no painel ---------- */
  let contratoDe = null;
  function abrirContrato(r) {
    if (!r) return;
    contratoDe = r;
    const d = r._d || {}, c = CONTRATOS.get(r.id);
    if (!String(D.contrato.modelo || '').trim()) return toast('Preencha o modelo do contrato em Preços → Contrato de locação.', true);
    $('#cTitulo').textContent = c ? 'Atualizar contrato' : 'Gerar contrato';
    $('#cSalvar').textContent = c ? 'Atualizar contrato' : 'Gerar contrato';
    $('#cDatas').textContent = `${C.dataLonga(r.inicio)} → ${C.dataLonga(r.fim)} · ${estadia(r.inicio, r.fim)}. Para mudar as datas, edite a reserva antes.`;
    $('#cNome').value = d.nome || ''; $('#cTel').value = d.telefone || '';
    $('#cEmail').value = d.email || ''; $('#cHosp').value = d.hospedes || '';
    $('#cTotal').value = d.valor != null ? d.valor : ''; $('#cPago').value = d.sinal != null ? d.sinal : '';
    $('#cForma').value = d.forma || '';
    $('#cErro').textContent = '';
    if (!D.contrato.locadorNome || !D.contrato.locadorDocumento) $('#cErro').textContent = 'Atenção: seu nome e CPF/CNPJ de locador estão em branco em Preços → Contrato de locação.';
    $('#dlgContrato').showModal();
  }
  $('#cCancelar').onclick = () => $('#dlgContrato').close();
  $('#fContrato').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = contratoDe, bt = $('#cSalvar'), rotulo = bt.textContent;
    bt.disabled = true; bt.textContent = 'Gerando…'; $('#cErro').textContent = '';
    const corpo = { painel: r.id, inicio: r.inicio, fim: r.fim, nome: $('#cNome').value, telefone: $('#cTel').value, email: $('#cEmail').value,
      hospedes: $('#cHosp').value, total: $('#cTotal').value, pago: $('#cPago').value, forma: $('#cForma').value };
    try {
      const c = await api('contrato', { method: 'PUT', body: corpo });
      CONTRATOS.set(r.id, c);
      // Guarda os dados extras (e-mail, hóspedes, forma) junto da reserva, cifrados como o resto.
      const antes = JSON.stringify(D.reservas, (k, v) => (k === '_d' ? undefined : v));
      const antesD = D.reservas.map((x) => x._d);
      r._d = { ...(r._d || {}), nome: corpo.nome.trim(), telefone: corpo.telefone.trim(), email: corpo.email.trim(),
        hospedes: num(corpo.hospedes), valor: num(corpo.total), sinal: num(corpo.pago), forma: corpo.forma.trim() };
      try { await salvar('Atualiza dados do contrato'); } catch (x) { D.reservas = JSON.parse(antes); D.reservas.forEach((y, i) => { y._d = antesD[i]; }); }
      $('#dlgContrato').close(); desenhar();
      toast('Contrato pronto. Use "Enviar contrato" para mandar pelo WhatsApp.');
    } catch (err) { $('#cErro').textContent = err.message; }
    finally { bt.disabled = false; bt.textContent = rotulo; }
  });

  /* ---------- Preços ---------- */
  const campoNum = (k, v, extra) => `<input type="number" min="0" step="0.01" inputmode="decimal" data-tipo="num" data-k="${k}" value="${v == null ? '' : v}" ${extra || ''}>`;
  function vPrecos() {
    const P = D.precos, hoje = C.hoje(), ano = Number(hoje.slice(0, 4));
    const ordem = [1, 2, 3, 4, 5, 6, 0];
    const fer = D.feriados.map((f, i) => ({ f, i })).filter((x) => x.f.data >= hoje || !x.f.data);
    const passados = D.feriados.length - fer.length;
    const datas = Object.keys(P.datas).sort();
    const porDia = C.porDia(D), un = C.unidade(D, 7);
    const modeloNoites = porDia && /\{noites\}/.test(D.contrato.modelo || '') && !/\{(estadia|diarias)\}/.test(D.contrato.modelo || '');
    return `<div class="cab"><h1>Preços</h1></div>
    <section class="bloco"><h2>Diária por dia da semana</h2>
      <p class="dica">${porDia ? 'Valor de cada dia de uso.' : 'Valor da noite que começa em cada dia.'} Deixe 0 para aparecer “consulte” no site.</p>
      <div class="semana">${ordem.map((i) => `<label>${C.DIAS[i]}${campoNum('precos.diasSemana.' + i, P.diasSemana[i])}</label>`).join('')}</div>
    </section>

    <section class="bloco"><h2>Forma de cobrança</h2>
      <label>Como contar a estadia
        <select data-k="precos.cobranca">
          <option value="noite" ${porDia ? '' : 'selected'}>Por noite: sexta a domingo = 2 diárias (sexta e sábado)</option>
          <option value="dia" ${porDia ? 'selected' : ''}>Por dia: sexta a domingo = 3 diárias (sexta, sábado e domingo)</option>
        </select></label>
      <p class="dica">${porDia
        ? 'Cada dia do calendário é uma diária, com o dia da entrada e o dia da saída inclusive; o dia da saída fica ocupado e o cliente pode reservar um dia só. Vale também para bloqueios. Ajuste os horários de entrada e saída (aba Textos), a política de cancelamento e o modelo do contrato.'
        : 'A estadia conta as noites: o dia da saída fica livre para outra entrada (ou para limpeza, com a opção abaixo).'}
        Reservas já feitas mantêm o valor; mudar a forma de cobrança muda só os dias que elas ocupam no calendário.</p>
    </section>

    <section class="bloco"><h2>Semana, taxas e estadia mínima</h2>
      <div class="g4">
        <label>Pacote de 7 ${un} (R$)${campoNum('precos.semanal', P.semanal)}</label>
        <label>Taxa de limpeza (R$)${campoNum('precos.limpeza', P.limpeza)}</label>
        <label>Caução (R$)${campoNum('precos.caucao', P.caucao)}</label>
        <label>Mínimo de ${un}<input type="number" min="1" step="1" data-tipo="num" data-k="precos.minNoites" value="${P.minNoites}"></label>
      </div>
      <p class="dica">O pacote semanal vale a cada 7 ${un} seguidas quando sai mais barato que as diárias, e não se aplica a estadias que pegam um período especial. Use 0 para desligar.</p>
      <label class="chk"><input type="checkbox" data-tipo="bool" data-k="precos.bloquearSaida" ${P.bloquearSaida ? 'checked' : ''}> ${porDia ? 'Bloquear o dia seguinte à saída para limpeza' : 'Bloquear o dia da saída para limpeza'}</label>
      <p class="dica">${porDia
        ? 'Ligado: o dia seguinte à saída fica ocupado e ninguém entra nele (sexta a domingo = 3 diárias, com a segunda bloqueada para a limpeza). Desligado: a limpeza é feita depois da saída e a próxima entrada pode ser no dia seguinte.'
        : 'Ligado: o dia em que o hóspede sai fica ocupado no calendário e ninguém pode entrar nesse dia. O preço continua contando só as noites (sexta a domingo = 2 diárias, com o domingo bloqueado para a limpeza).'} Bloqueios de uso próprio não ganham dia de limpeza.</p>
    </section>

    <section class="bloco"><h2>Reserva online (InfinitePay)</h2>
      <label class="chk"><input type="checkbox" data-tipo="bool" data-k="precos.online.ativo" ${P.online.ativo ? 'checked' : ''}> O cliente pode reservar e pagar pelo site</label>
      <div class="g4">
        <label>InfiniteTag (sem o $)<input type="text" data-k="precos.online.handle" value="${esc(P.online.handle)}" placeholder="ex.: sitiomatozinhos" autocomplete="off"></label>
        <label>Pagamento antecipado
          <select data-k="precos.online.entrada">
            ${[['sinal', 'Sinal (% do total)'], ['caucao', 'Caução (valor acima)'], ['nenhuma', 'Nenhum']].map(([v, t]) => `<option value="${v}" ${P.online.entrada === v ? 'selected' : ''}>${t}</option>`).join('')}
          </select></label>
        <label>Sinal (%)<input type="number" min="1" max="99" step="1" data-tipo="num" data-k="precos.online.sinalPct" value="${P.online.sinalPct}"></label>
        <label>Segurar datas por (min)<input type="number" min="10" max="1440" step="5" data-tipo="num" data-k="precos.online.minutos" value="${P.online.minutos}"></label>
      </div>
      <label class="chk"><input type="checkbox" data-tipo="bool" data-k="precos.online.integral" ${P.online.integral ? 'checked' : ''}> Permitir pagar o valor total online (Pix ou cartão em até 12x)</label>
      <div class="g2">
        <label>Juros do parcelamento no cartão
          <select data-tipo="num" data-vazio="null" data-k="precos.online.parcelasSemJuros">
            <option value="" ${P.online.parcelasSemJuros == null ? 'selected' : ''}>Seguir a configuração da conta</option>
            <option value="0" ${P.online.parcelasSemJuros === 0 ? 'selected' : ''}>O cliente paga os juros sempre</option>
            ${[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => `<option value="${n}" ${P.online.parcelasSemJuros === n ? 'selected' : ''}>Sem juros para o cliente até ${n}x (você assume)</option>`).join('')}
          </select></label>
        <span></span>
      </div>
      <div class="chave" id="chaveIP"><p class="dica">Verificando a chave de API…</p></div>
      ${P.online.ativo && !String(P.online.politica || '').trim() ? '<p class="dica alerta">A reserva online está ligada sem política de cancelamento. Preencha abaixo para o cliente saber as regras de reembolso antes de pagar (as regras da casa ficam na aba Site).</p>' : ''}
      <label>Política de cancelamento (aparece antes de pagar)
        <textarea rows="3" data-k="precos.online.politica" placeholder="Ex.: Cancelamento com reembolso total até 15 dias antes da entrada. Depois disso, o sinal não é devolvido.">${esc(P.online.politica)}</textarea></label>
      <p class="dica">O cliente escolhe as datas, preenche os dados e paga no checkout da InfinitePay. As datas ficam seguras pelo tempo acima; se ele não pagar, voltam a ficar livres. Pagamentos confirmados aparecem na aba Reservas. Estornos são feitos no app da InfinitePay.</p>
    </section>

    <section class="bloco"><h2>Contrato de locação</h2>
      <label class="chk"><input type="checkbox" data-tipo="bool" data-k="contrato.ativo" ${D.contrato.ativo ? 'checked' : ''}> Gerar contrato para assinatura quando o pagamento for confirmado</label>
      <div class="g4">
        <label>Seu nome completo (locador)<input type="text" data-k="contrato.locadorNome" value="${esc(D.contrato.locadorNome)}" autocomplete="off"></label>
        <label>Seu CPF ou CNPJ<input type="text" data-k="contrato.locadorDocumento" value="${esc(D.contrato.locadorDocumento)}" autocomplete="off"></label>
        <label>Assinar até (horas antes da entrada)<input type="number" min="0" max="720" step="1" data-tipo="num" data-k="contrato.prazoHoras" value="${D.contrato.prazoHoras}"></label>
      </div>
      ${D.contrato.ativo && (!D.contrato.locadorNome || !D.contrato.locadorDocumento) ? '<p class="dica alerta">Preencha seu nome e CPF/CNPJ: eles entram no contrato como locador.</p>' : ''}
      <label>Modelo do contrato
        <textarea rows="16" class="modelo-contrato" data-k="contrato.modelo">${esc(D.contrato.modelo)}</textarea></label>
      ${modeloNoites ? '<p class="dica alerta">A cobrança está por dia, mas o modelo do contrato ainda conta noites (<code>{noites}</code>). Use <code>{estadia}</code>: ele mostra as diárias e explica que o dia da entrada e o da saída são cobrados inteiros. <button type="button" class="link" data-a="contratoPorDia">Trocar no modelo</button></p>' : ''}
      <div class="acoes"><button type="button" class="bt bt-liso" data-a="restaurarContrato">Restaurar modelo padrão</button></div>
      <details class="variaveis"><summary>Campos que o site preenche sozinho</summary>
        <ul>${Object.entries(C.CONTRATO_VARIAVEIS).map(([k, t]) => `<li><code>{${k}}</code> ${esc(t)}</li>`).join('')}</ul></details>
      <p class="dica">Quando um pagamento é confirmado, o contrato da reserva é gerado com o modelo acima e aparece na aba Reservas com os botões <b>Enviar contrato</b> (WhatsApp) e <b>Copiar link</b>. O cliente também vê o botão <b>Assinar contrato</b> na página Minha reserva. Ele confere o texto, preenche CPF e endereço e assina com o dedo; o site guarda data, hora, IP e um código de verificação. Mudar o modelo depois não altera contratos já gerados. Recomendamos que um advogado revise o modelo.</p>
    </section>

    <section class="bloco"><h2>Feriados</h2>
      <div class="g4"><label>Diária padrão de feriado (R$)${campoNum('precos.feriado', P.feriado)}</label></div>
      <p class="dica">Cada feriado usa a diária padrão acima, a não ser que você preencha um valor próprio. Para um feriado prolongado inteiro, crie um período especial.</p>
      <div class="tabela">${fer.map(({ f, i }) => `<div class="linha l-fer">
        <input type="date" data-k="feriados.${i}.data" value="${esc(f.data)}" aria-label="Data">
        <input type="text" data-k="feriados.${i}.nome" value="${esc(f.nome)}" placeholder="Nome do feriado" aria-label="Nome">
        ${campoNum(`feriados.${i}.preco`, f.preco, 'data-vazio="null" placeholder="padrão" aria-label="Valor próprio"')}
        <button type="button" class="bt bt-x" data-a="delFeriado" data-i="${i}" aria-label="Remover">×</button></div>`).join('')}</div>
      <div class="acoes">
        <button type="button" class="bt bt-liso" data-a="addFeriado">+ Feriado (ex.: municipal)</button>
        <select id="anoFer" aria-label="Ano">${[0, 1, 2].map((n) => `<option>${ano + n}</option>`).join('')}</select>
        <button type="button" class="bt bt-liso" data-a="gerarFeriados">Adicionar feriados nacionais do ano</button>
        ${passados ? `<button type="button" class="bt bt-liso" data-a="limparFeriados">Apagar ${passados} já passados</button>` : ''}
      </div>
    </section>

    <section class="bloco"><h2>Períodos especiais</h2>
      <p class="dica">Temporadas e datas com preço próprio (Réveillon, Carnaval, férias de julho…). Têm prioridade sobre feriados e dias da semana.</p>
      <div class="tabela">${P.periodos.map((p, i) => `<div class="linha l-per">
        <label>Nome<input type="text" data-k="precos.periodos.${i}.nome" value="${esc(p.nome)}" placeholder="Ex.: Réveillon"></label>
        <label>De<input type="date" data-k="precos.periodos.${i}.inicio" value="${esc(p.inicio)}"></label>
        <label>Até<input type="date" data-k="precos.periodos.${i}.fim" value="${esc(p.fim)}"></label>
        <label>Diária (R$)${campoNum(`precos.periodos.${i}.preco`, p.preco)}</label>
        <label>Mín. ${un}<input type="number" min="1" step="1" data-tipo="num" data-k="precos.periodos.${i}.minNoites" value="${p.minNoites || 1}"></label>
        <button type="button" class="bt bt-x" data-a="delPeriodo" data-i="${i}" aria-label="Remover">×</button></div>`).join('')}</div>
      <div class="acoes"><button type="button" class="bt bt-liso" data-a="addPeriodo">+ Período especial</button></div>
    </section>

    <section class="bloco"><h2>Conferir e ajustar por data</h2>
      <p class="dica">O calendário mostra o preço final de cada ${porDia ? 'dia' : 'noite'}. Toque em um dia para definir um preço só para aquela data.</p>
      ${calendario()}
      ${datas.length ? `<ul class="fichas">${datas.map((d) => `<li>${C.brData(d)} · ${C.moeda(P.datas[d])}
        <button type="button" data-a="delData" data-d="${d}" aria-label="Remover preço de ${C.brData(d)}">×</button></li>`).join('')}</ul>` : ''}
    </section>`;
  }
  function abrirData(d) {
    dataSel = d;
    const p = C.precoNoite(D, d);
    $('#dTitulo').textContent = C.dataLonga(d);
    $('#dAtual').textContent = `Preço atual: ${p.valor > 0 ? C.moeda(p.valor) : 'sob consulta'} (${p.rotulo}).`;
    $('#dValor').value = D.precos.datas[d] != null ? D.precos.datas[d] : '';
    $('#dLimpar').hidden = D.precos.datas[d] == null;
    $('#dlgData').showModal();
  }
  $('#dCancelar').onclick = () => $('#dlgData').close();
  $('#dLimpar').onclick = () => { delete D.precos.datas[dataSel]; marcar(); $('#dlgData').close(); desenhar(); };
  $('#fData').addEventListener('submit', (e) => {
    e.preventDefault();
    D.precos.datas[dataSel] = Number($('#dValor').value);
    marcar(); $('#dlgData').close(); desenhar();
  });

  /* ---------- Fotos ---------- */
  const srcFoto = (f) => f.arquivo;
  function vFotos() {
    return `<div class="cab"><h1>Fotos</h1>
      <label class="bt bt-pri">+ Enviar fotos<input type="file" id="envio" accept="image/*" multiple hidden></label></div>
      <p class="dica">A primeira foto é a capa do site. As fotos são reduzidas automaticamente antes do envio.</p>
      <p class="dica" id="progresso"></p>
      ${D.fotos.length ? `<ul class="fotos">${D.fotos.map((f, i) => `<li>
        <img src="${esc(srcFoto(f))}" alt="" loading="lazy">${i === 0 ? '<span class="selo capa">Capa</span>' : ''}
        <input type="text" data-k="fotos.${i}.legenda" value="${esc(f.legenda)}" placeholder="Legenda (ex.: Piscina)" aria-label="Legenda">
        <div class="acoes">
          <button type="button" class="bt bt-liso" data-a="moverFoto" data-i="${i}" data-n="-1" ${i === 0 ? 'disabled' : ''} aria-label="Mover para antes">←</button>
          <button type="button" class="bt bt-liso" data-a="moverFoto" data-i="${i}" data-n="1" ${i === D.fotos.length - 1 ? 'disabled' : ''} aria-label="Mover para depois">→</button>
          <span class="esp"></span>
          <button type="button" class="bt bt-perigo" data-a="delFoto" data-i="${i}">Excluir</button></div></li>`).join('')}</ul>`
        : '<p class="vazio">Nenhuma foto ainda. Envie as fotos da piscina, hidromassagem, quartos, churrasqueira e área externa.</p>'}`;
  }
  async function reduzir(arquivo) {
    const img = await createImageBitmap(arquivo);
    const esc2 = Math.min(1, 1600 / Math.max(img.width, img.height));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.width * esc2); cv.height = Math.round(img.height * esc2);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.82);
  }
  async function enviarFotos(arquivos) {
    const lista = [...arquivos];
    if (!lista.length) return;
    const prog = (t) => { const p = $('#progresso'); if (p) p.textContent = t; };
    let ok = 0;
    try {
      for (let i = 0; i < lista.length; i++) {
        prog(`Enviando foto ${i + 1} de ${lista.length}…`);
        let url;
        try { url = await reduzir(lista[i]); } catch (e) { toast(`Não foi possível ler "${lista[i].name}".`, true); continue; }
        const { arquivo } = await api('foto', { method: 'POST', body: { imagem: url } });
        D.fotos.push({ arquivo, legenda: '' });
        ok++;
      }
      if (ok) { await salvar('Atualiza fotos'); toast(`${ok} foto${ok > 1 ? 's enviadas' : ' enviada'}.`); }
    } catch (e) {
      toast(e.message, true);
      if (ok) marcar();
    }
    desenhar();
  }
  async function excluirFoto(i) {
    const f = D.fotos[i];
    if (!confirm('Excluir esta foto do site?')) return;
    try {
      const m = /^api\/foto\?id=([\w-]+)$/.exec(f.arquivo);
      if (m) await api('foto?id=' + m[1], { method: 'DELETE' }); // fotos antigas em fotos/ ficam no repositório
      D.fotos.splice(i, 1);
      await salvar('Atualiza fotos');
      toast('Foto excluída.');
    } catch (e) { toast(e.message, true); }
    desenhar();
  }

  /* ---------- Site ---------- */
  function vSite() {
    const S = D.site;
    const txt = (k, rot, extra) => `<label>${rot}<input type="text" data-k="site.${k}" value="${esc(S[k])}" ${extra || ''}></label>`;
    return `<div class="cab"><h1>Site</h1></div>
    <section class="bloco"><h2>Apresentação</h2>
      ${txt('nome', 'Nome do sítio')}
      ${txt('slogan', 'Frase de destaque')}
      <label>Descrição<textarea rows="5" data-k="site.descricao">${esc(S.descricao)}</textarea></label>
    </section>
    <section class="bloco"><h2>Contato e localização</h2>
      <div class="g2">
        ${txt('whatsapp', 'WhatsApp para reservas (com DDD)', 'inputmode="tel" placeholder="31 9XXXX-XXXX"')}
        ${txt('cidade', 'Cidade')}
      </div>
      ${txt('endereco', 'Endereço ou ponto de referência (aparece escrito no site)', 'placeholder="Ex.: Rua Capim Branco, 125 – Bairro"')}
      ${txt('mapa', 'Localização exata no mapa (coordenadas ou link do Google Maps)', 'placeholder="Ex.: -19.5571, -44.0812"')}
      <details class="dica"><summary>Como pegar a localização exata</summary>
        <ol>
          <li>Abra o <a href="https://www.google.com/maps" target="_blank" rel="noopener">Google Maps</a> e ache o sítio.</li>
          <li><b>No computador:</b> clique com o botão direito em cima do sítio e clique nos números que aparecem (ex.: -19.55, -44.08). Eles são copiados.</li>
          <li><b>No celular:</b> toque e segure em cima do sítio até aparecer o alfinete; os números aparecem na busca. Toque neles para copiar.</li>
          <li>Cole aqui. Também vale colar o link do navegador (o que tem <code>@-19.5...</code>).</li>
        </ol></details>
      <p class="dica" id="mapaAviso"></p>
      <iframe class="mapa-prev" id="mapaPrev" title="Prévia do mapa" loading="lazy" referrerpolicy="no-referrer"></iframe>
      <p class="dica">Sem WhatsApp cadastrado, o botão de pedir reserva não aparece no site.</p>
    </section>
    <section class="bloco"><h2>Estadia</h2>
      <div class="g4">
        ${txt('capacidade', 'Capacidade', 'placeholder="Ex.: até 15 pessoas"')}
        ${txt('checkin', 'Entrada', 'placeholder="Ex.: a partir das 9h"')}
        ${txt('checkout', 'Saída', 'placeholder="Ex.: até as 18h"')}
      </div>
      <label>Regras e informações (uma por linha)
        <textarea rows="5" data-tipo="linhas" data-k="site.regras" placeholder="Ex.: Não é permitido som alto após as 22h">${esc(S.regras.join('\n'))}</textarea></label>
    </section>
    <section class="bloco"><h2>Comodidades</h2>
      <div class="tabela">${S.comodidades.map((c, i) => `<div class="linha l-com">
        <input type="text" class="emoji" data-k="site.comodidades.${i}.icone" value="${esc(c.icone)}" aria-label="Ícone (emoji)">
        <input type="text" data-k="site.comodidades.${i}.nome" value="${esc(c.nome)}" placeholder="Nome" aria-label="Nome">
        <input type="text" data-k="site.comodidades.${i}.detalhe" value="${esc(c.detalhe)}" placeholder="Detalhe (opcional)" aria-label="Detalhe">
        <button type="button" class="bt bt-x" data-a="moverComod" data-i="${i}" data-n="-1" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button>
        <button type="button" class="bt bt-x" data-a="moverComod" data-i="${i}" data-n="1" ${i === S.comodidades.length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>
        <button type="button" class="bt bt-x" data-a="delComod" data-i="${i}" aria-label="Remover">×</button></div>`).join('')}</div>
      <div class="acoes"><button type="button" class="bt bt-liso" data-a="addComod">+ Comodidade</button></div>
    </section>`;
  }
})();
