/* ============================================================
   Camada de dados do site Valkiria.
   Valida tudo que entra e sai do banco e conversa com o Supabase.
   Não mexe na tela. Funciona no navegador e nos testes (Node).
   ============================================================ */
(function (raiz, fabrica) {
  const api = fabrica();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else raiz.ValkDados = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const RANK = ['Líder', 'Vice-líder', 'Oficial', 'Membro', 'Recruta'];
  const CATS = ['Aviso', 'Evento', 'Guerra', 'Recrutamento'];
  const BUCKET = 'anuncios';
  const RX = {
    uuid: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    nick: /^[A-Za-z0-9_.]{3,16}$/,
    data: /^\d{4}-\d{2}-\d{2}$/,
    arquivo: /^[A-Za-z0-9][A-Za-z0-9_/-]{0,120}\.jpg$/,
    discord: /^https:\/\/(?:discord\.gg|discord\.com\/invite)\/[A-Za-z0-9-]{2,32}$/
  };

  class ErroUsuario extends Error {}

  /* ----- limpeza e validação: nada entra na tela sem passar por aqui ----- */
  const limpa = (v, max) => String(v == null ? '' : v)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\r\n?/g, '\n').trim().slice(0, max);
  const linha = (v, max) => limpa(v, max).replace(/\s*\n\s*/g, ' ');
  const dataOk = v => (typeof v === 'string' && RX.data.test(v) && !isNaN(Date.parse(v))) ? v : null;
  const arquivoOk = v => (typeof v === 'string' && RX.arquivo.test(v)) ? v : null;
  const cargoOk = v => (RANK.includes(v) ? v : 'Membro');
  const categoriaOk = v => (CATS.includes(v) ? v : 'Aviso');
  const posOk = v => ([0, 1, 2].includes(v) ? v : 0);
  const discordOk = v => (typeof v === 'string' && RX.discord.test(v) ? v : '');

  function validarDiscord(v) {
    const link = limpa(v, 120);
    if (link && !RX.discord.test(link)) {
      throw new ErroUsuario('Link inválido. Use https://discord.gg/... ou https://discord.com/invite/...');
    }
    return link;
  }
  function validarSenha(v) {
    const senha = limpa(v, 64);
    if (senha.length < 6) throw new ErroUsuario('Use ao menos 6 caracteres.');
    return senha;
  }
  function validarNick(v) {
    const nick = linha(v, 16);
    if (!RX.nick.test(nick)) throw new ErroUsuario('Nick inválido: use de 3 a 16 letras, números, _ ou ponto.');
    return nick;
  }
  function aleatorio() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  /* ----- linhas do banco -> dados seguros para a tela ----- */
  function toMember(r) {
    if (!r || !RX.uuid.test(r.id) || typeof r.nick !== 'string' || !RX.nick.test(r.nick)) return null;
    return {id: r.id, nick: r.nick, role: cargoOk(r.role), since: dataOk(r.since) || '2026-01-01', photo_path: arquivoOk(r.photo_path)};
  }
  function toNews(r) {
    if (!r || !RX.uuid.test(r.id)) return null;
    const title = linha(r.title, 80), body = limpa(r.body, 3000);
    if (!title || !body) return null;
    const images = (Array.isArray(r.images) ? r.images : [])
      .map(m => ({path: arquivoOk(m && m.path), caption: linha(m && m.caption, 90), pos: posOk(m && m.pos)}))
      .filter(m => m.path)
      .slice(0, 3);
    return {
      id: r.id,
      title,
      body,
      category: categoriaOk(r.category),
      pinned: r.pinned === true,
      published_on: dataOk(r.published_on) || '2026-01-01',
      created: Date.parse(r.created_at) || 0,
      banner_path: arquivoOk(r.banner_path),
      images
    };
  }

  /* ----- leitura ----- */
  async function carregarTudo(sb) {
    const [membros, anuncios, config] = await Promise.all([
      sb.from('members').select('id, nick, role, since, photo_path').order('nick', {ascending: true}),
      sb.from('news')
        .select('id, title, body, category, pinned, published_on, banner_path, images, created_at')
        .order('pinned', {ascending: false})
        .order('created_at', {ascending: false}),
      sb.from('site_config').select('discord_invite').eq('id', 1).maybeSingle()
    ]);
    for (const r of [membros, anuncios, config]) if (r && r.error) throw r.error;
    return {
      members: (membros.data || []).map(toMember).filter(Boolean),
      news: (anuncios.data || []).map(toNews).filter(Boolean),
      discord: config.data ? discordOk(config.data.discord_invite) : ''
    };
  }

  /* Endereço público de uma imagem. Só aceita caminhos seguros e endereços https. */
  function urlPublica(sb, caminho) {
    if (!arquivoOk(caminho)) return null;
    const r = sb.storage.from(BUCKET).getPublicUrl(caminho);
    const url = r && r.data && r.data.publicUrl;
    return typeof url === 'string' && url.startsWith('https://') ? url : null;
  }

  function urlFotoPublica(sb, caminho) {
    if (!arquivoOk(caminho)) return null;
    const {data} = sb.storage.from('fotos-membros').getPublicUrl(caminho);
    const url = data && data.publicUrl;
    return typeof url === 'string' && url.startsWith('https://') ? url : null;
  }

  async function salvarFotoMembro(sb, membro, blob) {
    if (!membro || !RX.uuid.test(membro.id)) {
      throw new ErroUsuario('Membro inválido.');
    }
    if (typeof Blob === 'undefined' || !(blob instanceof Blob) || blob.type !== 'image/jpeg') {
      throw new ErroUsuario('Imagem inválida.');
    }
    if (blob.size < 1 || blob.size > 5 * 1024 * 1024) {
      throw new ErroUsuario('A foto deve ter no máximo 5 MB.');
    }

    const caminho = aleatorio() + '.jpg';
    const {error: uploadError} = await sb.storage.from('fotos-membros').upload(caminho, blob, {
      contentType: 'image/jpeg', cacheControl: '31536000', upsert: false
    });
    if (uploadError) throw uploadError;

    const {error: updateError} = await sb.rpc('atualizar_foto_membro', {
      p_member_id: membro.id,
      p_foto_path: caminho
    });
    if (updateError) {
      await sb.storage.from('fotos-membros').remove([caminho]);
      throw updateError;
    }

    if (membro.photo_path && membro.photo_path !== caminho) {
      await sb.storage.from('fotos-membros').remove([membro.photo_path]);
    }
  }

  /* Nível de acesso da conta logada: líder, vice-líder, membro ou null. */
  async function meuAcesso(sb) {
    const {data, error} = await sb.rpc('meu_acesso');
    if (error) throw error;
    return ['lider', 'sublider', 'membro'].includes(data) ? data : null;
  }

  /* ----- escritas: o banco só aceita se a conta for de líder (regra no próprio banco) ----- */
  async function enviarImagem(sb, blob, enviados) {
    const caminho = aleatorio() + '.jpg';
    const {error} = await sb.storage.from(BUCKET).upload(caminho, blob, {
      contentType: 'image/jpeg', cacheControl: '31536000', upsert: false
    });
    if (error) throw error;
    enviados.push(caminho);
    return caminho;
  }

  async function publicarAnuncio(sb, f) {
    const title = linha(f.title, 80), body = limpa(f.body, 3000);
    if (!title || !body) throw new ErroUsuario('Preencha o título e o texto.');
    const enviados = [];
    try {
      const banner_path = f.banner ? await enviarImagem(sb, f.banner.blob, enviados) : null;
      const images = [];
      for (const img of (f.imgs || []).slice(0, 3)) {
        images.push({
          path: await enviarImagem(sb, img.blob, enviados),
          caption: linha(img.cap, 90),
          pos: posOk(img.pos)
        });
      }
      const {error} = await sb.from('news').insert({
        title, body, category: categoriaOk(f.category), pinned: f.pinned === true, banner_path, images
      });
      if (error) throw error;
    } catch (e) {
      if (enviados.length) {
        try { await sb.storage.from(BUCKET).remove(enviados); } catch (x) { /* o erro principal é o que importa */ }
      }
      throw e;
    }
  }

  async function removerAnuncio(sb, p) {
    if (!RX.uuid.test(p.id)) throw new ErroUsuario('Anúncio inválido.');
    const {error} = await sb.from('news').delete().eq('id', p.id);
    if (error) throw error;
    const caminhos = [p.banner_path, ...(p.images || []).map(i => i.path)].filter(Boolean);
    if (caminhos.length) {
      try { await sb.storage.from(BUCKET).remove(caminhos); } catch (e) { /* o anúncio já foi removido */ }
    }
  }

  async function alternarFixado(sb, p) {
    if (!RX.uuid.test(p.id)) throw new ErroUsuario('Anúncio inválido.');
    const {error} = await sb.from('news').update({pinned: !p.pinned}).eq('id', p.id);
    if (error) throw error;
  }

  async function adicionarMembro(sb, nick, role) {
    const n = validarNick(nick);
    const {error} = await sb.from('members').insert({nick: n, role: cargoOk(role)});
    if (error) throw error;
  }

  async function removerMembro(sb, id) {
    if (!RX.uuid.test(id)) throw new ErroUsuario('Membro inválido.');
    const {error} = await sb.from('members').delete().eq('id', id);
    if (error) throw error;
  }

  async function salvarDiscord(sb, v) {
    const link = validarDiscord(v);
    const {error} = await sb.from('site_config').update({discord_invite: link || null}).eq('id', 1);
    if (error) throw error;
  }

  /* A troca da senha dos membros é feita por uma função do banco (só o líder consegue). */
  async function trocarSenhaMembros(sb, v) {
    const senha = validarSenha(v);
    const {error} = await sb.rpc('trocar_senha_membros', {nova_senha: senha});
    if (error) throw error;
  }

  /* Extrai a mensagem devolvida pela Edge Function sem expor detalhes internos. */
  async function chamarRecrutamento(sb, body) {
    const {data, error} = await sb.functions.invoke('recrutamento', {body});
    if (error) {
      let detalhe = '';
      try {
        const resposta = error.context && typeof error.context.clone === 'function' ? error.context.clone() : error.context;
        const payload = resposta && typeof resposta.json === 'function' ? await resposta.json() : null;
        detalhe = payload && payload.error ? String(payload.error) : '';
      } catch (e) { /* usa a mensagem genérica abaixo */ }
      throw new ErroUsuario(detalhe || 'Não foi possível comunicar com o sistema de recrutamento.');
    }
    if (!data || data.ok !== true) throw new ErroUsuario((data && data.error) || 'Não foi possível concluir a operação.');
    return data;
  }

  /* ----- recrutamento: Edge Function pública com validação no servidor ----- */
  async function enviarCandidatura(sb, f) {
    const nick = validarNick(f.nick);
    const discord = linha(f.discord, 80);
    const reason = limpa(f.reason, 700);
    if (!discord || discord.length < 2) throw new ErroUsuario('Informe seu usuário do Discord.');
    if (!reason || reason.length < 20) throw new ErroUsuario('Explique por que deseja entrar (mínimo de 20 caracteres).');
    return chamarRecrutamento(sb, {action: 'submit', nick, discord, reason, website: limpa(f.website, 120)});
  }

  async function listarCandidaturas(sb) {
    const data = await chamarRecrutamento(sb, {action: 'list'});
    return Array.isArray(data.applications) ? data.applications : [];
  }

  async function decidirCandidatura(sb, id, status) {
    if (!RX.uuid.test(id) || !['approved', 'rejected'].includes(status)) throw new ErroUsuario('Candidatura inválida.');
    return chamarRecrutamento(sb, {action: 'decide', id, status});
  }

  /* Mensagem curta e segura para mostrar ao clã (nunca mostra detalhes técnicos). */
  function mensagemErro(e) {
    if (e instanceof ErroUsuario) return e.message;
    const codigo = e && e.code;
    const texto = String((e && e.message) || '');
    if (codigo === '23505') return 'Esse nick já está na lista.';
    if (codigo === '23514') return 'Algum dado está fora do formato permitido.';
    if (codigo === '42501' || /row-level security/i.test(texto)) return 'Seu acesso não permite alterar isto.';
    if (codigo === 'P0001') {
      return /senha/i.test(texto) ? 'A senha precisa ter de 6 a 64 caracteres.' : 'Ação não permitida para a sua conta.';
    }
    if (/failed to fetch|network/i.test(texto)) return 'Sem conexão com o servidor. Tente de novo.';
    return 'Não foi possível concluir agora. Tente de novo.';
  }

  return {
    RANK, CATS, BUCKET, RX, ErroUsuario,
    limpa, linha, validarDiscord, validarSenha, validarNick, discordOk,
    toMember, toNews, carregarTudo, urlPublica, urlFotoPublica, meuAcesso,
    publicarAnuncio, removerAnuncio, alternarFixado, adicionarMembro, removerMembro,
    salvarDiscord, trocarSenhaMembros, enviarCandidatura, listarCandidaturas,
    decidirCandidatura, mensagemErro, salvarFotoMembro
  };
});
