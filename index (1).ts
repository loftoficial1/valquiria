import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const DISCORD_BOT_TOKEN = Deno.env.get('DISCORD_BOT_TOKEN') ?? '';
const DISCORD_GUILD_ID = Deno.env.get('DISCORD_GUILD_ID') ?? '';
const DISCORD_JOURNALIST_ROLE_ID = Deno.env.get('DISCORD_JOURNALIST_ROLE_ID') ?? '';
const API = 'https://discord.com/api/v10';

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type', 'access-control-allow-methods': 'POST, OPTIONS' },
});

async function discord(path: string) {
  const response = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bot ${DISCORD_BOT_TOKEN}` },
  });
  const body = await response.text();
  let data: any = null;
  try { data = body ? JSON.parse(body) : null; } catch { data = body; }
  if (!response.ok) throw new Error(data?.message ?? `Discord API: HTTP ${response.status}`);
  return data;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
    'access-control-allow-methods': 'POST, OPTIONS',
  }});
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY || !DISCORD_BOT_TOKEN || !DISCORD_GUILD_ID || !DISCORD_JOURNALIST_ROLE_ID) {
    return json({ error: 'A integração de login Discord não está configurada no servidor.' }, 500);
  }

  const authorization = req.headers.get('authorization') ?? '';
  const jwt = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) return json({ error: 'Faça login para continuar.' }, 401);

  const { data: authData, error: authError } = await admin.auth.getUser(jwt);
  if (authError || !authData.user) return json({ error: 'Sessão inválida. Entre novamente com o Discord.' }, 401);

  const user = authData.user;
  const provider = String(user.app_metadata?.provider ?? '');
  const identity = (user.identities ?? []).find((item: any) => item.provider === 'discord');
  const discordId = String(identity?.id ?? user.user_metadata?.provider_id ?? '');
  if (provider !== 'discord' || !/^\d{17,20}$/.test(discordId)) {
    return json({ error: 'Esta sessão não foi autenticada por uma conta Discord.' }, 403);
  }

  try {
    // Todos os privilégios são confirmados no servidor Discord usando o token privado do bot.
    const [guildMember, roles] = await Promise.all([
      discord(`/guilds/${DISCORD_GUILD_ID}/members/${discordId}`),
      discord(`/guilds/${DISCORD_GUILD_ID}/roles`),
    ]);
    const memberRoleIds = (guildMember.roles ?? []).map((id: string) => String(id));
    const roleMap = new Map((roles as any[]).map((role: any) => [String(role.id), role]));
    const isJournalist = memberRoleIds.includes(DISCORD_JOURNALIST_ROLE_ID);
    const isAdmin = memberRoleIds.some((roleId: string) => {
      const role: any = roleMap.get(roleId);
      if (!role) return false;
      try { return (BigInt(role.permissions ?? '0') & 8n) === 8n; }
      catch { return false; }
    });

    // Jornalistas são autorizados exclusivamente pelo ID do cargo configurado no Discord.
    if (isJournalist && !isAdmin) {
      const { error: journalistError } = await admin.from('site_users').upsert({
        user_id: user.id,
        role: 'jornalista',
      }, { onConflict: 'user_id' });
      if (journalistError) throw journalistError;
      return json({ ok: true, is_admin: false, is_journalist: true, role: 'jornalista' });
    }

    // Para membros e administradores, mantém a exigência de vínculo prévio com o elenco.
    const { data: member, error: memberError } = await admin
      .from('members')
      .select('id,nick,role,discord_user_id')
      .eq('discord_user_id', discordId)
      .maybeSingle();
    if (memberError) throw memberError;
    if (!member) return json({ error: 'Sua conta Discord ainda não está vinculada a um membro da VALKIRIA. Aguarde a aprovação do recrutamento ou solicite o vínculo à liderança.' }, 403);

    const accessRole = isAdmin ? 'lider' : 'membro';
    const { error: upsertError } = await admin.from('site_users').upsert({
      user_id: user.id,
      role: accessRole,
    }, { onConflict: 'user_id' });
    if (upsertError) throw upsertError;

    return json({ ok: true, is_admin: isAdmin, is_journalist: false, role: accessRole, nick: member.nick });
  } catch (error) {
    console.error('discord-site-auth:', error);
    return json({ error: 'Não foi possível confirmar sua conta no servidor VALKIRIA. Tente novamente mais tarde.' }, 500);
  }
});
