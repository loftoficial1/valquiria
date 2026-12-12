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
      auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: false}
    })
  : null;
const RANK = D.RANK, CATS = D.CATS;

const st = {
  phase: 'loading',            // loading | gate | ready
  access: null,                // 'lider' | 'membro' | null
  leader: false,
  canManagePhotos: false,
  members: [], news: [], discord: '', recruitments: [],
  live: false, err: '',
  tab: ['anuncios', 'recrutamento'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'membros',
  panel: false, q: '', cat: 'Todos',
  animKey: '', channel: null, poll: 0, pending: false
};

/* ---------- Utilidades de tela (sem innerHTML: tudo entra como texto) ---------- */
const $ = s => document.querySelector(s);
const ATTRS = /^(class|id|type|role|href|src|alt|hidden|placeholder|value|maxlength|rows|aria-[a-z]+|title|rel|target|autocomplete|accept|multiple|loading|disabled|tabindex|checked|required|for)$/;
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
  const url = photoPath ? D.urlFotoPublica(sb, photoPath) : null;
  if (url) a.append(el('img', {src: url, alt: '', loading: 'lazy'}));
  else a.textContent = nick.charAt(0).toUpperCase();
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
const sortNews = a => [...a].sort((x, y) => (Number(y.pinned) - Number(x.pinned)) || (y.created - x.created));

/* ---------- Preferências neste navegador e sons (gerados pelo navegador, sem arquivos) ---------- */
const store = {
  get(k) { try { return localStorage.getItem('valk:' + k); } catch (e) { return null; } },
  set(k, v) { try { if (v == null) localStorage.removeItem('valk:' + k); else localStorage.setItem('valk:' + k, v); } catch (e) {} }
};
const sndOn = () => store.get('snd') !== '0';
let AC = null;
function audio() {
  try {
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return null;
    AC = AC || new C();
    if (AC.state === 'suspended') AC.resume();
    return AC;
  } catch (e) { return null; }
}
function tone(f, f2, dur, tipo, vol) {
  if (!sndOn()) return;
  const a = audio();
  if (!a) return;
  const t = a.currentTime, o = a.createOscillator(), g = a.createGain();
  o.type = tipo;
  o.frequency.setValueAtTime(f, t);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(a.destination);
  o.start(t); o.stop(t + dur + 0.03);
}
const SFX = {
  tap: () => tone(780, 520, 0.07, 'triangle', 0.035),
  ok: () => { tone(523, 0, 0.14, 'sine', 0.05); setTimeout(() => tone(784, 0, 0.22, 'sine', 0.05), 120); },
  err: () => tone(240, 120, 0.28, 'sawtooth', 0.03),
  open: () => tone(330, 990, 0.25, 'sine', 0.035)
};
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
async function entrarMembro(senha) {
  const s = String(senha || '');
  if (!s) throw new Error('Digite a senha de acesso.');
  const {error} = await sb.auth.signInWithPassword({email: CFG.MEMBER_EMAIL, password: s});
  if (error) {
    if (error.status === 429) throw new Error('Muitas tentativas. Aguarde alguns minutos.');
    if (/fetch|network/i.test(error.message || '')) throw new Error('Sem conexão com o servidor. Tente de novo.');
    throw new Error('Senha incorreta. Peça a senha atual a um líder do clã.');
  }
  const acesso = await D.meuAcesso(sb);
  if (!acesso) { await sb.auth.signOut(); throw new Error('Esta conta não tem acesso ao site.'); }
  await entrar(acesso);
  SFX.ok();
}
async function entrar(acesso) {
  st.access = acesso;
  st.leader = acesso === 'lider';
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
    Object.assign(st, {members: d.members, news: d.news, discord: d.discord, err: ''});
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
  Object.assign(st, {access: null, leader: false, canManagePhotos: false, panel: false, members: [], news: [], phase: 'gate'});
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
function gateView() {
  const nav = el('header', {class: 'top'}, el('div', {class: 'top-in'},
    el('div', {class: 'brand'}, el('span', {class: 'emblem', 'aria-hidden': 'true'}),
      el('div', {class: 'brand-t'}, el('strong', {}, 'VALKIRIA'), el('span', {class: 'tag'}, TAG))),
    el('nav', {class: 'nav', 'aria-label': 'Seções'},
      el('button', {type: 'button', 'aria-current': st.tab === 'recrutamento' ? 'page' : null, onclick: () => go('recrutamento')}, 'Recrutamento'),
      el('button', {type: 'button', 'aria-current': st.tab !== 'recrutamento' ? 'page' : null, onclick: () => { st.tab = 'membros'; render(); }}, 'Área de membros'))));
  if (st.tab === 'recrutamento') return el('div', {}, nav,
    el('main', {class: 'wrap rise', id: 'main', tabindex: '-1'}, heroPublic(), recruitmentView(), footer()));
  const erro = el('p', {class: 'err', role: 'alert'});
  const senha = el('input', {type: 'password', autocomplete: 'current-password', placeholder: 'Senha de acesso', maxlength: 64, 'aria-label': 'Senha de acesso'});
  const botao = el('button', {class: 'pri', type: 'submit'}, 'Entrar');
  const form = el('form', {class: 'card form', onsubmit: async e => {
    e.preventDefault(); botao.disabled = true; erro.textContent = '';
    try { await entrarMembro(senha.value); }
    catch (x) { erro.textContent = x.message || 'Não foi possível entrar.'; form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake'); SFX.err(); senha.select(); }
    finally { botao.disabled = false; }
  }}, el('label', {}, 'Senha de acesso', senha), botao, erro);
  return el('div', {}, nav, el('main', {class: 'gate', id: 'main'}, logoEl(),
    el('h1', {}, 'Valkiria'), el('p', {class: 'tag'}, TAG),
    el('p', {class: 'hint'}, 'Área restrita aos membros do clã no ' + SERVER + '.'), form));
}
function heroPublic() {
  return el('section', {class: 'hero'}, el('span', {class: 'fly', 'aria-hidden': 'true'}),
    el('p', {class: 'eyebrow'}, 'Clã ' + TAG + ' · ' + SERVER),
    el('h1', {}, 'Faça parte da Valkiria'),
    el('p', {class: 'hero-p'}, 'Quer entrar para o clã? Envie sua candidatura e aguarde a avaliação da liderança.'),
    el('div', {class: 'hero-act'}, el('button', {class: 'pri', type: 'button', onclick: copiarIp}, 'Copiar IP · ' + SERVER)));
}

function shell() {
  const showPanel = st.panel && st.leader;
  const key = showPanel ? 'painel' : st.tab;
  const anim = key !== st.animKey ? ' rise' : '';
  st.animKey = key;
  const navBtn = (k, rotulo) => el('button', {type: 'button',
    'aria-current': (!showPanel && st.tab === k) ? 'page' : null, onclick: () => go(k)}, rotulo);
  const head = el('header', {class: 'top'},
    el('div', {class: 'top-in'},
      el('div', {class: 'brand'},
        el('span', {class: 'emblem', 'aria-hidden': 'true', onclick: secretTap}),
        el('div', {class: 'brand-t'}, el('strong', {}, 'VALKIRIA'), el('span', {class: 'tag'}, TAG))),
      el('nav', {class: 'nav', 'aria-label': 'Seções'}, navBtn('membros', 'Membros'), navBtn('anuncios', 'Anúncios'), navBtn('recrutamento', 'Recrutamento')),
      el('button', {class: 'ib', type: 'button', 'aria-label': 'Configurações', title: 'Configurações', onclick: openSettings}, ico('gear'))));
  const corpo = showPanel ? leaderView() : (st.tab === 'anuncios' ? newsView() : st.tab === 'recrutamento' ? recruitmentView() : membersView());
  return el('div', {}, head,
    el('main', {class: 'wrap' + anim, id: 'main', tabindex: '-1'},
      hero(), st.err ? notice(st.err) : null, corpo, footer()));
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
      st.discord ? el('a', {class: 'btn ghost', href: st.discord, target: '_blank', rel: 'noopener noreferrer'}, ico('disc'), 'Entrar no Discord') : null),
    el('div', {class: 'stats'},
      el('span', {}, n + (n === 1 ? ' membro' : ' membros')),
      el('span', {}, m + (m === 1 ? ' anúncio' : ' anúncios'))));
}
function notice(msg) {
  return el('div', {class: 'notice', role: 'status'}, el('p', {}, msg));
}
function go(tab) {
  st.tab = tab; st.panel = false;
  if (location.hash !== '#' + tab) location.hash = tab;
  render();
}
function onHash() {
  const t = ['anuncios', 'recrutamento'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'membros';
  if (t !== st.tab || st.panel) { st.tab = t; st.panel = false; render(); }
}
function recruitmentView() {
  const nick = el('input', {maxlength: 16, autocomplete: 'off', placeholder: 'Seu nick no Minecraft', 'aria-label': 'Nick no Minecraft', required: true});
  const discord = el('input', {maxlength: 80, autocomplete: 'off', placeholder: 'Ex.: usuario ou usuario#0000', 'aria-label': 'Usuário do Discord', required: true});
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
        : 'Candidatura enviada! A liderança da Valkiria irá analisar.';
      toast(resultado.webhook === false ? 'Candidatura salva; webhook indisponível.' : 'Candidatura enviada!', resultado.webhook === false ? 'err' : 'ok');
    } catch (x) { status.textContent = x.message || D.mensagemErro(x); toast(status.textContent, 'err'); }
    finally { send.disabled = false; }
  }},
    el('h2', {}, 'Formulário de recrutamento'),
    el('p', {class: 'hint'}, 'Preencha os dados corretamente. O envio não garante aprovação.'),
    el('label', {}, 'Nick no Minecraft', nick),
    el('label', {}, 'Discord', discord),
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
    el('span', {class: 'role r' + RANK.indexOf(m.role)}, m.role)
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
    el('div', {class: 'row'},
      el('button', {class: 'pri', type: 'button', onclick: async () => {
        try { const r = await D.decidirCandidatura(sb, a.id, 'approved'); toast(r.webhook === false ? 'Aprovado; webhook não enviou.' : 'Candidato aprovado e adicionado aos membros.', r.webhook === false ? 'err' : 'ok'); await carregarCandidaturas(); await carregar(); render(); }
        catch (e) { toast(e.message || 'Não foi possível aprovar.', 'err'); }
      }}, 'Aprovar'),
      el('button', {class: 'ghost danger', type: 'button', onclick: async () => {
        try { const r = await D.decidirCandidatura(sb, a.id, 'rejected'); toast(r.webhook === false ? 'Recusada; webhook não enviou.' : 'Candidatura recusada.', r.webhook === false ? 'err' : 'ok'); await carregarCandidaturas(); render(); }
        catch (e) { toast(e.message || 'Não foi possível recusar.', 'err'); }
      }}, 'Recusar')))) : [emptyBox('Nenhuma candidatura pendente.')];
  return el('section', {class: 'sec'}, el('div', {class: 'sec-h'}, el('h2', {}, 'Recrutamento'),
      el('button', {class: 'ghost', type: 'button', onclick: async () => { await carregarCandidaturas(); render(); }}, 'Atualizar')),
    st.recruitmentError ? notice(st.recruitmentError) : null,
    el('p', {class: 'sub'}, pending.length + ' candidatura(s) aguardando avaliação.'),
    el('div', {class: 'mlist'}, list));
}

function leaderView() {
  /* Membros */
  const nickIn = el('input', {placeholder: 'Nick no Minecraft', maxlength: 16, autocomplete: 'off', 'aria-label': 'Nick do membro'});
  const cargoSel = select(RANK, 'Membro', 'Cargo do membro');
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
  const pwIn = el('input', {type: 'password', placeholder: 'Mínimo de 6 caracteres', maxlength: 64,
    autocomplete: 'new-password', 'aria-label': 'Nova senha dos membros'});
  const pwForm = el('form', {class: 'card form', onsubmit: e => {
    e.preventDefault();
    doWrite(() => D.trocarSenhaMembros(sb, pwIn.value), 'Senha dos membros trocada.');
  }},
    el('h3', {}, 'Senha de acesso dos membros'),
    el('p', {class: 'hint'}, 'Quem já estiver logado continua logado até sair do site.'),
    el('label', {}, 'Nova senha', pwIn),
    el('button', {class: 'pri', type: 'submit'}, 'Trocar senha'));

  return el('div', {},
    el('div', {class: 'sec-h'}, el('h2', {}, 'Painel do líder'),
      el('button', {class: 'ghost', type: 'button', onclick: () => go(st.tab)}, 'Voltar ao site')),
    el('p', {class: 'sub'}, 'Área oculta: só aparece para contas de líder. Tudo o que você salva vai direto para o banco.'),
    el('section', {class: 'sec'}, el('h2', {}, 'Membros'), addForm,
      el('h3', {}, 'Lista atual (' + st.members.length + ')'), el('div', {class: 'mlist'}, listaMembros)),
    el('section', {class: 'sec'}, el('h2', {}, 'Anúncios'), pubForm,
      el('h3', {}, 'Já publicados (' + st.news.length + ')'), el('div', {class: 'mlist'}, listaAnuncios)),
    recruitmentAdminView(),
    el('section', {class: 'sec'}, el('h2', {}, 'Configurações do clã'), discordForm, pwForm));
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
  applyPrefs();
  render();
  if (!sb) return;
  sb.auth.onAuthStateChange(evento => {
    if (evento === 'SIGNED_OUT' && st.phase === 'ready') {
      pararTempoReal();
      Object.assign(st, {access: null, leader: false, canManagePhotos: false, panel: false, members: [], news: [], phase: 'gate'});
      render();
    }
  });
  try {
    const {data} = await sb.auth.getSession();
    if (data && data.session) {
      const acesso = await D.meuAcesso(sb);
      if (acesso) return await entrar(acesso);
      await sb.auth.signOut();
    }
  } catch (e) { /* sem sessão válida: mostra a entrada */ }
  st.phase = 'gate';
  render();
}
boot();
})();
