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
const sha256 = async (v: string) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
};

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
    const body = await req.json();
    const action = clean(body?.action, 20);

    if (action === 'submit') {
      // Honeypot: bots que preenchem o campo invisível são descartados silenciosamente.
      if (clean(body?.website, 120)) return json({ ok: true });
      const nick = clean(body?.nick, 16);
      const discord = clean(body?.discord, 80);
      const reason = clean(body?.reason, 700);
      if (!nickOk(nick)) return json({ ok: false, error: 'Nick inválido. Use 3 a 16 letras, números, _ ou ponto.' }, 400);
      if (discord.length < 2) return json({ ok: false, error: 'Informe seu usuário do Discord.' }, 400);
      if (reason.length < 20) return json({ ok: false, error: 'Explique por que deseja entrar (mínimo de 20 caracteres).' }, 400);

      const ip = (req.headers.get('cf-connecting-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0] ?? 'unknown').trim();
      const ipHash = await sha256(`${Deno.env.get('RATE_LIMIT_SALT') ?? URL}:${ip}`);
      const { data: limit } = await db.from('recruitment_rate_limits').select('last_submission').eq('ip_hash', ipHash).maybeSingle();
      if (limit?.last_submission && Date.now() - Date.parse(limit.last_submission) < 24 * 60 * 60 * 1000) {
        return json({ ok: false, error: 'Já recebemos uma candidatura desta conexão nas últimas 24 horas.' }, 429);
      }
      const { data: member } = await db.from('members').select('nick').ilike('nick', nick).maybeSingle();
      if (member) return json({ ok: false, error: 'Esse nick já faz parte da Valkiria.' }, 409);
      const { data: duplicate } = await db.from('recruitment_applications').select('id').ilike('nick', nick).eq('status', 'pending').maybeSingle();
      if (duplicate) return json({ ok: false, error: 'Já existe uma candidatura pendente para esse nick.' }, 409);

      const { data: application, error: insertError } = await db.from('recruitment_applications')
        .insert({ nick, discord, reason }).select('id').single();
      if (insertError) {
        if (insertError.code === '23505') return json({ ok: false, error: 'Já existe uma candidatura pendente para esse nick.' }, 409);
        throw insertError;
      }
      await db.from('recruitment_rate_limits').upsert({ ip_hash: ipHash, last_submission: new Date().toISOString() });
      let webhook = true;
      try { await sendWebhook('Nova candidatura recebida', `**Nick:** ${nick}\n**Discord:** ${discord}\n**Motivo:** ${reason}`, 0xe87532); }
      catch (e) { webhook = false; console.error('Webhook de nova candidatura:', e); }
      return json({ ok: true, id: application.id, webhook });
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
