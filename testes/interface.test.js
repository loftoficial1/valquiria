'use strict';
/* Teste de interface: executa o site real (js/config.js, js/dados.js e js/app.js)
   num DOM simulado, com um Supabase simulado. Confere as telas e os fluxos principais.
   Rode com: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const RAIZ = path.join(__dirname, '..');
const arquivo = p => fs.readFileSync(path.join(RAIZ, p), 'utf8');
const esperar = (ms = 15) => new Promise(r => setTimeout(r, ms));

/* ---------- DOM simulado (só o necessário para o site) ---------- */
class No {}
class Texto extends No {
  constructor(dado) { super(); this.nodeType = 3; this.data = String(dado); this.parentNode = null; }
}
function casa(no, simples) {
  const m = /^([a-zA-Z]*)(?:\.([\w-]+))?(?:#([\w-]+))?(?:\[([\w-]+)(?:=([^\]]+))?\])?$/.exec(simples.trim());
  if (!m) throw new Error('seletor não suportado: ' + simples);
  const [, tag, cls, id, attr, val] = m;
  if (tag && no.tagName !== tag.toUpperCase()) return false;
  if (cls && !no._classes.has(cls)) return false;
  if (id && no.attrs.id !== id) return false;
  if (attr && !(attr in no.attrs)) return false;
  if (attr && val !== undefined && no.attrs[attr] !== val) return false;
  return true;
}
function buscar(raiz, seletor) {
  const grupos = seletor.split(',').map(s => s.trim());
  const achados = [];
  (function percorre(n) {
    for (const c of n.children) {
      if (c.nodeType !== 1) continue;
      if (grupos.some(g => casa(c, g))) achados.push(c);
      percorre(c);
    }
  })(raiz);
  return achados;
}
class Elemento extends No {
  constructor(tag) {
    super();
    this.nodeType = 1;
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this.dataset = {};
    this.style = {setProperty: (k, v) => { this.style[k] = v; }};
    this._classes = new Set();
    this.parentNode = null;
    this.hidden = false;
    this.value = '';
    this.disabled = false;
    this.files = [];
  }
  get className() { return [...this._classes].join(' '); }
  set className(v) { this._classes = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get classList() {
    const s = this._classes;
    return {add: (...c) => c.forEach(x => s.add(x)), remove: (...c) => c.forEach(x => s.delete(x)), contains: x => s.has(x)};
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'class') this.className = v;
    if (k === 'hidden') this.hidden = true;
  }
  getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  addEventListener(tipo, fn) { (this.listeners[tipo] = this.listeners[tipo] || []).push(fn); }
  removeEventListener() {}
  appendChild(n) { n.parentNode = this; this.children.push(n); return n; }
  append(...nos) {
    nos.flat(Infinity).filter(n => n != null && n !== false)
      .forEach(n => this.appendChild(n instanceof No ? n : new Texto(n)));
  }
  replaceChildren(...nos) {
    this.children.forEach(c => { c.parentNode = null; });
    this.children = [];
    this.append(...nos);
  }
  get textContent() { return this.children.map(c => (c.nodeType === 3 ? c.data : c.textContent)).join(''); }
  set textContent(v) { this.replaceChildren(String(v)); }
  focus() {}
  select() {}
  get offsetWidth() { return 0; }
  disparar(tipo, extra = {}) {
    const fns = this.listeners[tipo] || [];
    return Promise.all(fns.map(fn => fn(Object.assign({target: this, preventDefault() {}}, extra))));
  }
  click() { return this.disparar('click'); }
  querySelector(s) { return buscar(this, s)[0] || null; }
  querySelectorAll(s) { return buscar(this, s); }
  closest() { return null; }
}
function criarDocumento() {
  const html = new Elemento('html');
  const body = new Elemento('body');
  const raiz = new Elemento('div'); raiz.setAttribute('id', 'root');
  const modal = new Elemento('div'); modal.setAttribute('id', 'modal'); modal.hidden = true;
  const toast = new Elemento('div'); toast.setAttribute('id', 'toast');
  body.append(raiz, modal, toast);
  html.append(body);
  return {
    documentElement: html, body, hidden: false, activeElement: null,
    createElement: t => new Elemento(t),
    createTextNode: t => new Texto(t),
    querySelector: s => buscar(html, s)[0] || null,
    querySelectorAll: s => buscar(html, s),
    addEventListener() {},
    raiz, modal, toast
  };
}

/* ---------- Ambiente isolado para cada teste ---------- */
function carregarSite({sb, config}) {
  const doc = criarDocumento();
  const sandbox = {
    console, document: doc, Node: No, location: {hash: ''}, navigator: {}, crypto: globalThis.crypto,
    TextEncoder,
    setTimeout: (f, ms) => { const t = setTimeout(f, ms); if (t.unref) t.unref(); return t; },
    clearTimeout,
    setInterval: (f, ms) => { const t = setInterval(f, ms); if (t.unref) t.unref(); return t; },
    clearInterval,
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(arquivo('js/config.js'), sandbox);
  if (config) sandbox.VALKIRIA_CONFIG = config;
  if (sb) sandbox.supabase = {createClient: () => sb};
  vm.runInContext(arquivo('js/dados.js'), sandbox);
  vm.runInContext(arquivo('js/app.js'), sandbox);
  return {doc};
}

/* ---------- Supabase simulado ---------- */
const UUID = '3f2b8c1e-9a7d-4b6e-8c2f-1a2b3c4d5e6f';
const UUID2 = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const UUID3 = '11111111-2222-4333-8444-555555555555';
const CONFIG_REAL = {
  SUPABASE_URL: 'https://abc.supabase.co', SUPABASE_ANON_KEY: 'chave-publica-de-teste',
  MEMBER_EMAIL: 'membros@valkiria.clan', SERVER: 'bawmc.net', TAG: 'VALK'
};
const DADOS = {
  members: [{id: UUID, nick: 'SeuNick', role: 'Líder', since: '2026-12-10'}],
  news: [
    {id: UUID2, title: 'TESTE 123', body: 'Teste', category: 'Aviso', pinned: false, published_on: '2026-12-10',
      banner_path: null, images: [], created_at: '2026-12-10T21:18:28.652Z'},
    {id: UUID3, title: 'Guerra de sábado', body: 'Todos online às 20h. '.repeat(30), category: 'Guerra', pinned: true,
      published_on: '2026-12-11', banner_path: 'a'.repeat(32) + '.jpg',
      images: [{path: 'b'.repeat(32) + '.jpg', caption: 'Mapa', pos: 0}], created_at: '2026-12-11T10:00:00Z'}
  ],
  site_config: {discord_invite: 'https://discord.gg/valk'}
};
function criarSb({sessao = null, papel = null, log = []} = {}) {
  const estado = {sessao, papel};
  const auth = {
    getSession: async () => ({data: {session: estado.sessao}, error: null}),
    getUser: async () => ({data:{user:estado.sessao ? {id:UUID,email:estado.sessao.user && estado.sessao.user.email} : null},error:null}),
    onAuthStateChange: () => ({data: {subscription: {unsubscribe() {}}}}),
    signInWithPassword: async ({email, password}) => {
      log.push('login');
      if (email === 'jornalista@valk.clan' && password === 'jornalista-forte') {
        Object.assign(estado, {sessao: {user: {email}}, papel: 'jornalista'});
        return {data: {}, error: null};
      }
      if (email === 'lider@exemplo.com' && password === 'lider-forte-2026') {
        Object.assign(estado, {sessao: {user: {email}}, papel: 'lider'});
        return {data: {}, error: null};
      }
      return {data: null, error: {status: 400, message: 'Invalid login credentials'}};
    },
    signOut: async () => { log.push('logout'); Object.assign(estado, {sessao: null, papel: null}); return {error: null}; }
  };
  const consulta = tabela => {
    const ops = [];
    const q = {};
    for (const m of ['select', 'order', 'eq', 'insert', 'update', 'delete', 'maybeSingle']) {
      q[m] = () => { ops.push(m); return q; };
    }
    q.then = (ok, err) => {
      if (ops.some(o => ['insert', 'update', 'delete'].includes(o))) {
        log.push(tabela + ':' + ops.join('>'));
        return Promise.resolve({data: null, error: null}).then(ok, err);
      }
      const dados = ops.includes('maybeSingle') ? DADOS[tabela] : DADOS[tabela].map(r => ({...r}));
      return Promise.resolve({data: dados, error: null}).then(ok, err);
    };
    return q;
  };
  return {
    auth,
    from: consulta,
    rpc: async nome => { log.push('rpc:' + nome); return {data: nome === 'meu_acesso' ? estado.papel : null, error: null}; },
    storage: {
      from: () => ({
        getPublicUrl: p => ({data: {publicUrl: 'https://abc.supabase.co/storage/v1/object/public/anuncios/' + p}}),
        upload: async () => ({data: {}, error: null}),
        remove: async () => ({error: null})
      })
    },
    channel: () => {
      const canal = {on: () => canal, subscribe: cb => { if (cb) cb('SUBSCRIBED'); return canal; }};
      return canal;
    },
    removeChannel: () => {}
  };
}
const botao = (doc, texto) => doc.querySelectorAll('button').find(b => b.textContent === texto);
const formulario = (doc, trecho) => doc.querySelectorAll('form').find(f => f.textContent.includes(trecho));
async function tocarNoEmblema(doc, vezes = 5) {
  const emblema = doc.querySelector('.emblem');
  for (let i = 0; i < vezes; i++) await emblema.click();
  await esperar();
}

/* ---------- Testes ---------- */
test('sem configuração: a tela avisa para preencher o js/config.js', async () => {
  const {doc} = carregarSite({sb: criarSb(), config: {}});
  await esperar();
  assert.ok(doc.raiz.textContent.includes('Site ainda não conectado'));
  assert.ok(doc.raiz.textContent.includes('js/config.js'));
});

test('sem a biblioteca do Supabase (CDN fora do ar), a tela explica o problema', async () => {
  const {doc} = carregarSite({sb: null, config: CONFIG_REAL});
  await esperar();
  assert.ok(doc.raiz.textContent.includes('biblioteca do Supabase'));
});

test('sem sessão: membros e informações do clã ficam públicos sem senha', async () => {
  const {doc} = carregarSite({sb: criarSb(), config: CONFIG_REAL});
  await esperar();
  assert.ok(doc.raiz.textContent.includes('Membros do clã'));
  assert.ok(doc.raiz.textContent.includes('[VALK] SeuNick'));
  assert.ok(!doc.querySelector('input[type=password]'));
  assert.ok(botao(doc,'Jornalista'));
});

test('aba pública de recrutamento aparece antes do login e mostra o formulário', async () => {
  const {doc} = carregarSite({sb: criarSb(), config: CONFIG_REAL});
  await esperar();
  const nav = botao(doc, 'Recrutamento');
  assert.ok(nav, 'a navegação pública deve ter a aba Recrutamento');
  await nav.click();
  assert.ok(doc.raiz.textContent.includes('Formulário de recrutamento'));
  assert.ok(doc.raiz.textContent.includes('Nick no Minecraft'));
  assert.ok(doc.raiz.textContent.includes('Enviar candidatura'));
});

test('botão Jornalista abre o formulário de autenticação separado', async () => {
  const {doc} = carregarSite({sb: criarSb(), config: CONFIG_REAL});
  await esperar();
  await botao(doc,'Jornalista').click();
  assert.ok(doc.modal.textContent.includes('Acesso do jornalista'));
  assert.ok(doc.modal.textContent.includes('Usuário (e-mail)'));
});

test('jornalista autenticado recebe painel próprio, sem painel administrativo', async () => {
  const {doc} = carregarSite({sb: criarSb(), config: CONFIG_REAL});
  await esperar();
  await botao(doc,'Jornalista').click();
  const campos=doc.modal.querySelectorAll('input');
  campos[0].value='jornalista@valk.clan'; campos[1].value='jornalista-forte';
  await doc.modal.querySelector('form').disparar('submit');
  await esperar(40);
  assert.ok(doc.raiz.textContent.includes('Painel do jornalista'));
  assert.ok(doc.raiz.textContent.includes('Nova notícia'));
  assert.ok(!doc.raiz.textContent.includes('Central de comando'));
});

test('sessão de membro já salva abre o site direto', async () => {
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'membro'}), config: CONFIG_REAL});
  await esperar();
  assert.ok(doc.raiz.textContent.includes('Membros do clã'));
});

test('membro que toca 5 vezes no emblema vê só o login do líder, nunca o painel', async () => {
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'membro'}), config: CONFIG_REAL});
  await esperar();
  await tocarNoEmblema(doc);
  assert.equal(doc.modal.hidden, false);
  assert.ok(doc.modal.textContent.includes('Acesso do líder'));
  assert.ok(!doc.raiz.textContent.includes('Painel do líder'));
});

test('líder que toca 5 vezes no emblema abre o painel do líder', async () => {
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'lider'}), config: CONFIG_REAL});
  await esperar();
  await tocarNoEmblema(doc);
  const texto = doc.raiz.textContent;
  assert.ok(texto.includes('Painel do líder'));
  assert.ok(texto.includes('Configurações do clã'));
  assert.ok(texto.includes('Acesso de jornalistas'));
  assert.ok(texto.includes('Authentication → Users'));
});

test('aba Anúncios lista os anúncios, o fixado e as imagens do banco', async () => {
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'membro'}), config: CONFIG_REAL});
  await esperar();
  await botao(doc, 'Anúncios').click();
  await esperar();
  const texto = doc.raiz.textContent;
  assert.ok(texto.includes('Portal de anúncios'));
  assert.ok(texto.includes('TESTE 123'));
  assert.ok(texto.includes('Guerra de sábado'));
  assert.ok(texto.includes('Fixado'));
  const endereços = doc.querySelectorAll('img').map(i => i.attrs.src).filter(Boolean);
  assert.ok(endereços.some(s => s.startsWith('https://abc.supabase.co/storage/v1/object/public/anuncios/')));
});

test('filtro de categoria mostra só os anúncios da categoria escolhida', async () => {
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'membro'}), config: CONFIG_REAL});
  await esperar();
  await botao(doc, 'Anúncios').click();
  await esperar();
  await botao(doc, 'Guerra').click();
  await esperar();
  const texto = doc.raiz.textContent;
  assert.ok(texto.includes('Guerra de sábado'));
  assert.ok(!texto.includes('TESTE 123'));
});

test('busca de membros filtra a lista e avisa quando ninguém é encontrado', async () => {
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'membro'}), config: CONFIG_REAL});
  await esperar();
  const busca = doc.querySelector('input[type=search]');
  busca.value = 'zzz';
  await busca.disparar('input');
  assert.ok(doc.raiz.textContent.includes('Nenhum membro encontrado.'));
});

test('configurações abrem e o botão Sair mantém o site público', async () => {
  const log = [];
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'membro', log}), config: CONFIG_REAL});
  await esperar();
  await doc.querySelector('button[aria-label=Configurações]').click();
  assert.equal(doc.modal.hidden, false);
  assert.ok(doc.modal.textContent.includes('Estas preferências ficam salvas'));
  await botao(doc, 'Sair deste navegador').click();
  await esperar();
  assert.ok(log.includes('logout'));
  assert.ok(doc.raiz.textContent.includes('Membros do clã'));
});

test('líder: publicar sem título mostra aviso e não grava nada', async () => {
  const log = [];
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'lider', log}), config: CONFIG_REAL});
  await esperar();
  await tocarNoEmblema(doc);
  await formulario(doc, 'Nova publicação').disparar('submit');
  await esperar();
  assert.ok(doc.toast.textContent.includes('Preencha o título e o texto.'));
  assert.equal(log.filter(x => x.startsWith('news:')).length, 0);
});

test('líder adiciona um membro pelo painel e o banco recebe a gravação', async () => {
  const log = [];
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'lider', log}), config: CONFIG_REAL});
  await esperar();
  await tocarNoEmblema(doc);
  doc.querySelector('input[aria-label=Nick do membro]').value = 'NovoJogador';
  await formulario(doc, 'Adicionar membro').disparar('submit');
  await esperar();
  assert.ok(log.includes('members:insert'));
  assert.ok(doc.toast.textContent.includes('Membro adicionado.'));
});

test('painel de líder mostra a configuração de acesso de jornalistas', async () => {
  const log = [];
  const {doc} = carregarSite({sb: criarSb({sessao: {user: {}}, papel: 'lider', log}), config: CONFIG_REAL});
  await esperar();
  await tocarNoEmblema(doc);
  assert.ok(doc.raiz.textContent.includes('Acesso de jornalistas'));
  assert.ok(doc.raiz.textContent.includes('jornalista@exemplo.com'));
});

test('segurança: o site nunca usa innerHTML, eval nem document.write', () => {
  for (const f of ['js/dados.js', 'js/app.js']) {
    // confere só o código que roda: comentários de bloco e de linha são ignorados
    const código = arquivo(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    for (const proibido of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function']) {
      assert.ok(!código.includes(proibido), `${f} não pode usar ${proibido}`);
    }
  }
});
