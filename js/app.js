/* ============================================================
   Site do clã Valkiria: telas, painel do líder, sons e configurações.
   Os dados vêm de js/dados.js, que conversa com o Supabase.
   ============================================================ */
(() => {
'use strict';

/* ---------- Configuração e conexão ---------- */
const CFG = window.VALKIRIA_CONFIG || {};
const D = window.ValkDados;
const TAG = CFG.TAG || 'VALK';
const SERVER = CFG.SERVER || 'bawmc.net';
const configurado = !!(CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && CFG.MEMBER_EMAIL)
  && !CFG.SUPABASE_URL.includes('SEU-PROJETO') && !CFG.SUPABASE_ANON_KEY.startsWith('COLE-AQUI');
const sb = configurado && window.supabase && window.supabase.createClient
  ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
      auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}
    })
  : null;
const RANK = D.RANK, CATS = D.CATS;

const st = {
  phase: 'loading',            // loading | gate | ready
  access: null,                // 'lider' | 'membro' | null
  leader: false,
  journalist: false, journalistPanel: false,
  canManagePhotos: false,
  members: [], news: [], discord: '', recruitments: [], roles: [], allies: [], alliedMembers: [], recruitmentEnabled: true,
  live: false, err: '',
  tab: ['anuncios', 'recrutamento'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'membros',
  panel: false, q: '', cat: 'Todos',
  animKey: '', channel: null, poll: 0, pending: false
};

/* ---------- Utilidades de tela (sem innerHTML: tudo entra como texto) ---------- */
const $ = s => document.querySelector(s);
const ATTRS = /^(class|id|type|role|href|src|alt|hidden|placeholder|value|maxlength|inputmode|rows|aria-[a-z]+|title|rel|target|autocomplete|accept|multiple|loading|disabled|tabindex|checked|required|for)$/;
function el(tag, attrs, ...kids) {
  const n = document.createElement(tag);
  for (const k in (attrs || {})) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k.startsWith('on')) { if (typeof v === 'function') n.addEventListener(k.slice(2), v); }
    else if (ATTRS.test(k)) n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}
const ico = nome => el('span', {class: nome === 'disc' ? 'ico i-disc' : 'ico', 'aria-hidden': 'true'});
const logoEl = () => el('span', {class: 'logo', 'aria-hidden': 'true', onclick: secretTap});
const emptyBox = texto => el('p', {class: 'empty'}, texto);
function select(opcoes, valor, rotulo) {
  const s = el('select', {'aria-label': rotulo}, ...opcoes.map(o => el('option', {value: o}, o)));
  s.value = valor;
  return s;
}
function avatar(nick, photoPath) {
  const a = el('span', {class: 'av', 'aria-hidden': 'true'});
  const skinUrl = 'https://mc-heads.net/avatar/' + encodeURIComponent(nick) + '/100';
  const urls = [
    ...(photoPath ? [D.urlFotoPublica(sb, photoPath)] : []),
    skinUrl,
    'assets/avatar-padrao.webp'
  ].filter(Boolean);
  const img = el('img', {src: urls[0], alt: '', loading: 'lazy', decoding: 'async'});
  let tentativa = 0;
  img.addEventListener('error', () => {
    tentativa += 1;
    if (tentativa < urls.length) img.src = urls[tentativa];
    else img.remove();
  });
  a.append(img);
  a.style.setProperty('--h', [...nick].reduce((s, c) => s + c.charCodeAt(0), 0) % 360);
  return a;
}
function confirmBtn(rotulo, fn) {
  let armado = false, t = 0;
  const b = el('button', {class: 'ghost danger', type: 'button'}, rotulo);
  b.addEventListener('click', () => {
    if (!armado) {
      armado = true; b.textContent = 'Confirmar';
      clearTimeout(t); t = setTimeout(() => { armado = false; b.textContent = rotulo; }, 3000);
      return;
    }
    clearTimeout(t); armado = false; fn();
  });
  return b;
}
const fmt = iso => new Date(iso + 'T12:00:00').toLocaleDateString('pt-BR');
const sortMembers = a => [...a].sort((x, y) => (RANK.indexOf(x.role) - RANK.indexOf(y.role)) || x.nick.localeCompare(y.nick, 'pt-BR'));

// Ordenação independente para os integrantes dos clãs aliados.
// Normaliza acentos, espaços e maiúsculas para reconhecer os cargos do Supabase.
const sortAlliedMembers = members => {
  const prioridade = ['lider', 'vice-lider', 'oficial', 'membro', 'recruta'];
  const normalizar = cargo => String(cargo || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, '-');

  return [...members].sort((a, b) => {
    const cargoA = normalizar(a.role);
    const cargoB = normalizar(b.role);
    const indiceA = prioridade.indexOf(cargoA);
    const indiceB = prioridade.indexOf(cargoB);
    const ordemA = indiceA === -1 ? prioridade.length : indiceA;
    const ordemB = indiceB === -1 ? prioridade.length : indiceB;

    return ordemA - ordemB ||
      cargoA.localeCompare(cargoB, 'pt-BR') ||
      String(a.nick || '').localeCompare(String(b.nick || ''), 'pt-BR');
  });
};

const sortNews = a => [...a].sort((x, y) => (Number(y.pinned) - Number(x.pinned)) || (y.created - x.created));

/* ---------- Preferências neste navegador e sons (gerados pelo navegador, sem arquivos) ---------- */
const store = {
  get(k) { try { return localStorage.getItem('valk:' + k); } catch (e) { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem('valk:' + k); else localStorage.setItem('valk:' + k, v); } catch (e) {} }
};
const sndOn = () => store.get('snd') !== '0';
const fx = n => window.ValkFX && window.ValkFX.tocar(n);
const SFX = {tap: () => fx('click'), ok: () => fx('ok'), err: () => fx('err'), open: () => fx('abrir')};
function applyPrefs() {
  const d = document.documentElement;
  d.dataset.big = store.get('big') === '1' ? '1' : '0';
  if (store.get('motion') === '1') d.dataset.motion = 'reduce';
  else delete d.dataset.motion;
}

/* ---------- Avisos, janelas e imagens ---------- */
let toastT = 0;
function toast(msg, tipo) {
  const t = $('#toast');
  t.textContent = msg;
  t.dataset.kind = tipo || '';
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 4200);
  if (tipo === 'err') SFX.err(); else if (tipo === 'ok') SFX.ok();
}
function openModal(node) {
  const m = $('#modal');
  m.replaceChildren(node);
  m.hidden = false;
  const f = node.querySelector('button, input, a[href]');
  if (f) f.focus();
}
function closeModal() {
  const m = $('#modal');
  m.hidden = true;
  m.replaceChildren();
}
function lightbox(src, legenda) {
  openModal(el('div', {class: 'sheet lb', role: 'dialog', 'aria-modal': 'true', 'aria-label': legenda || 'Imagem do anúncio'},
    el('img', {src, alt: legenda || 'Imagem do anúncio'}),
    legenda ? el('p', {class: 'sub'}, legenda) : null,
    el('div', {class: 'row'}, el('button', {class: 'ghost', type: 'button', onclick: closeModal}, 'Fechar'))));
}
function openSettings() {
  const alterna = (rotulo, get, set) => el('label', {class: 'switch'},
    el('span', {}, rotulo),
    el('input', {type: 'checkbox', role: 'switch', checked: get() ? true : null, 'aria-label': rotulo,
      onchange: e => set(e.target.checked)}),
    el('span', {class: 'knob', 'aria-hidden': 'true'}));
  openModal(el('div', {class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'set-t'},
    el('h2', {id: 'set-t'}, 'Configurações'),
    el('p', {class: 'sub'}, 'Estas preferências ficam salvas só neste navegador.'),
    alterna('Sons', () => sndOn(), v => { store.set('snd', v ? null : '0'); if (v) SFX.ok(); }),
    alterna('Texto maior', () => store.get('big') === '1', v => { store.set('big', v ? '1' : '0'); applyPrefs(); }),
    alterna('Reduzir animações', () => store.get('motion') === '1', v => { store.set('motion', v ? '1' : '0'); applyPrefs(); }),
    el('h3', {}, 'Servidor'),
    el('div', {class: 'row'},
      el('button', {class: 'pri', type: 'button', onclick: copiarIp}, 'Copiar IP · ' + SERVER),
      st.discord ? el('a', {class: 'btn ghost', href: st.discord, target: '_blank', rel: 'noopener noreferrer'}, ico('disc'), 'Discord') : null),
    el('h3', {}, 'Conta'),
    el('div', {class: 'row'},
      el('button', {class: 'ghost', type: 'button', onclick: () => SFX.ok()}, 'Testar som'),
      el('button', {class: 'ghost danger', type: 'button', onclick: sair}, 'Sair deste navegador')),
    el('div', {class: 'row end'}, el('button', {class: 'ghost', type: 'button', onclick: closeModal}, 'Fechar'))));
}
async function copiarIp() {
  try { await navigator.clipboard.writeText(SERVER); toast('IP ' + SERVER + ' copiado!', 'ok'); }
  catch (e) { toast('IP do servidor: ' + SERVER, 'ok'); }
}
function shrink(arquivo, W, H) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png|webp|gif)$/.test(arquivo.type) || arquivo.size > 15 * 1024 * 1024) return reject(new Error('arquivo'));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('leitura'));
    fr.onload = () => {
      const im = new Image();
      im.onerror = () => reject(new Error('imagem'));
      im.onload = () => {
        // Limita dimensões/pixels para evitar imagens-decompressão gigantes (DoS no navegador).
        if (!Number.isFinite(im.naturalWidth) || !Number.isFinite(im.naturalHeight) ||
            im.naturalWidth < 1 || im.naturalHeight < 1 ||
            im.naturalWidth > 8000 || im.naturalHeight > 8000 ||
            im.naturalWidth * im.naturalHeight > 40000000) {
          return reject(new Error('dimensoes'));
        }
        const fixo = !!H;
        const w = fixo ? W : Math.min(W, im.width);
        const h = fixo ? H : Math.round(im.height * w / im.width);
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const x = c.getContext('2d');
        x.fillStyle = '#fff';
        x.fillRect(0, 0, w, h);
        const k = fixo ? Math.max(w / im.width, h / im.height) : w / im.width;
        const dw = im.width * k, dh = im.height * k;
        x.imageSmoothingQuality = 'high';
        x.drawImage(im, (w - dw) / 2, (h - dh) / 2, dw, dh);
        c.toBlob(b => {
          if (!b) return reject(new Error('blob'));
          resolve({blob: b, url: c.toDataURL('image/jpeg', 0.86), w, h});
        }, 'image/jpeg', 0.86);
      };
      im.src = fr.result;
    };
    fr.readAsDataURL(arquivo);
  });
}

/* ---------- Entrada, carga de dados e tempo real ---------- */
async function entrar(acesso) {
  st.access = acesso;
  try { st.accessUserId = (await sb.auth.getUser()).data.user.id; } catch(e) { st.accessUserId = null; }
  st.leader = acesso === 'lider';
  st.journalist = acesso === 'jornalista';
  st.canManagePhotos = ['lider', 'sublider'].includes(acesso);
  st.phase = 'loading';
  render();
  await carregar();
  if (st.leader) await carregarCandidaturas();
  st.phase = 'ready';
  iniciarTempoReal();
  render();
}
async function carregar() {
  try {
    const d = await D.carregarTudo(sb);
    Object.assign(st, {members: d.members, news: d.news, discord: d.discord, roles:d.roles||[], allies:d.allies||[], alliedMembers:d.alliedMembers||[], recruitmentEnabled:d.recruitmentEnabled!==false, err: ''});
  } catch (e) {
    st.err = D.mensagemErro(e);
  }
}
async function carregarCandidaturas() {
  try { st.recruitments = await D.listarCandidaturas(sb); }
  catch (e) { st.recruitmentError = e.message || 'Não foi possível carregar as candidaturas.'; }
}
function iniciarTempoReal() {
  pararTempoReal();
  st.channel = sb.channel('valkiria-site')
    .on('postgres_changes', {event: '*', schema: 'public', table: 'members'}, agendarCarga)
    .on('postgres_changes', {event: '*', schema: 'public', table: 'news'}, agendarCarga)
    .on('postgres_changes', {event: '*', schema: 'public', table: 'site_config'}, agendarCarga)
    .subscribe(status => { st.live = status === 'SUBSCRIBED'; scheduleRender(); });
  st.poll = setInterval(() => { if (!document.hidden) agendarCarga(); }, 60000);
}
function pararTempoReal() {
  if (st.channel) { try { sb.removeChannel(st.channel); } catch (e) { /* ignora */ } st.channel = null; }
  if (st.poll) { clearInterval(st.poll); st.poll = 0; }
  st.live = false;
}
let cargaT = 0;
function agendarCarga() {
  clearTimeout(cargaT);
  cargaT = setTimeout(async () => { await carregar(); scheduleRender(); }, 300);
}
async function sair() {
  pararTempoReal();
  try { await sb.auth.signOut(); } catch (e) { /* sem rede: a sessão local é apagada mesmo assim */ }
  Object.assign(st, {access: null, leader: false, journalist: false, journalistPanel: false, canManagePhotos: false, panel: false, members: [], news: [], phase: 'ready'});
  closeModal();
  render();
  toast('Você saiu deste navegador.', 'ok');
}

/* ---------- Login do líder (fica escondido: 5 toques rápidos no emblema ou na logo) ---------- */
function openLeaderLogin() {
  const email = el('input', {type: 'email', autocomplete: 'username', placeholder: 'E-mail do líder', maxlength: 120, 'aria-label': 'E-mail do líder'});
  const senha = el('input', {type: 'password', autocomplete: 'current-password', placeholder: 'Senha', maxlength: 64, 'aria-label': 'Senha do líder'});
  const erro = el('p', {class: 'err', role: 'alert'});
  const botao = el('button', {class: 'pri', type: 'submit'}, 'Entrar');
  const form = el('form', {class: 'form', onsubmit: async e => {
    e.preventDefault();
    botao.disabled = true; erro.textContent = '';
    try {
      const {error} = await sb.auth.signInWithPassword({email: email.value.trim(), password: senha.value});
      if (error) throw new Error('E-mail ou senha incorretos.');
      const acesso = await D.meuAcesso(sb);
      if (!['lider', 'sublider'].includes(acesso)) { await sb.auth.signOut(); throw new Error('Esta conta não tem permissão de liderança.'); }
      closeModal();
      st.panel = acesso === 'lider';
      SFX.open();
      await entrar(acesso);
    } catch (x) {
      erro.textContent = x.message || 'Não foi possível entrar.';
      SFX.err();
    } finally {
      botao.disabled = false;
    }
  }},
    el('label', {}, 'E-mail', email),
    el('label', {}, 'Senha', senha),
    erro,
    el('div', {class: 'row end'}, el('button', {class: 'ghost', type: 'button', onclick: closeModal}, 'Cancelar'), botao));
  openModal(el('div', {class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'll-t'},
    el('h2', {id: 'll-t'}, 'Acesso do líder'), form));
}
async function openDiscordLogin() {
  if (!sb) return toast('O site ainda não está conectado ao Supabase.', 'err');
  try {
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'discord',
      options: { redirectTo: location.origin + location.pathname, scopes: 'identify' }
    });
    if (error) throw error;
  } catch (error) {
    toast('Não foi possível iniciar o login com Discord. Verifique se o provedor Discord está habilitado no Supabase.', 'err');
  }
}

function openDiscordAdminPassword() {
  const senha = el('input', {type:'password', autocomplete:'current-password', placeholder:'Senha de acesso administrativo', maxlength:64, required:true, 'aria-label':'Senha administrativa'});
  const erro = el('p', {class:'err', role:'alert'});
  const botao = el('button', {class:'pri', type:'submit'}, 'Confirmar e abrir painel');
  const form = el('form', {class:'form', onsubmit:async e=>{
    e.preventDefault(); botao.disabled=true; erro.textContent='';
    try {
      const valid = await D.validarSenhaSite(sb, senha.value);
      if (!valid) throw new Error('Senha incorreta ou temporariamente bloqueada.');
      closeModal();
      st.panel = true;
      await entrar('lider');
      render();
      toast('Identidade Discord e senha confirmadas. Acesso administrativo liberado.', 'ok');
    } catch (error) {
      erro.textContent = error.message || 'Não foi possível validar a senha.';
      SFX.err();
    } finally { botao.disabled=false; }
  }},
    el('label', {}, 'Senha de segurança', senha), erro,
    el('p', {class:'hint'}, 'Sua conta possui um cargo com permissão de Administrador no Discord. Para proteger o painel, confirme também a senha de acesso do site.'),
    el('div', {class:'row end'}, el('button',{class:'ghost',type:'button',onclick:async()=>{closeModal();await sair();}},'Cancelar e sair'), botao));
  openModal(el('div',{class:'sheet',role:'dialog','aria-modal':'true','aria-labelledby':'discord-admin-title'},
    el('h2',{id:'discord-admin-title'},'Verificação administrativa'),
    el('p',{class:'sub'},'A autenticação pelo Discord foi confirmada.'), form));
}

async function processDiscordSession(session) {
  const provider = session?.user?.app_metadata?.provider;
  if (provider !== 'discord') return false;
  try {
    const { data, error } = await sb.functions.invoke('discord-site-auth');
    if (error) {
      let message = 'Não foi possível verificar sua conta Discord.';
      try { const body = await error.context?.json?.(); if (body?.error) message = body.error; } catch (_) {}
      throw new Error(data?.error || message);
    }
    if (data?.is_admin) {
      openDiscordAdminPassword();
    } else if (data?.is_journalist) {
      closeModal();
      await entrar('jornalista');
      st.journalistPanel = true;
      render();
      toast('Cargo Jornalista confirmado no Discord. Bem-vindo à redação!', 'ok');
    } else {
      await entrar('membro');
      toast('Conta Discord vinculada à VALKIRIA. Bem-vindo, ' + (data?.nick || 'membro') + '!', 'ok');
    }
    return true;
  } catch (error) {
    await sb.auth.signOut();
    st.phase='ready';
    await carregar();
    iniciarTempoReal();
    render();
    toast(error.message || 'Não foi possível confirmar o vínculo Discord.', 'err');
    return true;
  }
}

function journalistView() {
  const title = el('input', {maxlength:80, required:true, placeholder:'Título da notícia'});
  const category = select(CATS, 'Aviso', 'Categoria da notícia');
  const body = el('textarea', {rows:8, maxlength:3000, required:true, placeholder:'Escreva a notícia...'});
  const draft = {banner:null, imgs:[]};
  const bannerInput = el('input', {type:'file', accept:'image/jpeg,image/png,image/webp,image/gif', 'aria-label':'Banner da notícia'});
  const bannerPreview = el('img', {class:'banner', alt:'Prévia do banner', hidden:true});
  const imageInput = el('input', {type:'file', accept:'image/jpeg,image/png,image/webp,image/gif', multiple:true, class:'sr', tabindex:'-1', 'aria-hidden':'true'});
  const imageList = el('div', {class:'imgs'});
  const status = el('p', {class:'hint', role:'status'});
  const send = el('button', {class:'pri', type:'submit'}, 'Publicar notícia');

  bannerInput.addEventListener('change', async () => {
    const file = bannerInput.files && bannerInput.files[0];
    draft.banner = null; bannerPreview.hidden = true;
    if (!file) return;
    try {
      draft.banner = await shrink(file, 1200, 300);
      bannerPreview.src = draft.banner.url; bannerPreview.hidden = false;
    } catch (x) { toast('Imagem inválida ou muito grande. Use JPG, PNG, WebP ou GIF de até 15 MB e no máximo 40 megapixels.', 'err'); }
  });
  imageInput.addEventListener('change', async () => {
    for (const file of [...imageInput.files]) {
      if (draft.imgs.length >= 3) { toast('Máximo de 3 imagens por notícia.', 'err'); break; }
      try {
        const pic = await shrink(file, 720);
        draft.imgs.push({blob:pic.blob, url:pic.url, cap:'', pos:draft.imgs.length ? 1 : 0});
      } catch (x) { toast('Não foi possível processar ' + D.linha(file.name, 40) + '.', 'err'); }
    }
    imageInput.value = '';
    drawImgs(imageList, draft.imgs);
  });

  const form = el('form', {class:'card form journalist-editor', onsubmit:async e => {
    e.preventDefault(); send.disabled=true; status.textContent='Publicando...';
    try {
      await D.publicarAnuncio(sb, {title:title.value, category:category.value, body:body.value, pinned:false, banner:draft.banner, imgs:draft.imgs, journalist:true});
      form.reset(); draft.banner=null; draft.imgs=[]; bannerPreview.hidden=true; bannerPreview.removeAttribute('src'); drawImgs(imageList, draft.imgs);
      status.textContent='Notícia publicada com sucesso.'; toast('Notícia publicada!','ok');
      await carregar(); render();
    } catch(x) { status.textContent=D.mensagemErro(x); toast(status.textContent,'err'); }
    finally { send.disabled=false; }
  }},
    el('h3',{},'Nova notícia'),
    el('label',{},'Título',title),
    el('label',{},'Categoria',category),
    el('label',{},'Banner da notícia (1200 × 300 px)',bannerInput), bannerPreview,
    el('label',{},'Conteúdo',body),
    el('h3',{},'Fotos da notícia'),
    el('p',{class:'hint'},'Adicione até 3 imagens ao conteúdo. Você pode incluir legenda e escolher a posição de cada uma.'),
    imageList,
    el('div',{class:'row'},el('button',{class:'ghost',type:'button',onclick:()=>imageInput.click()},'Adicionar fotos'),imageInput),
    send, status);
  const mine = st.news.filter(n => n.author_id === st.accessUserId);
  const posts = mine.length ? mine.map(n => el('article',{class:'mrow'},
    el('div',{class:'mtxt'},el('strong',{},n.title),el('small',{},n.category+' · '+fmt(n.published_on)))))
    : [emptyBox('Você ainda não publicou notícias.')];
  return el('div',{class:'journalist-panel'},
    el('header',{class:'leader-hero'},
      el('div',{},el('span',{class:'leader-kicker'},'REDAÇÃO · VALKIRIA'),el('h2',{},'Painel do jornalista'),el('p',{class:'sub'},'Crie notícias com banner e fotos para manter a comunidade informada.')),
      el('div',{class:'row'},el('button',{class:'ghost',type:'button',onclick:()=>{st.journalistPanel=false;render();}},'Voltar ao site'),el('button',{class:'ghost danger',type:'button',onclick:sair},'Sair'))),
    el('section',{class:'sec'},form),
    el('section',{class:'sec'},el('div',{class:'sec-h'},el('h2',{},'Suas publicações')),
      el('p',{class:'hint'},'As notícias publicadas aparecem automaticamente na aba Anúncios.'),el('div',{class:'mlist'},...posts)));
}
let taps = 0, tapT = 0;
function secretTap() {
  clearTimeout(tapT);
  tapT = setTimeout(() => { taps = 0; }, 2000);
  taps += 1;
  if (taps < 5) return;
  taps = 0; clearTimeout(tapT);
  if (st.leader && st.phase === 'ready') {
    st.panel = true;
    SFX.open();
    render();
    return;
  }
  openLeaderLogin();
}

/* ---------- Gravações: depois de cada uma, recarrega e redesenha ---------- */
async function doWrite(fn, okMsg) {
  try { await fn(); }
  catch (e) { toast(D.mensagemErro(e), 'err'); return; }
  toast(okMsg, 'ok');
  await carregar();
  render();
}

/* ---------- Renderização ---------- */
function isTyping() {
  const a = document.activeElement;
  return !!a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !!a.closest('#root');
}
function scheduleRender() {
  if (isTyping()) st.pending = true;
  else render();
}
setInterval(() => { if (st.pending && !isTyping()) { st.pending = false; render(); } }, 1200);

function render() {
  const root = $('#root');
  if (!sb) return root.replaceChildren(setupView());
  if (st.phase === 'loading') return root.replaceChildren(loadingView());
  if (st.phase === 'gate') return root.replaceChildren(gateView());
  root.replaceChildren(shell());
}
function setupView() {
  const msg = !window.supabase
    ? 'Não foi possível carregar a biblioteca do Supabase. Verifique a conexão com a internet e recarregue a página.'
    : 'Falta configurar o arquivo js/config.js com a URL e a chave anon do seu projeto Supabase. Veja o README.';
  return el('main', {class: 'gate', id: 'main'}, logoEl(), el('h1', {}, 'Valkiria'), el('p', {class: 'tag'}, TAG),
    el('div', {class: 'notice', role: 'alert'}, el('h3', {}, 'Site ainda não conectado'), el('p', {class: 'sub'}, msg)));
}
function loadingView() {
  return el('main', {class: 'wrap', 'aria-busy': 'true'}, el('div', {class: 'skel big'}), el('div', {class: 'skel'}), el('div', {class: 'skel'}));
}
function gateView() { return shell(); }
function heroPublic() {
  return el('section', {class: 'hero'}, el('span', {class: 'fly', 'aria-hidden': 'true'}),
    el('p', {class: 'eyebrow'}, 'Clã ' + TAG + ' · ' + SERVER),
    el('h1', {}, 'Faça parte da Valkiria'),
    el('p', {class: 'hero-p'}, 'Quer entrar para o clã? Envie sua candidatura e aguarde a avaliação da liderança.'),
    el('div', {class: 'hero-act'}, el('button', {class: 'pri', type: 'button', onclick: copiarIp}, 'Copiar IP · ' + SERVER)));
}

function shell() {
  const showPanel = st.panel && st.leader;
  const showJournalist = st.journalistPanel && st.journalist;
  const key = showPanel ? 'painel' : showJournalist ? 'painel-jornalista' : st.tab;
  const anim = key !== st.animKey ? ' rise' : '';
  st.animKey = key;
  const navBtn = (k, rotulo) => el('button', {type: 'button',
    'aria-current': (!showPanel && st.tab === k) ? 'page' : null, onclick: () => go(k)}, rotulo);
  const head = el('header', {class: 'top'},
    el('div', {class: 'top-in'},
      el('div', {class: 'brand'},
        el('span', {class: 'emblem', 'aria-hidden': 'true', onclick: secretTap}),
        el('div', {class: 'brand-t'}, el('strong', {}, 'VALKIRIA'), el('span', {class: 'tag'}, TAG))),
      el('nav', {class: 'nav', 'aria-label': 'Seções'}, navBtn('membros', 'Membros'), navBtn('aliados', 'Aliados'), navBtn('anuncios', 'Anúncios'), navBtn('recrutamento', 'Recrutamento')),
      el('button', {class: 'ib', type: 'button', 'aria-label': 'Configurações', title: 'Configurações', onclick: openSettings}, ico('gear'))));
  const corpo = showPanel ? leaderView() : showJournalist ? journalistView() : (st.tab === 'aliados' ? alliesView() : st.tab === 'anuncios' ? newsView() : st.tab === 'recrutamento' ? recruitmentView() : membersView());
  const journalistButton = st.journalist && !showPanel && !showJournalist
    ? el('button',{class:'journalist-fab',type:'button',onclick:()=>{st.journalistPanel=true;render();}},'Painel jornalista')
    : null;
  return el('div', {}, head,
    el('main', {class: 'wrap', id: 'main', tabindex: '-1'},
      showPanel || showJournalist ? null : hero(), st.err ? notice(st.err) : null, corpo, footer()), showPanel || showJournalist ? null : journalistButton);
}
function hero() {
  const n = st.members.length, m = st.news.length;
  return el('section', {class: 'hero'},
    el('span', {class: 'fly', 'aria-hidden': 'true'}),
    el('p', {class: 'eyebrow'}, 'Clã ' + TAG + ' · ' + SERVER),
    el('h1', {}, 'Bem-vindo à Valkiria'),
    el('p', {class: 'hero-p'}, 'Fique de olho nos avisos, eventos e guerras, e conheça quem luta ao seu lado.'),
    el('div', {class: 'hero-act'},
      el('button', {class: 'pri', type: 'button', onclick: copiarIp}, 'Copiar IP · ' + SERVER),
      !st.access ? el('button', {class: 'pri discord-login-btn discord-login-hero', type: 'button', onclick: openDiscordLogin}, 'Entrar com Discord') : null,
      st.discord ? el('a', {class: 'btn ghost', href: st.discord, target: '_blank', rel: 'noopener noreferrer'}, ico('disc'), 'Entrar no Discord') : null),
    el('div', {class: 'stats'},
      el('span', {}, n + (n === 1 ? ' membro' : ' membros')),
      el('span', {}, m + (m === 1 ? ' anúncio' : ' anúncios'))));
}
function notice(msg) {
  return el('div', {class: 'notice', role: 'status'}, el('p', {}, msg));
}
function go(tab) {
  st.tab = tab; st.panel = false; st.journalistPanel = false;
  if (location.hash !== '#' + tab) location.hash = tab;
  render();
}
function onHash() {
  const t = ['anuncios', 'recrutamento','aliados'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'membros';
  if (t !== st.tab || st.panel || st.journalistPanel) { st.tab = t; st.panel = false; st.journalistPanel = false; render(); }
}
function recruitmentView() {
  if (!st.recruitmentEnabled) return el('section',{class:'sec'},el('div',{class:'notice'},el('h2',{},'Recrutamento'),el('p',{},'Infelizmente não estamos recrutando no momento.')));
  const nick = el('input', {maxlength: 16, autocomplete: 'off', placeholder: 'Seu nick no Minecraft', 'aria-label': 'Nick no Minecraft', required: true});
  const discord = el('input', {maxlength: 33, autocomplete: 'off', placeholder: '@seuusuario', 'aria-label': '@ da sua conta Discord', required: true});
  const reason = el('textarea', {rows: 5, maxlength: 700, placeholder: 'Conte um pouco sobre você e por que quer entrar na Valkiria…', 'aria-label': 'Por que deseja entrar', required: true});
  const trap = el('input', {maxlength: 120, tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true'});
  trap.style.position = 'absolute'; trap.style.left = '-10000px';
  const status = el('p', {class: 'hint', role: 'status'});
  const send = el('button', {class: 'pri', type: 'submit'}, 'Enviar candidatura');
  const form = el('form', {class: 'card form', onsubmit: async e => {
    e.preventDefault(); send.disabled = true; status.textContent = 'Enviando candidatura…';
    try {
      const resultado = await D.enviarCandidatura(sb, {nick: nick.value, discord: discord.value, reason: reason.value, website: trap.value});
      form.reset();
      status.textContent = resultado.webhook === false
        ? 'Candidatura registrada, mas a notificação do Discord não foi enviada. Avise a liderança.'
        : 'Candidatura enviada! Entre no Discord da VALKIRIA e aguarde a criação do seu canal privado de recrutamento. A equipe falará com você por lá.';
      toast(resultado.webhook === false ? 'Candidatura salva; webhook indisponível.' : 'Candidatura enviada!', resultado.webhook === false ? 'err' : 'ok');
    } catch (x) {
      const mensagem = x.message || D.mensagemErro(x);
      status.textContent = mensagem;
      if (/não encontrei essa conta|não encontrei esse @|não está no servidor|entre no servidor|não foi encontrado no servidor/i.test(mensagem)) {
        const convite = st.discord || 'https://discord.gg/r98uwttWnf';
        const link = el('a', {class: 'discord-join-link', href: convite, target: '_blank', rel: 'noopener noreferrer'}, ico('disc'), ' Entrar no Discord da VALKIRIA');
        status.append(document.createTextNode(' '), link);
      }
      toast(mensagem, 'err');
    }
    finally { send.disabled = false; }
  }},
    el('h2', {}, 'Formulário de recrutamento'),
    el('p', {class: 'hint'}, 'Preencha os dados corretamente e informe seu @ do Discord (nome de usuário, por exemplo: @usuario — não é o nome de exibição). Sua conta precisa estar dentro do servidor da VALKIRIA para o sistema localizar você e criar seu canal privado. Após enviar, aguarde o contato da equipe por lá. O envio não garante aprovação.'),
    el('label', {}, 'Nick no Minecraft', nick),
    el('label', {}, '@ da sua conta Discord', discord),
    el('label', {}, 'Por que deseja entrar?', reason), trap, send, status);
  return el('section', {class: 'sec'}, form);
}

function membersView() {
  const box = el('div', {class: 'mlist', 'aria-live': 'polite'});
  const busca = el('input', {type: 'search', placeholder: 'Buscar por nick…', maxlength: 40, value: st.q,
    'aria-label': 'Buscar membro', oninput: e => { st.q = D.linha(e.target.value, 40); drawMembers(box); }});
  drawMembers(box);
  const n = st.members.length;
  return el('section', {class: 'sec'},
    el('div', {class: 'sec-h'}, el('h2', {}, 'Membros do clã')),
    el('p', {class: 'sub'}, n + (n === 1 ? ' membro' : ' membros') + ' · ordenados por cargo'),
    el('div', {class: 'sbar'}, busca),
    box);
}
function drawMembers(box) {
  const q = st.q.toLowerCase();
  const lista = sortMembers(st.members).filter(m => !q || m.nick.toLowerCase().includes(q));
  box.replaceChildren(...(lista.length ? lista.map(memberCard)
    : [emptyBox(st.members.length ? 'Nenhum membro encontrado.' : 'Nenhum membro cadastrado ainda.')]));
}
function memberCard(m) {
  const card = el('article', {class: 'mcard'},
    avatar(m.nick, m.photo_path),
    el('div', {class: 'mtxt'},
      el('strong', {}, '[' + TAG + '] ' + m.nick),
      el('small', {}, 'No clã desde ' + fmt(m.since))
    ),
    (() => { const tag=el('span',{class:'role r'+RANK.indexOf(m.role)},m.role); const meta=(st.roles||[]).find(r=>r.name===m.role); if(meta){tag.style.backgroundColor=meta.color;tag.style.color='#fff';tag.dataset.style=meta.style;} return tag; })()
  );

  if (st.canManagePhotos) {
    const input = el('input', {
      type: 'file', accept: 'image/jpeg,image/png,image/webp', hidden: true,
      'aria-label': 'Escolher foto para ' + m.nick
    });
    const button = el('button', {
      class: 'ghost photo-edit', type: 'button',
      onclick: () => input.click()
    }, m.photo_path ? 'Trocar foto' : 'Adicionar foto');

    input.addEventListener('change', async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      button.disabled = true;
      try {
        const imagem = await shrink(file, 512, 512);
        await doWrite(() => D.salvarFotoMembro(sb, m, imagem.blob), 'Foto de ' + m.nick + ' atualizada!');
      } catch (e) {
        toast(e.message === 'arquivo' ? 'Escolha uma imagem JPG, PNG ou WebP de até 15 MB.' : 'Não foi possível processar essa imagem.', 'err');
      } finally {
        button.disabled = false;
        input.value = '';
      }
    });
    card.append(button, input);
  }
  return card;
}
function alliesView(){
 const cards=st.allies.map(c=>{const members=sortAlliedMembers(st.alliedMembers.filter(m=>m.clan_id===c.id));return el('article',{class:'card form ally-card'},el('div',{class:'ally-head'},c.image_path?el('img',{src:D.urlFotoPublica(sb,c.image_path),alt:''}):el('span',{class:'ally-icon'},c.icon||'⚔️'),el('div',{},el('h3',{},c.name),(() => {const t=el('span',{class:'role ally-tag'},'['+c.tag+']');t.style.backgroundColor=c.color;t.style.color='#fff';return t;})())),el('p',{class:'sub'},members.length+' membros'),el('div',{class:'mlist'},...members.map(m=>el('div',{class:'mrow'},avatar(m.nick,m.photo_path),el('div',{class:'mtxt'},el('strong',{},'['+c.tag+'] '+m.nick),el('small',{},m.role)),(() => {const t=el('span',{class:'role ally-tag'},m.role);t.style.backgroundColor=c.color;t.style.color='#fff';return t;})()))));});
 return el('section',{class:'sec'},el('div',{class:'sec-h'},el('h2',{},'Clãs aliados')),el('p',{class:'sub'},'Conheça os membros dos clãs que caminham ao lado da Valkiria.'),el('div',{class:'ally-grid'},...(cards.length?cards:[emptyBox('Nenhum clã aliado cadastrado ainda.')])));
}
function newsView() {
  const box = el('div', {class: 'news', 'aria-live': 'polite'});
  const chips = el('div', {class: 'chips', role: 'group', 'aria-label': 'Filtrar por categoria'},
    ['Todos', ...CATS].map(c => el('button', {type: 'button', class: 'chip', 'aria-pressed': String(st.cat === c),
      onclick: () => { st.cat = c; render(); }}, c)));
  const lista = sortNews(st.news).filter(p => st.cat === 'Todos' || p.category === st.cat);
  box.replaceChildren(...(lista.length ? lista.map(postCard)
    : [emptyBox(st.news.length ? 'Nenhum anúncio nessa categoria.' : 'Nenhum anúncio publicado ainda.')]));
  return el('section', {class: 'sec'}, el('div', {class: 'sec-h'}, el('h2', {}, 'Portal de anúncios')), chips, box);
}
function postCard(p) {
  const figuras = p.images.map(im => {
    const src = D.urlPublica(sb, im.path);
    if (!src) return null;
    return el('figure', {class: 'ph ' + ['dir', 'esq', 'topo'][im.pos]},
      el('img', {src, alt: im.caption || 'Imagem do anúncio', loading: 'lazy', onclick: () => lightbox(src, im.caption)}),
      im.caption ? el('figcaption', {}, im.caption) : null);
  });
  const banner = D.urlPublica(sb, p.banner_path);
  return el('article', {class: 'post' + (p.pinned ? ' pinned' : '')},
    banner ? el('img', {class: 'banner', src: banner, alt: '', loading: 'lazy'}) : null,
    el('div', {class: 'body'},
      el('div', {class: 'meta'},
        el('span', {class: 'role cat-' + CATS.indexOf(p.category)}, p.category),
        p.pinned ? el('span', {class: 'role pin'}, 'Fixado') : null,
        el('small', {}, fmt(p.published_on))),
      el('h3', {}, p.title),
      el('div', {class: 'txt' + (p.body.length > 420 ? ' cols' : '')}, ...figuras, el('p', {}, p.body))));
}
function drawImgs(lugar, lista) {
  lugar.replaceChildren(...lista.map((m, i) => {
    const legenda = el('input', {placeholder: 'Legenda (opcional)', maxlength: 90, value: m.cap,
      'aria-label': 'Legenda da imagem ' + (i + 1), oninput: e => { m.cap = D.linha(e.target.value, 90); }});
    const posicao = select(['Canto direito', 'Canto esquerdo', 'Início, largura total'], ['Canto direito', 'Canto esquerdo', 'Início, largura total'][m.pos], 'Posição da imagem ' + (i + 1));
    posicao.addEventListener('change', () => { m.pos = Math.max(0, ['Canto direito', 'Canto esquerdo', 'Início, largura total'].indexOf(posicao.value)); });
    return el('div', {class: 'imr'}, el('img', {src: m.url, alt: ''}),
      el('div', {class: 'imr-f'}, legenda, posicao),
      el('button', {class: 'ghost', type: 'button', onclick: () => { lista.splice(i, 1); drawImgs(lugar, lista); }}, 'Tirar'));
  }));
}
function recruitmentAdminView() {
  const items = st.recruitments || [];
  const pending = items.filter(x => x.status === 'pending');
  const list = pending.length ? pending.map(a => el('article', {class: 'card form'},
    el('div', {class: 'meta'}, el('span', {class: 'role'}, 'Pendente'), el('small', {}, new Date(a.created_at).toLocaleString('pt-BR'))),
    el('h3', {}, a.nick), el('p', {}, 'Discord: ' + a.discord), el('p', {class: 'txt'}, a.reason),
    el('p', {class: 'hint'}, 'A decisão agora é feita no Discord: use /recrutamento aceitar ou /recrutamento recusar neste canal privado.'))) : [emptyBox('Nenhuma candidatura pendente.')];
  return el('section', {class: 'sec leader-section admin-card-section',id:'admin-recruitment-list'}, el('div', {class: 'sec-h'}, el('h2', {}, 'Candidaturas'),
      el('button', {class: 'ghost', type: 'button', onclick: async () => { await carregarCandidaturas(); render(); }}, 'Atualizar')),
    st.recruitmentError ? notice(st.recruitmentError) : null,
    el('p', {class: 'sub'}, pending.length + ' candidatura(s) aguardando avaliação.'),
    el('div', {class: 'mlist'}, list));
}

function filtro(linhas, rotulo) {
  return el('input', {type: 'search', class: 'admin-busca', placeholder: rotulo, 'aria-label': rotulo, oninput: e => {
    const q = e.target.value.toLowerCase();
    linhas.forEach(l => { l.hidden = !l.textContent.toLowerCase().includes(q); });
  }});
}
function leaderView() {
  /* Membros */
  const nickIn = el('input', {placeholder: 'Nick no Minecraft', maxlength: 16, autocomplete: 'off', 'aria-label': 'Nick do membro'});
  const cargoSel = select([...RANK,...st.roles.map(r=>r.name)], 'Membro', 'Cargo do membro');
  const addForm = el('form', {class: 'card form', onsubmit: e => {
    e.preventDefault();
    doWrite(() => D.adicionarMembro(sb, nickIn.value, cargoSel.value), 'Membro adicionado.');
  }},
    el('h3', {}, 'Adicionar membro'),
    el('label', {}, 'Nick', nickIn),
    el('label', {}, 'Cargo', cargoSel),
    el('button', {class: 'pri', type: 'submit'}, 'Adicionar ao clã'));
  const listaMembros = st.members.length
    ? sortMembers(st.members).map(m => el('div', {class: 'mrow'}, avatar(m.nick),
        el('div', {class: 'mtxt'}, el('strong', {}, m.nick), el('small', {}, m.role)),
        confirmBtn('Remover', () => doWrite(() => D.removerMembro(sb, m.id), 'Membro removido.'))))
    : [emptyBox('Nenhum membro cadastrado.')];

  /* Anúncios */
  const tituloIn = el('input', {placeholder: 'Título do anúncio', maxlength: 80, 'aria-label': 'Título do anúncio'});
  const catSel = select(CATS, 'Aviso', 'Categoria');
  const textoIn = el('textarea', {rows: 6, maxlength: 3000, placeholder: 'Escreva o anúncio…', 'aria-label': 'Texto do anúncio'});
  const fixarIn = el('input', {type: 'checkbox', 'aria-label': 'Fixar no topo'});
  const rascunho = {banner: null, imgs: []};
  const bannerIn = el('input', {type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', 'aria-label': 'Banner do anúncio'});
  const previa = el('img', {class: 'banner', alt: 'Prévia do banner', hidden: true});
  const imgIn = el('input', {type: 'file', accept: 'image/jpeg,image/png,image/webp,image/gif', multiple: true,
    class: 'sr', tabindex: '-1', 'aria-hidden': 'true'});
  const listaImgs = el('div', {class: 'imgs'});
  bannerIn.addEventListener('change', async () => {
    const f = bannerIn.files && bannerIn.files[0];
    rascunho.banner = null; previa.hidden = true;
    if (!f) return;
    try { rascunho.banner = await shrink(f, 1200, 300); previa.src = rascunho.banner.url; previa.hidden = false; }
    catch (e) { toast('Não foi possível usar essa imagem. Envie JPG, PNG, WebP ou GIF.', 'err'); }
  });
  imgIn.addEventListener('change', async () => {
    for (const f of [...imgIn.files]) {
      if (rascunho.imgs.length >= 3) { toast('Máximo de 3 imagens por anúncio.', 'err'); break; }
      try {
        const r = await shrink(f, 720);
        rascunho.imgs.push({blob: r.blob, url: r.url, cap: '', pos: rascunho.imgs.length ? 1 : 0});
      } catch (e) { toast('Não foi possível usar ' + D.linha(f.name, 40) + '.', 'err'); }
    }
    imgIn.value = '';
    drawImgs(listaImgs, rascunho.imgs);
  });
  const pubForm = el('form', {class: 'card form', onsubmit: e => {
    e.preventDefault();
    doWrite(() => D.publicarAnuncio(sb, {title: tituloIn.value, category: catSel.value, body: textoIn.value,
      pinned: fixarIn.checked, banner: rascunho.banner, imgs: rascunho.imgs}), 'Anúncio publicado no portal.');
  }},
    el('h3', {}, 'Nova publicação'),
    el('label', {}, 'Título', tituloIn),
    el('label', {}, 'Categoria', catSel),
    el('label', {}, 'Banner (1200 × 300 px, ajustado automaticamente)', bannerIn),
    previa,
    el('label', {}, 'Texto', textoIn),
    el('h3', {}, 'Imagens estilo jornal'),
    el('p', {class: 'hint'}, 'Até 3 imagens. Elas entram no início do texto, com legenda e posição.'),
    listaImgs,
    el('div', {class: 'row'}, el('button', {class: 'ghost', type: 'button', onclick: () => imgIn.click()}, 'Adicionar imagem'), imgIn),
    el('label', {class: 'check'}, fixarIn, 'Fixar no topo'),
    el('button', {class: 'pri', type: 'submit'}, 'Publicar no portal'));
  const listaAnuncios = st.news.length
    ? sortNews(st.news).map(p => el('div', {class: 'mrow'},
        el('div', {class: 'mtxt'}, el('strong', {}, p.title),
          el('small', {}, p.category + ' · ' + fmt(p.published_on) + (p.pinned ? ' · fixado' : ''))),
        el('button', {class: 'ghost', type: 'button',
          onclick: () => doWrite(() => D.alternarFixado(sb, p), p.pinned ? 'Anúncio desafixado.' : 'Anúncio fixado no topo.')},
          p.pinned ? 'Desafixar' : 'Fixar'),
        confirmBtn('Remover', () => doWrite(() => D.removerAnuncio(sb, p), 'Anúncio removido.'))))
    : [emptyBox('Nada publicado ainda.')];

  /* Configurações do clã */
  const discordIn = el('input', {placeholder: 'https://discord.gg/seu-convite', maxlength: 120, value: st.discord,
    'aria-label': 'Link de convite do Discord'});
  const discordForm = el('form', {class: 'card form', onsubmit: e => {
    e.preventDefault();
    doWrite(() => D.salvarDiscord(sb, discordIn.value), 'Link do Discord salvo.');
  }},
    el('h3', {}, 'Botão de convite do Discord'),
    el('p', {class: 'hint'}, 'Cole o link de convite. Deixe vazio e salve para esconder o botão.'),
    el('label', {}, 'Link de convite', discordIn),
    el('button', {class: 'pri', type: 'submit'}, 'Salvar link'));
  const roleName=el('input',{maxlength:24,placeholder:'Ex.: Builder'}), roleColor=el('input',{type:'color',value:'#e87522'}), roleStyle=select(['solid','outline','glow'],'solid','Estilo da tag');
  const roleForm=el('form',{class:'card form',onsubmit:e=>{e.preventDefault();doWrite(()=>D.adicionarCargo(sb,roleName.value,roleColor.value,roleStyle.value),'Cargo criado.');}},el('h3',{},'Cargos personalizados'),el('label',{},'Nome do cargo',roleName),el('label',{},'Cor da tag',roleColor),el('label',{},'Estilo',roleStyle),el('button',{class:'pri',type:'submit'},'Criar cargo'),el('div',{class:'mlist'},...st.roles.map(r=>el('div',{class:'mrow'},(() => {const t=el('span',{class:'role'},r.name);t.style.backgroundColor=r.color;t.style.color='#fff';return t;})(),confirmBtn('Remover',()=>doWrite(()=>D.removerCargo(sb,r.id),'Cargo removido.'))))));
  const allyName=el('input',{maxlength:40,placeholder:'Nome do clã'}), allyTag=el('input',{maxlength:8,placeholder:'TAG'}), allyColor=el('input',{type:'color',value:'#d97706'}), allyIcon=el('input',{maxlength:4,placeholder:'⚔️',value:'⚔️'});
  const allyForm=el('form',{class:'card form',onsubmit:e=>{e.preventDefault();doWrite(()=>D.adicionarAliado(sb,allyName.value,allyTag.value,allyColor.value,allyIcon.value),'Clã aliado cadastrado.');}},el('h3',{},'Adicionar clã aliado'),el('label',{},'Nome',allyName),el('label',{},'Tag',allyTag),el('label',{},'Cor independente',allyColor),el('label',{},'Ícone',allyIcon),el('button',{class:'pri',type:'submit'},'Adicionar aliado'));
  const allyAdmin=st.allies.map(c=>{
    const editName=el('input',{maxlength:40,value:c.name}),editTag=el('input',{maxlength:8,value:c.tag}),editColor=el('input',{type:'color',value:c.color||'#d97706'}),editIcon=el('input',{maxlength:4,value:c.icon||'⚔️'});
    const imageFile=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp'}), n=el('input',{maxlength:16,placeholder:'Nick do membro'}),r=el('input',{maxlength:24,placeholder:'Cargo'});
    const allyMembers=sortAlliedMembers(st.alliedMembers.filter(m=>m.clan_id===c.id)).map(m=>{
      const photoInput=el('input',{type:'file',accept:'image/jpeg,image/png,image/webp',class:'sr',tabindex:'-1','aria-hidden':'true'});
      const photoButton=el('button',{class:'ghost photo-edit',type:'button',onclick:()=>photoInput.click()},m.photo_path?'Trocar foto':'Adicionar foto');
      photoInput.addEventListener('change',async()=>{const f=photoInput.files&&photoInput.files[0];if(!f)return;photoButton.disabled=true;try{const pic=await shrink(f,512,512);await doWrite(()=>D.salvarFotoMembroAliado(sb,m,pic.blob),'Foto de '+m.nick+' do clã aliado atualizada.');}catch(e){toast(e.message==='arquivo'?'Escolha uma imagem JPG, PNG ou WebP de até 15 MB.':D.mensagemErro(e),'err');}finally{photoButton.disabled=false;photoInput.value='';}});
      return el('div',{class:'mrow ally-member-admin'},avatar(m.nick,m.photo_path),el('div',{class:'mtxt'},el('strong',{},m.nick),el('small',{},m.role)),photoButton,photoInput,confirmBtn('Remover',()=>doWrite(()=>D.removerMembroAliado(sb,m.id),'Membro aliado removido.')));
    });
    return el('article',{class:'card form ally-admin-card'},el('div',{class:'ally-admin-title'},el('div',{},el('h3',{},c.name),el('span',{class:'sub'},'['+c.tag+'] · '+allyMembers.length+' membro(s)')),el('span',{class:'ally-admin-icon'},c.icon||'⚔️')),
      el('div',{class:'ally-edit-grid'},el('label',{},'Nome do clã',editName),el('label',{},'Tag',editTag),el('label',{},'Cor da identidade',editColor),el('label',{},'Ícone',editIcon)),
      el('div',{class:'row'},el('button',{class:'pri',type:'button',onclick:()=>doWrite(()=>D.atualizarAliado(sb,c.id,{name:editName.value,tag:editTag.value,color:editColor.value,icon:editIcon.value}),'Visual do aliado atualizado.')},'Salvar identidade')),
      el('div',{class:'ally-upload-row'},el('label',{},'Imagem do clã',imageFile),el('button',{class:'ghost',type:'button',onclick:async()=>{const f=imageFile.files&&imageFile.files[0];if(!f)return toast('Escolha uma imagem primeiro.','err');try{const b=await shrink(f,512,512);await D.salvarImagemAliado(sb,c,b.blob);toast('Imagem do aliado atualizada.','ok');await carregar();render();}catch(e){toast(D.mensagemErro(e),'err');}}},'Atualizar imagem')),
      el('form',{class:'ally-add-member',onsubmit:e=>{e.preventDefault();doWrite(()=>D.adicionarMembroAliado(sb,c.id,n.value,r.value),'Membro aliado adicionado.');}},el('h4',{},'Adicionar integrante'),el('div',{class:'ally-edit-grid'},el('label',{},'Nick Minecraft',n),el('label',{},'Cargo',r)),el('button',{class:'ghost',type:'submit'},'Adicionar membro')),
      el('div',{class:'ally-admin-members'},el('h4',{},'Integrantes cadastrados'),el('div',{class:'mlist'},...(allyMembers.length?allyMembers:[emptyBox('Nenhum integrante cadastrado.')]))),confirmBtn('Remover clã',()=>doWrite(()=>D.removerAliado(sb,c.id),'Clã removido.')));
  });
  const recToggle=el('input',{type:'checkbox',checked:st.recruitmentEnabled,onchange:e=>doWrite(()=>D.atualizarRecrutamento(sb,e.target.checked),e.target.checked?'Recrutamento ativado.':'Recrutamento desativado.')});
  const sections = [
    el('section', {class:'sec leader-section admin-card-section',id:'admin-members'}, el('div',{class:'admin-section-heading'},el('span',{class:'admin-section-icon'},'♟'),el('div',{},el('h2',{},'Membros'),el('p',{class:'hint'},'Gerencie os integrantes do clã.'))), addForm, el('h3',{},'Lista atual ('+st.members.length+')'),filtro(listaMembros,'Buscar membro…'),el('div',{class:'mlist'},listaMembros)),
    el('section', {class:'sec leader-section admin-card-section',id:'admin-news'}, el('div',{class:'admin-section-heading'},el('span',{class:'admin-section-icon'},'▤'),el('div',{},el('h2',{},'Anúncios'),el('p',{class:'hint'},'Publique e organize comunicados.'))), pubForm,el('h3',{},'Já publicados ('+st.news.length+')'),filtro(listaAnuncios,'Buscar anúncio…'),el('div',{class:'mlist'},listaAnuncios)),
    recruitmentAdminView(),
    el('section',{class:'sec leader-section admin-card-section',id:'admin-roles'},el('div',{class:'admin-section-heading'},el('span',{class:'admin-section-icon'},'✦'),el('div',{},el('h2',{},'Gerenciar cargos'),el('p',{class:'hint'},'Crie e personalize cargos.'))),roleForm),
    el('section',{class:'sec leader-section admin-card-section',id:'admin-allies'},el('div',{class:'admin-section-heading'},el('span',{class:'admin-section-icon'},'⚔'),el('div',{},el('h2',{},'Clãs aliados'),el('p',{class:'hint'},'Gerencie clãs parceiros e integrantes.'))),allyForm,...allyAdmin),
    el('section',{class:'sec leader-section admin-card-section',id:'admin-recruitment'},el('div',{class:'admin-section-heading'},el('span',{class:'admin-section-icon'},'⌁'),el('div',{},el('h2',{},'Recrutamento'),el('p',{class:'hint'},'Controle a entrada de novos membros.'))),el('label',{class:'check'},recToggle,'Recrutamento aberto'),el('p',{class:'hint'},'Quando desativado, a página pública exibirá: Infelizmente não estamos recrutando no momento.')),
    el('section',{class:'sec leader-section admin-card-section',id:'admin-journalists'},el('div',{class:'admin-section-heading'},el('span',{class:'admin-section-icon'},'✎'),el('div',{},el('h2',{},'Acesso de jornalistas'),el('p',{class:'hint'},'Contas de jornalista são criadas pela liderança.'))),el('div',{class:'card form'},el('p',{},'O acesso à redação agora é liberado diretamente pelo cargo do Discord.'),el('p',{},'1. No Discord, abra as configurações do servidor e copie o ID do cargo Jornalista.'),el('p',{},'2. Cadastre esse ID no Secret DISCORD_JOURNALIST_ROLE_ID da Edge Function discord-site-auth no Supabase.'),el('p',{},'3. O jornalista deve entrar pelo botão Entrar com Discord. O botão Painel jornalista só aparece após a confirmação do cargo.'),el('p',{class:'hint'},'O cargo é verificado no servidor a cada autenticação. Jornalistas não recebem acesso ao painel administrativo.'))),
    el('section',{class:'sec leader-section admin-card-section',id:'admin-settings'},el('div',{class:'admin-section-heading'},el('span',{class:'admin-section-icon'},'⚙'),el('div',{},el('h2',{},'Configurações do clã'),el('p',{class:'hint'},'Ajuste as integrações do site.'))),discordForm)
  ];
  const pend = st.recruitments.filter(x => x.status === 'pending').length;
  const abas = [
    ['inicio', 'Visão geral', '⌂'],
    ['membros', 'Membros', '♟', st.members.length, 'Adicionar ou remover jogadores'],
    ['anuncios', 'Anúncios', '▤', st.news.length, 'Publicar e fixar avisos'],
    ['recrutamento', 'Recrutamento', '✉', pend, st.recruitmentEnabled ? 'Aberto: ver candidaturas' : 'Fechado no momento'],
    ['cargos', 'Cargos', '✦', st.roles.length, 'Criar tags e cores'],
    ['aliados', 'Clãs aliados', '⚔', st.allies.length, 'Editar clãs parceiros'],
    ['jornalistas', 'Jornalistas', '✎', null, 'Liberar acesso à redação'],
    ['config', 'Configurações', '⚙', null, 'Link do Discord']
  ];
  const icone = (classe, i) => el('span', {class: classe, 'aria-hidden': 'true'}, i);
  const inicio = el('section', {class: 'admin-home'}, ...abas.slice(1).map(([id, nome, ic, n, dica]) =>
    el('button', {type: 'button', class: 'admin-quick', onclick: () => abrir(id)},
      icone('admin-quick-ic', ic), n == null ? null : el('strong', {}, String(n)), el('span', {}, nome), el('small', {}, dica))));
  const grupos = {inicio: [inicio], membros: [sections[0]], anuncios: [sections[1]], recrutamento: [sections[5], sections[2]],
    cargos: [sections[3]], aliados: [sections[4]], jornalistas: [sections[6]], config: [sections[7]]};
  const titulo = el('h2', {});
  const links = abas.map(([id, nome, ic, n]) => el('button', {type: 'button', class: 'admin-side-link', onclick: () => abrir(id)},
    icone('admin-side-icon', ic), el('span', {}, nome),
    n ? el('span', {class: 'admin-badge' + (id === 'recrutamento' ? ' alerta' : '')}, String(n)) : null));
  function abrir(id) {
    if (!grupos[id]) id = 'inicio';
    st.adminTab = id;
    Object.entries(grupos).forEach(([k, g]) => g.forEach(sec => { sec.hidden = k !== id; }));
    abas.forEach(([k, nome], i) => {
      links[i].setAttribute('aria-current', String(k === id));
      if (k === id) titulo.textContent = k === 'inicio' ? 'Painel do líder' : nome;
    });
  }
  abrir(st.adminTab);
  return el('div', {class: 'leader-panel'},
    el('aside', {class: 'leader-sidebar'},
      el('div', {class: 'admin-side-brand'}, el('span', {class: 'admin-side-mark'}, 'V'), el('div', {}, el('strong', {}, 'VALKIRIA'), el('small', {}, 'Administração'))),
      el('nav', {class: 'admin-side-nav', 'aria-label': 'Navegação administrativa'}, ...links)),
    el('div', {class: 'leader-main'},
      el('header', {class: 'leader-hero'}, el('div', {}, titulo, el('p', {class: 'sub'}, 'Tudo do clã em um só lugar.')),
        el('button', {class: 'ghost', type: 'button', onclick: () => go(st.tab)}, 'Voltar ao site')),
      inicio, ...sections));
}
function footer() {
  return el('footer', {class: 'foot'},
    el('span', {class: 'div', 'aria-hidden': 'true'}),
    el('span', {class: st.live ? 'live' : 'live off'}, st.live ? 'Ao vivo' : 'Conectando…'),
    el('small', {}, 'Clã Valkiria · ' + SERVER));
}

/* ---------- Eventos globais e início ---------- */
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('button')) SFX.tap(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
window.addEventListener('hashchange', onHash);

async function boot() {
  applyPrefs(); render(); if (!sb) return;
  sb.auth.onAuthStateChange(evento=>{
    if(evento==='SIGNED_OUT' && st.phase==='ready'){
      pararTempoReal();Object.assign(st,{access:null,accessUserId:null,leader:false,journalist:false,journalistPanel:false,canManagePhotos:false,panel:false});
      carregar().then(()=>{st.phase='ready';iniciarTempoReal();render();});
    }
  });
  try {
    const {data}=await sb.auth.getSession();
    if(data&&data.session){
      if (data.session.user?.app_metadata?.provider === 'discord') {
        if (await processDiscordSession(data.session)) return;
      } else {
        const acesso=await D.meuAcesso(sb);
        if(['lider','sublider','jornalista'].includes(acesso)) return await entrar(acesso);
        // Sessões antigas de membro não são mais necessárias para navegar publicamente.
        await sb.auth.signOut();
      }
    }
  } catch(e) { /* leitura pública continua disponível */ }
  st.phase='loading';render();await carregar();st.phase='ready';iniciarTempoReal();render();
}
boot();
})();
