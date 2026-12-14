import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const db = createClient(URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json' },
});
const clean = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
const nickOk = (v: string) => /^[A-Za-z0-9_.]{3,16}$/.test(v);
async function isSiteLeader(req: Request): Promise<boolean> {
  // A isenção é baseada na sessão autenticada do próprio site, nunca em dados enviados pelo navegador.
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return false;
  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData.user) return false;
  const { data: access, error } = await db.from('site_users')
    .select('role').eq('user_id', userData.user.id).maybeSingle();
  if (error) throw error;
  return ['lider', 'sublider'].includes(String(access?.role ?? '').toLowerCase());
}

const sha256 = async (v: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
};

async function resolveDiscordUsername(handleInput: string): Promise<{ id: string; username: string }> {
  const handle = handleInput.replace(/^@/, '').trim();
  if (!/^[a-zA-Z0-9_.]{2,32}$/.test(handle)) {
    throw new Error('Informe o @ do Discord corretamente, sem espaços. Exemplo: @usuario');
  }
  const botToken = Deno.env.get('DISCORD_BOT_TOKEN') ?? '';
  const guildId = Deno.env.get('DISCORD_GUILD_ID') ?? '';
  if (!botToken || !/^\d{17,20}$/.test(guildId)) {
    throw new Error('A verificação do Discord ainda não está configurada. Avise a liderança.');
  }
  const url = `https://discord.com/api/v10/guilds/${guildId}/members/search?query=${encodeURIComponent(handle)}&limit=100`;
  const response = await fetch(url, { headers: { Authorization: `Bot ${botToken}` } });
  if (!response.ok) {
    console.error('Falha ao consultar membro no Discord:', response.status);
    if (response.status === 401) throw new Error('A verificação do Discord está com token inválido. Avise a liderança.');
    if (response.status === 403) throw new Error('O bot não tem acesso para verificar membros. A liderança precisa ativar Server Members Intent no Discord Developer Portal e conferir as permissões do bot.');
    if (response.status === 404) throw new Error('O bot não encontrou o servidor da VALKIRIA. Avise a liderança para conferir o ID do servidor.');
    if (response.status === 429) throw new Error('O Discord está limitando as consultas. Aguarde alguns instantes e tente novamente.');
    throw new Error('Não foi possível verificar sua conta no Discord agora. Tente novamente em alguns instantes.');
  }
  const members = await response.json();
  const normalized = handle.toLocaleLowerCase();
  const match = Array.isArray(members) ? members.find((m: any) =>
    String(m?.user?.username ?? '').toLocaleLowerCase() === normalized
  ) : null;
  if (!match?.user?.id) {
    throw new Error('Não encontrei essa conta no servidor da VALKIRIA. Confira o nome de usuário do Discord e entre no servidor pelo convite abaixo antes de enviar a candidatura.');
  }
  return { id: String(match.user.id), username: String(match.user.username) };
}

async function sendWebhook(title: string, description: string, color: number) {
  const { data, error } = await db.from('site_private_config').select('discord_webhook_url').eq('id', 1).maybeSingle();
  if (error) throw error;
  const hook = String(data?.discord_webhook_url ?? '').trim();
  if (!hook) return false;
  if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(hook)) throw new Error('A URL cadastrada em site_private_config não parece ser um webhook do Discord.');
  const response = await fetch(hook, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ embeds: [{ title, description: description.slice(0, 4000), color, timestamp: new Date().toISOString() }], allowed_mentions: { parse: [] } }),
  });
  if (!response.ok) throw new Error(`Discord respondeu HTTP ${response.status}.`);
  return true;
}

async function leaderFromRequest(req: Request) {
  const auth = req.headers.get('Authorization') ?? '';
  const token = auth.replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const { data: userData, error: userError } = await db.auth.getUser(token);
  if (userError || !userData.user) return null;
  const { data: role, error } = await db.from('site_users').select('role').eq('user_id', userData.user.id).maybeSingle();
  if (error || role?.role !== 'lider') return null;
  return userData.user;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ ok: false, error: 'Método não permitido.' }, 405);
  try {
    const declaredLength = Number(req.headers.get('content-length') ?? '0');
    if (declaredLength > 12 * 1024) return json({ ok: false, error: 'Solicitação muito grande.' }, 413);
    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).length > 12 * 1024) return json({ ok: false, error: 'Solicitação muito grande.' }, 413);
    const body = JSON.parse(rawBody);
    const action = clean(body?.action, 20);

    if (action === 'submit') {
      // Honeypot: bots que preenchem o campo invisível são descartados silenciosamente.
      if (clean(body?.website, 120)) return json({ ok: true });
      const nick = clean(body?.nick, 16);
      const discord = clean(body?.discord, 40).replace(/^@+/, '');
      const reason = clean(body?.reason, 700);
      if (!nickOk(nick)) return json({ ok: false, error: 'Nick inválido. Use 3 a 16 letras, números, _ ou ponto.' }, 400);
      if (!/^[a-zA-Z0-9_.]{2,32}$/.test(discord)) return json({ ok: false, error: 'Informe seu @ do Discord. Exemplo: @usuario.' }, 400);
      const discordMember = await resolveDiscordUsername(discord);
      const discordUserId = discordMember.id;
      if (reason.length < 20) return json({ ok: false, error: 'Explique por que deseja entrar (mínimo de 20 caracteres).' }, 400);

      const cooldownExempt = await isSiteLeader(req);
      const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim();
      const ipHash = await sha256(`${Deno.env.get('RATE_LIMIT_SALT') ?? URL}:${ip}`);
      const { data: limit, error: limitError } = await db.from('recruitment_rate_limits').select('last_submission').eq('ip_hash', ipHash).maybeSingle();
      if (limitError) throw limitError;
      if (!cooldownExempt && limit?.last_submission && Date.now() - Date.parse(limit.last_submission) < 24 * 60 * 60 * 1000) {
        return json({ ok: false, error: 'Já recebemos uma candidatura desta conexão nas últimas 24 horas.' }, 429);
      }
      const { data: member, error: memberError } = await db.from('members').select('nick').ilike('nick', nick).maybeSingle();
      if (memberError) throw memberError;
      if (member) return json({ ok: false, error: 'Esse nick já faz parte da Valkiria.' }, 409);
      const { data: duplicate, error: duplicateError } = await db.from('recruitment_applications').select('id').ilike('nick', nick).eq('status', 'pending').maybeSingle();
      if (duplicateError) throw duplicateError;
      if (duplicate) return json({ ok: false, error: 'Já existe uma candidatura pendente para esse nick.' }, 409);

      const { data: application, error: insertError } = await db.from('recruitment_applications')
        .insert({ nick, discord, discord_user_id: discordUserId, reason, ip_hash: ipHash, cooldown_exempt: cooldownExempt }).select('id').single();
      if (insertError) {
        if (insertError.code === '23505') return json({ ok: false, error: 'Já existe uma candidatura pendente para esse nick.' }, 409);
        throw insertError;
      }
      let webhook = true;
      try { await sendWebhook('Nova candidatura recebida', `**Nick:** ${nick}\n**Discord:** @${discordMember.username} (<@${discordUserId}>)\n**Motivo:** ${reason}`, 0xe87532); }
      catch (e) { webhook = false; console.error('Webhook de nova candidatura:', e); }
      return json({ ok: true, id: application.id, webhook, cooldown_exempt: cooldownExempt });
    }

    const leader = await leaderFromRequest(req);
    if (!leader) return json({ ok: false, error: 'Acesso permitido somente à liderança.' }, 401);

    if (action === 'list') {
      const { data, error } = await db.from('recruitment_applications')
        .select('id,nick,discord,reason,status,created_at,reviewed_at')
        .eq('status', 'pending').order('created_at', { ascending: true }).limit(100);
      if (error) throw error;
      return json({ ok: true, applications: data ?? [] });
    }

    if (action === 'decide') {
      const id = clean(body?.id, 36);
      const status = clean(body?.status, 12);
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) || !['approved', 'rejected'].includes(status)) {
        return json({ ok: false, error: 'Dados da decisão inválidos.' }, 400);
      }
      const { data: decision, error } = await db.rpc('decide_recruitment_application', {
        p_id: id, p_status: status, p_reviewed_by: leader.id,
      });
      if (error) throw error;
      let webhook = true;
      try {
        const label = status === 'approved' ? 'Candidatura aprovada' : 'Candidatura recusada';
        await sendWebhook(label, `**Nick:** ${decision.nick}\n**Discord:** ${decision.discord}\n**Avaliador:** ${leader.email ?? leader.id}`, status === 'approved' ? 0x43b581 : 0xed4245);
      } catch (e) { webhook = false; console.error('Webhook da decisão:', e); }
      return json({ ok: true, decision, webhook });
    }
    return json({ ok: false, error: 'Ação desconhecida.' }, 400);
  } catch (error) {
    console.error('recrutamento:', error);
    return json({ ok: false, error: error instanceof Error ? error.message : 'Erro interno.' }, 500);
  }
});
