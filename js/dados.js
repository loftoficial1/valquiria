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
  const cargoOk = (v, extras=[]) => (RANK.includes(v) || extras.includes(v) ? v : 'Membro');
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
  function toMember(r, extras=[]) {
    if (!r || !RX.uuid.test(r.id) || typeof r.nick !== 'string' || !RX.nick.test(r.nick)) return null;
    return {id: r.id, nick: r.nick, role: cargoOk(r.role, extras), since: dataOk(r.since) || '2026-01-01', photo_path: arquivoOk(r.photo_path)};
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
      author_id: typeof r.author_id === 'string' ? r.author_id : null,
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
    const opcional = async q => { try { return await q; } catch(e) { return {data:[],error:null}; } };
    const [membros, anuncios, config, cargos, aliados, aliadosMembros] = await Promise.all([
      sb.from('members').select('id, nick, role, since, photo_path').order('nick', {ascending: true}),
      sb.from('news')
        .select('id, author_id, title, body, category, pinned, published_on, banner_path, images, created_at')
        .order('pinned', {ascending: false})
        .order('created_at', {ascending: false}),
      sb.from('site_config').select('discord_invite, recruitment_enabled').eq('id', 1).maybeSingle(),
      opcional(sb.from('custom_roles').select('id,name,color,style').order('sort_order')),
      opcional(sb.from('allied_clans').select('id,name,tag,image_path,color,icon').order('name')),
      opcional(sb.from('allied_members').select('id,clan_id,nick,role,photo_path,since').order('nick'))
    ]);
    for (const r of [membros, anuncios, config, cargos, aliados, aliadosMembros]) if (r && r.error) throw r.error;
    return {
      members: (membros.data || []).map(r=>toMember(r,(Array.isArray(cargos.data)?cargos.data:[]).map(x=>x.name))).filter(Boolean),
      news: (anuncios.data || []).map(toNews).filter(Boolean),
      discord: config.data ? discordOk(config.data.discord_invite) : '',
      recruitmentEnabled: config.data ? config.data.recruitment_enabled !== false : true,
      roles: (Array.isArray(cargos.data) ? cargos.data : []).map(x => ({id:x.id,name:x.name,color:x.color,style:x.style})),
      allies: (Array.isArray(aliados.data) ? aliados.data : []).map(x => ({id:x.id,name:x.name,tag:x.tag,image_path:x.image_path,color:x.color,icon:x.icon})),
      alliedMembers: Array.isArray(aliadosMembros.data) ? aliadosMembros.data : []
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
    return ['lider', 'sublider', 'membro', 'jornalista'].includes(data) ? data : null;
  }

  /* ----- escritas: o banco só aceita se a conta for de líder (regra no próprio banco) ----- */
  async function enviarImagem(sb, blob, enviados, ownerId) {
    if (!(blob instanceof Blob) || blob.type !== 'image/jpeg' || blob.size < 1 || blob.size > 5 * 1024 * 1024) {
      throw new ErroUsuario('Imagem inválida. Envie uma imagem JPEG de até 5 MB.');
    }
    const caminho = (ownerId ? ownerId + '/' : '') + aleatorio() + '.jpg';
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
      const {data: authData, error: authError} = await sb.auth.getUser();
      if (authError || !authData || !authData.user || !RX.uuid.test(authData.user.id)) {
        throw new ErroUsuario('Entre novamente para publicar a notícia.');
      }
      const authorId = authData.user.id;
      // Jornalistas ficam isolados em sua pasta; uploads da liderança preservam o caminho legado.
      const storageOwner = f.journalist === true ? authorId : null;
      const banner_path = f.banner ? await enviarImagem(sb, f.banner.blob, enviados, storageOwner) : null;
      const images = [];
      for (const img of (f.imgs || []).slice(0, 3)) {
        images.push({
          path: await enviarImagem(sb, img.blob, enviados, storageOwner),
          caption: linha(img.cap, 90),
          pos: posOk(img.pos)
        });
      }
      const {error} = await sb.from('news').insert({
        title, body, category: categoriaOk(f.category), pinned: f.pinned === true, author_id: authorId, banner_path, images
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
    const {error} = await sb.from('members').insert({nick: n, role: RANK.includes(role)||/^[\p{L}0-9 _-]{2,24}$/u.test(String(role||'')) ? role : 'Membro'});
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

  async function trocarSenhaPadraoMembros(sb, v) {
    const senha = validarSenha(v);
    const {error} = await sb.rpc('trocar_senha_padrao_membros', {p_password: senha});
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
    const discord = linha(f.discord, 40).replace(/^@+/, '');
    const reason = limpa(f.reason, 700);
    if (!/^[a-zA-Z0-9_.]{2,32}$/.test(discord)) throw new ErroUsuario('Informe seu @ do Discord. Exemplo: @usuario.');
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

  async function adicionarCargo(sb, name, color, style) {
    const n = linha(name, 24); if (!n || !/^[\p{L}0-9 _-]{2,24}$/u.test(n)) throw new ErroUsuario('Nome de cargo inválido.');
    const {error}=await sb.from('custom_roles').insert({name:n,color:/^#[0-9a-f]{6}$/i.test(color)?color:'#888888',style:['solid','outline','glow'].includes(style)?style:'solid'}); if(error) throw error;
  }
  async function removerCargo(sb,id) { const {error}=await sb.from('custom_roles').delete().eq('id',id); if(error) throw error; }
  async function adicionarAliado(sb,name,tag,color,icon) { const n=linha(name,40),t=linha(tag,8); if(!n||!t) throw new ErroUsuario('Informe o nome e a tag do clã aliado.'); const {error}=await sb.from('allied_clans').insert({name:n,tag:t,color:/^#[0-9a-f]{6}$/i.test(color)?color:'#d97706',icon:linha(icon,4)||'⚔️'}); if(error) throw error; }
  async function salvarImagemAliado(sb,clan,blob){if(!clan||!RX.uuid.test(clan.id)||!(blob instanceof Blob)||blob.type!=='image/jpeg'||blob.size>5*1024*1024)throw new ErroUsuario('Imagem inválida ou maior que 5 MB.');const path=aleatorio()+'.jpg';const {error:u}=await sb.storage.from('fotos-membros').upload(path,blob,{contentType:'image/jpeg',upsert:false});if(u)throw u;const {error}=await sb.from('allied_clans').update({image_path:path}).eq('id',clan.id);if(error){await sb.storage.from('fotos-membros').remove([path]);throw error;}if(clan.image_path)await sb.storage.from('fotos-membros').remove([clan.image_path]);}
  async function atualizarAliado(sb,id,fields){const clean={name:linha(fields.name,40),tag:linha(fields.tag,8),color:/^#[0-9a-f]{6}$/i.test(fields.color)?fields.color:'#d97706',icon:linha(fields.icon,4)||'⚔️'};const {error}=await sb.from('allied_clans').update(clean).eq('id',id);if(error)throw error;}
  async function removerAliado(sb,id) { const {error}=await sb.from('allied_clans').delete().eq('id',id); if(error) throw error; }
  async function adicionarMembroAliado(sb,clan_id,nick,role) { const n=validarNick(nick); const {error}=await sb.from('allied_members').insert({clan_id,nick:n,role:linha(role,24)||'Membro'}); if(error) throw error; }
  async function salvarFotoMembroAliado(sb, membro, blob) {
    if (!membro || !RX.uuid.test(membro.id)) throw new ErroUsuario('Membro aliado inválido.');
    if (typeof Blob === 'undefined' || !(blob instanceof Blob) || blob.type !== 'image/jpeg' || blob.size < 1 || blob.size > 5 * 1024 * 1024) throw new ErroUsuario('Imagem inválida ou maior que 5 MB.');
    const caminho = aleatorio() + '.jpg';
    const {error: uploadError} = await sb.storage.from('fotos-membros').upload(caminho, blob, {contentType:'image/jpeg',cacheControl:'31536000',upsert:false});
    if (uploadError) throw uploadError;
    const {error:updateError}=await sb.from('allied_members').update({photo_path:caminho}).eq('id',membro.id);
    if (updateError) { await sb.storage.from('fotos-membros').remove([caminho]); throw updateError; }
    if (membro.photo_path && membro.photo_path !== caminho) await sb.storage.from('fotos-membros').remove([membro.photo_path]);
  }
  async function removerMembroAliado(sb,id) { const {error}=await sb.from('allied_members').delete().eq('id',id); if(error) throw error; }
  async function atualizarRecrutamento(sb,enabled) { const {error}=await sb.from('site_config').update({recruitment_enabled:!!enabled}).eq('id',1); if(error) throw error; }
  async function solicitarAcesso(sb,nick) {
    const n=validarNick(nick);
    let sess=(await sb.auth.getSession()).data.session;
    if(!sess){
      const {data,error}=await sb.auth.signInAnonymously();
      if(error){
        if(/anonymous|disabled|not enabled|signup/i.test(String(error.message||''))) throw new ErroUsuario('O acesso anônimo está desativado no Supabase. Ative Authentication → Sign In / Providers → Anonymous Sign-Ins.');
        throw error;
      }
      sess=data.session;
    }
    const {error}=await sb.rpc('solicitar_acesso_navegador',{p_nick:n});
    if(error) throw error;
    return sess.user.id;
  }
  async function listarPedidosAcesso(sb) { const {data,error}=await sb.from('access_requests').select('id,user_id,nick,status,created_at').order('created_at'); if(error) throw error; return data||[]; }
  async function adicionarSenha(sb,label,password){const {error}=await sb.rpc('adicionar_senha_membros',{p_label:linha(label,40)||'Senha',p_password:validarSenha(password)});if(error)throw error;}
  async function listarSenhas(sb){const {data,error}=await sb.rpc('listar_senhas_membros');if(error)throw error;return data||[];}
  async function removerSenha(sb,id){const {error}=await sb.rpc('remover_senha_membros',{p_id:id});if(error)throw error;}
  async function validarSenhaSite(sb,password){const {data,error}=await sb.rpc('validar_senha_site',{p_password:String(password||'')});if(error)throw error;return data===true;}
  async function decidirAcesso(sb,request,approved) { const {error}=await sb.rpc('decidir_acesso_navegador',{p_request_id:request.id,p_aprovar:!!approved}); if(error) throw error; }
  async function revogarAcesso(sb,user_id){const {error}=await sb.rpc('revogar_acesso_navegador',{p_user_id:user_id});if(error)throw error;}

  /* Mensagem curta e segura para mostrar ao clã (nunca mostra detalhes técnicos). */
  function mensagemErro(e) {
    if (e instanceof ErroUsuario) return e.message;
    const codigo = e && e.code;
    const texto = String((e && e.message) || '');
    if (codigo === '23505') return 'Esse nick já está na lista.';
    if (codigo === '23514') return 'Algum dado está fora do formato permitido.';
    if (codigo === '42501' || /row-level security/i.test(texto)) return 'Seu acesso não permite alterar isto.';
    if (codigo === 'PGRST202' || /could not find the function/i.test(texto)) return 'A atualização do sistema ainda não foi instalada no Supabase. Execute a migration 202612120008_corrigir_senhas_e_pedidos.sql.';
    if (codigo === '28000') return 'Sessão inválida. Atualize a página e tente novamente.';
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
    salvarDiscord, trocarSenhaMembros, trocarSenhaPadraoMembros, enviarCandidatura, listarCandidaturas,
    decidirCandidatura, mensagemErro, salvarFotoMembro, adicionarCargo, removerCargo, adicionarAliado, atualizarAliado, removerAliado, salvarImagemAliado, adicionarMembroAliado, salvarFotoMembroAliado, removerMembroAliado, atualizarRecrutamento, solicitarAcesso, listarPedidosAcesso, decidirAcesso, revogarAcesso, adicionarSenha, listarSenhas, removerSenha, validarSenhaSite
  };
});
