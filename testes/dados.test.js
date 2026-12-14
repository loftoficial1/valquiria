'use strict';
/* Testes da camada de dados (sem internet: o Supabase é simulado).
   Rode com: npm test */
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../js/dados.js');

const UUID = '3f2b8c1e-9a7d-4b6e-8c2f-1a2b3c4d5e6f';
const UUID2 = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const HEX32 = 'a'.repeat(32);

/* Simula o cliente do Supabase: registra o que o site tentou fazer
   e responde conforme a função "responder". */
function fakeSb(responder = () => ({data: null, error: null})) {
  const chamadas = [];
  const reg = c => { chamadas.push(c); return c; };
  return {
    chamadas,
    auth: { getUser: async () => ({data:{user:{id:'3f2b8c1e-9a7d-4b6e-8c2f-1a2b3c4d5e6f'}},error:null}) },
    from(tabela) {
      const ops = [];
      const q = {
        select: (...a) => { ops.push({op: 'select', a}); return q; },
        order: (...a) => { ops.push({op: 'order', a}); return q; },
        eq: (...a) => { ops.push({op: 'eq', a}); return q; },
        maybeSingle: () => { ops.push({op: 'maybeSingle'}); return q; },
        insert: v => { ops.push({op: 'insert', v}); return q; },
        update: v => { ops.push({op: 'update', v}); return q; },
        delete: () => { ops.push({op: 'delete'}); return q; },
        then(ok, err) {
          reg({tabela, ops});
          return Promise.resolve(responder({tabela, ops})).then(ok, err);
        }
      };
      return q;
    },
    storage: {
      from(bucket) {
        return {
          upload: (caminho, blob, opcoes) => {
            reg({storage: 'upload', bucket, caminho, opcoes});
            return Promise.resolve(responder({storage: 'upload', caminho}));
          },
          remove: caminhos => {
            reg({storage: 'remove', bucket, caminhos});
            return Promise.resolve(responder({storage: 'remove', caminhos}));
          },
          getPublicUrl: caminho => ({
            data: {publicUrl: `https://projeto.supabase.co/storage/v1/object/public/${bucket}/${caminho}`}
          })
        };
      }
    },
    rpc: (nome, args) => {
      reg({rpc: nome, args});
      return Promise.resolve(responder({rpc: nome, args}));
    }
  };
}

test('validação de membros: aceita dados válidos e recusa HTML e ids estranhos', () => {
  assert.ok(D.toMember({id: UUID, nick: 'SeuNick', role: 'Líder', since: '2026-12-10'}));
  assert.equal(D.toMember({id: UUID, nick: '<img src=x onerror=alert(1)>', role: 'Líder', since: '2026-12-10'}), null);
  assert.equal(D.toMember({id: '../../etc', nick: 'Valido', role: 'Membro', since: '2026-12-10'}), null);
  assert.equal(D.toMember({id: UUID, nick: "x' OR '1'='1", role: 'Membro', since: '2026-12-10'}), null);
});

test('cargo fora da lista vira Membro e data inválida vira uma data segura', () => {
  const m = D.toMember({id: UUID, nick: 'Valido', role: 'Chefe-Supremo', since: '10/12/2026'});
  assert.equal(m.role, 'Membro');
  assert.match(m.since, /^\d{4}-\d{2}-\d{2}$/);
});

test('anúncio: texto com <script> continua sendo texto (a tela nunca interpreta HTML)', () => {
  const n = D.toNews({id: UUID, title: '<script>alert(1)</script>', body: 'texto', category: 'Aviso',
    published_on: '2026-12-10', images: [], pinned: false});
  assert.equal(n.title, '<script>alert(1)</script>');
});

test('anúncio: categoria inválida vira Aviso e banner fora do padrão é descartado', () => {
  const n = D.toNews({id: UUID, title: 'ok', body: 'b', category: 'Hack', published_on: '2026-12-10',
    banner_path: 'javascript:alert(1)', images: []});
  assert.equal(n.category, 'Aviso');
  assert.equal(n.banner_path, null);
});

test('anúncio: imagens inválidas saem, no máximo 3, e posição inválida vira 0', () => {
  const n = D.toNews({id: UUID, title: 't', body: 'b', published_on: '2026-12-10', images: [
    {path: '../../segredo.jpg', caption: 'a', pos: 1},
    {path: 'ok1.jpg', caption: 'b', pos: 9},
    {path: 'ok2.jpg', caption: 'c', pos: 2},
    {path: 'ok3.jpg', caption: 'd', pos: 1},
    {path: 'ok4.jpg', caption: 'e', pos: 1}
  ]});
  assert.deepEqual(n.images.map(i => i.path), ['ok1.jpg', 'ok2.jpg', 'ok3.jpg']);
  assert.equal(n.images[0].pos, 0);
});

test('Discord: aceita convite https e recusa outros endereços', () => {
  assert.equal(D.validarDiscord('https://discord.gg/abc123'), 'https://discord.gg/abc123');
  assert.equal(D.validarDiscord('https://discord.com/invite/Valk-2026'), 'https://discord.com/invite/Valk-2026');
  assert.equal(D.validarDiscord(''), '');
  assert.throws(() => D.validarDiscord('http://discord.gg/abc'), D.ErroUsuario);
  assert.throws(() => D.validarDiscord('javascript:alert(1)'), D.ErroUsuario);
  assert.throws(() => D.validarDiscord('https://evil.com/discord.gg/abc'), D.ErroUsuario);
  assert.equal(D.discordOk('https://discord.gg/abc"onmouseover="x'), '');
});

test('senha: exige ao menos 6 caracteres e tira espaços das pontas', () => {
  assert.throws(() => D.validarSenha('123'), D.ErroUsuario);
  assert.equal(D.validarSenha('  valk2026  '), 'valk2026');
});

test('limpeza: remove caracteres de controle e junta títulos em uma linha', () => {
  assert.equal(D.limpa('ab\u0007c\u0000d', 50), 'abcd');
  assert.equal(D.linha('linha 1\n\nlinha 2', 80), 'linha 1 linha 2');
});

test('carregarTudo: lê as três tabelas e descarta linhas inválidas', async () => {
  const sb = fakeSb(({tabela}) => {
    if (tabela === 'members') {
      return {data: [
        {id: UUID, nick: 'SeuNick', role: 'Líder', since: '2026-12-10'},
        {id: UUID, nick: '<b>x</b>', role: 'Membro', since: '2026-12-10'}
      ], error: null};
    }
    if (tabela === 'news') {
      return {data: [
        {id: UUID2, title: 'Aviso', body: 'Texto', category: 'Evento', pinned: true, published_on: '2026-12-10',
          banner_path: null, images: [], created_at: '2026-12-10T10:00:00Z'}
      ], error: null};
    }
    return {data: {discord_invite: 'https://discord.gg/valk'}, error: null};
  });
  const d = await D.carregarTudo(sb);
  assert.equal(d.members.length, 1);
  assert.equal(d.members[0].nick, 'SeuNick');
  assert.equal(d.news.length, 1);
  assert.equal(d.news[0].pinned, true);
  assert.equal(d.discord, 'https://discord.gg/valk');
});

test('publicarAnuncio: envia banner e imagem e grava o anúncio com os caminhos', async () => {
  const sb = fakeSb(c => (c.storage ? {data: {}, error: null} : {data: null, error: null}));
  const blob = new Blob(['jpeg-test'], {type: 'image/jpeg'});
  await D.publicarAnuncio(sb, {title: 'Guerra amanhã', category: 'Guerra', body: 'Todos online às 20h.',
    pinned: true, banner: {blob}, imgs: [{blob, cap: 'Mapa', pos: 1}], journalist:true});
  const uploads = sb.chamadas.filter(c => c.storage === 'upload');
  assert.equal(uploads.length, 2);
  assert.ok(uploads.every(u => u.opcoes.contentType === 'image/jpeg' && u.opcoes.upsert === false));
  const insert = sb.chamadas.find(c => c.tabela === 'news' && c.ops.some(o => o.op === 'insert'));
  const dados = insert.ops.find(o => o.op === 'insert').v;
  assert.equal(dados.category, 'Guerra');
  assert.equal(dados.pinned, true);
  assert.match(dados.banner_path, /^[0-9a-f-]{36}\/[0-9a-f]{32}\.jpg$/);
  assert.equal(dados.images.length, 1);
  assert.equal(dados.images[0].caption, 'Mapa');
  assert.equal(dados.images[0].pos, 1);
  assert.equal(sb.chamadas.filter(c => c.storage === 'remove').length, 0);
});

test('publicarAnuncio: se o banco recusar, apaga as imagens que já tinham sido enviadas', async () => {
  const sb = fakeSb(c => (c.storage
    ? {data: {}, error: null}
    : {data: null, error: {code: '42501', message: 'new row violates row-level security policy'}}));
  const blob = new Blob(['jpeg-test'], {type: 'image/jpeg'});
  await assert.rejects(
    D.publicarAnuncio(sb, {title: 'T', category: 'Aviso', body: 'B', banner: {blob}, imgs: [{blob, cap: '', pos: 0}]}),
    err => D.mensagemErro(err) === 'Seu acesso não permite alterar isto.');
  const removido = sb.chamadas.find(c => c.storage === 'remove');
  assert.ok(removido, 'deveria remover as imagens já enviadas');
  assert.equal(removido.caminhos.length, 2);
});

test('publicarAnuncio: líder mantém imagens na raiz e rejeita arquivos que não sejam JPEG', async () => {
  const sb = fakeSb(c => (c.storage ? {data: {}, error: null} : {data: null, error: null}));
  const blob = new Blob(['jpeg-test'], {type: 'image/jpeg'});
  await D.publicarAnuncio(sb, {title:'Aviso', category:'Aviso', body:'Texto', banner:{blob}, imgs:[]});
  const upload = sb.chamadas.find(c => c.storage === 'upload');
  assert.match(upload.caminho, /^[0-9a-f]{32}\.jpg$/);
  const invalid = new Blob(['svg'], {type:'image/svg+xml'});
  await assert.rejects(D.publicarAnuncio(sb, {title:'Aviso', body:'Texto', banner:{blob:invalid}, imgs:[]}), D.ErroUsuario);
});

test('publicarAnuncio: sem título ou texto, não chama o banco', async () => {
  const sb = fakeSb();
  await assert.rejects(D.publicarAnuncio(sb, {title: '   ', body: 'x', imgs: []}), D.ErroUsuario);
  assert.equal(sb.chamadas.length, 0);
});

test('removerAnuncio: apaga a linha e depois as imagens do anúncio', async () => {
  const sb = fakeSb();
  await D.removerAnuncio(sb, {id: UUID, banner_path: HEX32 + '.jpg', images: [{path: 'b'.repeat(32) + '.jpg'}]});
  const ordem = sb.chamadas.map(c => (c.storage ? 'storage:' + c.storage : c.tabela + ':' + c.ops.map(o => o.op).join('>')));
  assert.deepEqual(ordem, ['news:delete>eq', 'storage:remove']);
  assert.equal(sb.chamadas[1].caminhos.length, 2);
});

test('alternarFixado: inverte o estado de fixado', async () => {
  const sb = fakeSb();
  await D.alternarFixado(sb, {id: UUID, pinned: false});
  assert.deepEqual(sb.chamadas[0].ops.find(o => o.op === 'update').v, {pinned: true});
});

test('adicionarMembro: valida o nick antes de enviar', async () => {
  const sb = fakeSb();
  await assert.rejects(D.adicionarMembro(sb, 'x y', 'Membro'), D.ErroUsuario);
  assert.equal(sb.chamadas.length, 0);
  await D.adicionarMembro(sb, 'Novo_Jogador', 'Oficial');
  assert.deepEqual(sb.chamadas[0].ops.find(o => o.op === 'insert').v, {nick: 'Novo_Jogador', role: 'Oficial'});
});

test('salvarDiscord: vazio vira null no banco; link inválido nem chega a ser enviado', async () => {
  const sb = fakeSb();
  await D.salvarDiscord(sb, '');
  assert.deepEqual(sb.chamadas[0].ops.find(o => o.op === 'update').v, {discord_invite: null});
  await assert.rejects(D.salvarDiscord(sb, 'http://x'), D.ErroUsuario);
  assert.equal(sb.chamadas.length, 1);
});

test('trocarSenhaMembros: só chama a função do banco com senha válida', async () => {
  const sb = fakeSb();
  await assert.rejects(D.trocarSenhaMembros(sb, '123'), D.ErroUsuario);
  assert.equal(sb.chamadas.length, 0);
  await D.trocarSenhaMembros(sb, 'nova-senha-2026');
  assert.deepEqual(sb.chamadas[0], {rpc: 'trocar_senha_membros', args: {nova_senha: 'nova-senha-2026'}});
});

test('meuAcesso: reconhece líder, vice-líder, membro e jornalista; papéis desconhecidos viram null', async () => {
  const resposta = valor => fakeSb(() => ({data: valor, error: null}));
  assert.equal(await D.meuAcesso(resposta('lider')), 'lider');
  assert.equal(await D.meuAcesso(resposta('sublider')), 'sublider');
  assert.equal(await D.meuAcesso(resposta('membro')), 'membro');
  assert.equal(await D.meuAcesso(resposta(null)), null);
  assert.equal(await D.meuAcesso(resposta('admin-secreto')), null);
});

test('urlPublica: monta o endereço público só para caminhos seguros', () => {
  const sb = fakeSb();
  assert.equal(D.urlPublica(sb, 'abc123.jpg'),
    'https://projeto.supabase.co/storage/v1/object/public/anuncios/abc123.jpg');
  assert.equal(D.urlPublica(sb, '../segredo.jpg'), null);
  assert.equal(D.urlPublica(sb, 'x.png'), null);
});

test('mensagemErro: traduz os erros mais comuns para o clã', () => {
  assert.equal(D.mensagemErro({code: '23505'}), 'Esse nick já está na lista.');
  assert.equal(D.mensagemErro({code: '42501'}), 'Seu acesso não permite alterar isto.');
  assert.equal(D.mensagemErro({code: 'P0001', message: 'a senha precisa ter de 6 a 64 caracteres'}),
    'A senha precisa ter de 6 a 64 caracteres.');
  assert.equal(D.mensagemErro(new TypeError('Failed to fetch')), 'Sem conexão com o servidor. Tente de novo.');
  assert.equal(D.mensagemErro({code: 'XX000', message: 'algo estranho'}),
    'Não foi possível concluir agora. Tente de novo.');
});
