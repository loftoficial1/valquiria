// Valk Discord interactions endpoint. Deploy as a Supabase Edge Function.
// Secrets required: DISCORD_PUBLIC_KEY, DISCORD_BOT_TOKEN, DISCORD_GUILD_ID,
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const PUBLIC_KEY = Deno.env.get('DISCORD_PUBLIC_KEY') ?? '';
const BOT_TOKEN = Deno.env.get('DISCORD_BOT_TOKEN') ?? '';
const GUILD_ID = Deno.env.get('DISCORD_GUILD_ID') ?? '';
const SUPPORT_ROLE_ID = Deno.env.get('DISCORD_SUPPORT_ROLE_ID') ?? '';
const STAFF_ROLE_ID = Deno.env.get('DISCORD_STAFF_ROLE_ID') ?? ''; 
const TICKET_CATEGORY_ID = Deno.env.get('DISCORD_TICKET_CATEGORY_ID') ?? '';
const CHAT_CHANNEL_ID = Deno.env.get('DISCORD_CHAT_CHANNEL_ID') ?? '';
const API = 'https://discord.com/api/v10';
const supabase = createClient(
  Deno.env.get('SUPABASE_URL') ?? '',
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { 'content-type': 'application/json' },
});
const msg = (content: string, ephemeral = true) => ({
  type: 4,
  data: { content, flags: ephemeral ? 64 : 0 },
});

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
async function verify(req: Request, body: string): Promise<boolean> {
  const signature = req.headers.get('x-signature-ed25519') ?? '';
  const timestamp = req.headers.get('x-signature-timestamp') ?? '';
  if (!PUBLIC_KEY || !signature || !timestamp || !/^\d{10,}$/.test(timestamp)) return false;
  // Rejeita interações assinadas antigas para impedir replay de payloads válidos.
  const timestampMs = Number(timestamp) * 1000;
  if (!Number.isFinite(timestampMs) || Math.abs(Date.now() - timestampMs) > 5 * 60 * 1000) return false;
  if (!/^[0-9a-f]{128}$/i.test(signature) || !/^[0-9a-f]{64}$/i.test(PUBLIC_KEY)) return false;
  try {
    const key = await crypto.subtle.importKey('raw', hexToBytes(PUBLIC_KEY), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', key, hexToBytes(signature), new TextEncoder().encode(timestamp + body));
  } catch { return false; }
}
async function discord(path: string, init: RequestInit = {}) {
  if (!BOT_TOKEN) throw new Error('DISCORD_BOT_TOKEN não configurado nos Secrets.');
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bot ${BOT_TOKEN}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
  const raw = await response.text();
  let data: any = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = raw; }
  if (!response.ok) throw new Error(data?.message ?? `Discord API retornou HTTP ${response.status}.`);
  return data;
}
const option = (options: any[] = [], name: string): any => options.find((o) => o.name === name);
function canManage(interaction: any): boolean {
  const roles: string[] = interaction.member?.roles ?? [];
  const permissions = BigInt(interaction.member?.permissions ?? '0');
  return (STAFF_ROLE_ID !== '' && roles.includes(STAFF_ROLE_ID)) || (permissions & 32n) === 32n || (permissions & 8n) === 8n;
}
const roleNames: Record<string, string> = {
  'Líder': 'Líder', 'Vice-líder': 'Vice-líder', 'Oficial': 'Oficial', 'Membro': 'Membro', 'Recruta': 'Recruta',
};

async function commandMembers() {
  const { data, error } = await supabase.from('members').select('nick, role').order('role').order('nick').limit(40);
  if (error) throw error;
  if (!data?.length) return msg('Ainda não há membros cadastrados.');
  const lines = data.map((m: any) => `• **${m.nick}** — ${m.role}`);
  return { type: 4, data: { embeds: [{ title: 'Membros da Valk', description: lines.join('\n').slice(0, 4000), color: 0xe87532, footer: { text: `${data.length} membro(s) listado(s)` } }] } };
}
async function commandChat() {
  if (!CHAT_CHANNEL_ID) return msg('Configure DISCORD_CHAT_CHANNEL_ID nos Secrets do Supabase.');
  const messages = await discord(`/channels/${CHAT_CHANNEL_ID}/messages?limit=10`);
  if (!messages?.length) return msg('Não há mensagens recentes nesse canal.');
  const lines = messages.reverse().map((m: any) => {
    const author = m.author?.global_name ?? m.author?.username ?? 'Usuário';
    const content = String(m.content ?? '').replace(/\s+/g, ' ').slice(0, 220) || '[mensagem sem texto]';
    return `**${author}:** ${content}`;
  });
  return { type: 4, data: { embeds: [{ title: 'Chat recente', description: lines.join('\n').slice(0, 4000), color: 0xe87532 }] } };
}
async function linkMember(userId: string, nickname: string) {
  const { data: existing, error: findError } = await supabase.from('members').select('id,nick,discord_user_id').ilike('nick', nickname).maybeSingle();
  if (findError) throw findError;
  if (!existing) return `O nick **${nickname}** não existe na database. Use /recrutar para cadastrar um novo membro.`;
  if (existing.discord_user_id && existing.discord_user_id !== userId) return `O membro **${existing.nick}** já está vinculado a outra conta Discord.`;
  const { data: other, error: otherError } = await supabase.from('members').select('nick').eq('discord_user_id', userId).maybeSingle();
  if (otherError) throw otherError;
  if (other && other.nick.toLowerCase() !== existing.nick.toLowerCase()) return `Essa conta Discord já está vinculada ao nick **${other.nick}**.`;
  const { error } = await supabase.from('members').update({ discord_user_id: userId }).eq('id', existing.id);
  if (error) throw error;
  return `Conta vinculada! Discord <@${userId}> agora está associado a **${existing.nick}**.`;
}
async function recruit(userId: string, nickname: string, role: string) {
  const normalizedRole = roleNames[role];
  if (!normalizedRole) return 'Cargo inválido. Escolha um dos cargos disponíveis no comando.';
  const { data: byNick, error: nickError } = await supabase.from('members').select('id,nick,discord_user_id').ilike('nick', nickname).maybeSingle();
  if (nickError) throw nickError;
  if (byNick) return `O nick **${byNick.nick}** já está cadastrado. Use /vincular para associar a conta Discord.`;
  const { data: byDiscord, error: discordError } = await supabase.from('members').select('nick').eq('discord_user_id', userId).maybeSingle();
  if (discordError) throw discordError;
  if (byDiscord) return `Essa conta Discord já está vinculada a **${byDiscord.nick}**.`;
  const { error } = await supabase.from('members').insert({ nick: nickname, role: normalizedRole, discord_user_id: userId });
  if (error) throw error;
  return `Recrutamento registrado! **${nickname}** foi cadastrado como **${normalizedRole}** e vinculado a <@${userId}>.`;
}
async function openTicket(interaction: any) {
  const user = interaction.member?.user ?? interaction.user;
  const existing = await supabase.from('discord_tickets').select('channel_id').eq('opener_discord_id', user.id).eq('status', 'open').maybeSingle();
  if (existing.error) throw existing.error;
  if (existing.data) return msg(`Você já tem um ticket aberto: <#${existing.data.channel_id}>`);
  const everyone = GUILD_ID;
  const botUser = await discord('/users/@me');
  const overwrites: any[] = [
    { id: everyone, type: 0, deny: '1024' }, // ViewChannel
    { id: user.id, type: 1, allow: '3072' }, // ViewChannel + SendMessages
    { id: botUser.id, type: 1, allow: '3088' }, // ViewChannel + SendMessages + ManageChannels
  ];
  if (SUPPORT_ROLE_ID) overwrites.push({ id: SUPPORT_ROLE_ID, type: 0, allow: '3072' });
  const channel = await discord(`/guilds/${GUILD_ID}/channels`, { method: 'POST', body: JSON.stringify({
    name: `ticket-${String(user.username ?? 'membro').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 12)}-${String(user.id).slice(-4)}`,
    type: 0,
    ...(TICKET_CATEGORY_ID ? { parent_id: TICKET_CATEGORY_ID } : {}),
    permission_overwrites: overwrites,
    topic: `Ticket de ${user.username} (${user.id})`,
  }) });
  const { error } = await supabase.from('discord_tickets').insert({ channel_id: channel.id, opener_discord_id: user.id, opener_tag: user.username ?? null });
  if (error) {
    await discord(`/channels/${channel.id}`, { method: 'DELETE' }).catch(() => null);
    throw error;
  }
  await discord(`/channels/${channel.id}/messages`, { method: 'POST', body: JSON.stringify({
    content: `<@${user.id}> ${SUPPORT_ROLE_ID ? `<@&${SUPPORT_ROLE_ID}>` : ''}`,
    embeds: [{ title: 'Ticket de atendimento', description: 'Explique sua dúvida ou problema. A equipe Valk irá responder por aqui.', color: 0xe87532 }],
    components: [{ type: 1, components: [{ type: 2, style: 4, label: 'Fechar ticket', custom_id: 'valk_ticket_close' }] }],
    allowed_mentions: { users: [user.id], roles: SUPPORT_ROLE_ID ? [SUPPORT_ROLE_ID] : [] },
  }) });
  return msg(`Seu ticket foi criado: <#${channel.id}>`);
}
async function closeTicket(interaction: any) {
  const channelId = interaction.channel_id;
  const userId = interaction.member?.user?.id ?? interaction.user?.id;
  const { data: ticket, error } = await supabase.from('discord_tickets').select('*').eq('channel_id', channelId).eq('status', 'open').maybeSingle();
  if (error) throw error;
  if (!ticket) return msg('Este canal não é um ticket aberto.');
  const memberRoles = interaction.member?.roles ?? [];
  const isOwner = ticket.opener_discord_id === userId;
  const isStaff = SUPPORT_ROLE_ID && memberRoles.includes(SUPPORT_ROLE_ID);
  const isAdmin = (interaction.member?.permissions && (BigInt(interaction.member.permissions) & 8n) === 8n);
  if (!isOwner && !isStaff && !isAdmin) return msg('Somente quem abriu o ticket ou a equipe pode fechá-lo.');
  const { error: updateError } = await supabase.from('discord_tickets').update({ status: 'closed', closed_at: new Date().toISOString(), closed_by_discord_id: userId }).eq('id', ticket.id);
  if (updateError) throw updateError;
  await discord(`/channels/${channelId}/messages`, { method: 'POST', body: JSON.stringify({ content: `Ticket fechado por <@${userId}>.` }) });
  // Mantém o histórico, mas impede o autor de continuar enviando mensagens.
  await discord(`/channels/${channelId}/permissions/${ticket.opener_discord_id}`, { method: 'PUT', body: JSON.stringify({ type: 1, deny: '2048' }) });
  await discord(`/channels/${channelId}`, { method: 'PATCH', body: JSON.stringify({ name: `fechado-${channelId.slice(-6)}` }) });
  return msg('Ticket fechado e arquivado.');
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Método não permitido.' }, 405);
  const declaredLength = Number(req.headers.get('content-length') ?? '0');
  if (declaredLength > 1024 * 1024) return json({ error: 'Payload muito grande.' }, 413);
  const body = await req.text();
  if (new TextEncoder().encode(body).length > 1024 * 1024) return json({ error: 'Payload muito grande.' }, 413);
  if (!await verify(req, body)) return json({ error: 'Assinatura inválida.' }, 401);
  let interaction: any;
  try { interaction = JSON.parse(body); } catch { return json({ error: 'JSON inválido.' }, 400); }
  if (interaction.type === 1) return json({ type: 1 }); // Discord PING
  try {
    if (interaction.type === 2) {
      const name = interaction.data?.name;
      const options = interaction.data?.options ?? [];
      if (name === 'membros') return json(await commandMembers());
      if (name === 'status') return json({ type: 4, data: { embeds: [{ title: 'Valk Discord', description: 'Integração ativa: endpoint e banco responderam a esta interação.', color: 0x35a66f }] } });
      if (name === 'chat') return json(await commandChat());
      if (name === 'vincular') {
        if (!canManage(interaction)) return json(msg('Apenas a equipe autorizada pode usar /vincular.'));
        const user = option(options, 'usuario')?.value;
        const nick = String(option(options, 'nickname')?.value ?? '').trim();
        if (!user || !/^[A-Za-z0-9_.]{3,16}$/.test(nick)) return json(msg('Informe um usuário e um nick Minecraft válido (3 a 16 caracteres).'));
        return json(msg(await linkMember(user, nick)));
      }
      if (name === 'recrutar') {
        if (!canManage(interaction)) return json(msg('Apenas a equipe autorizada pode usar /recrutar.'));
        const user = option(options, 'usuario')?.value;
        const nick = String(option(options, 'nickname')?.value ?? '').trim();
        const role = String(option(options, 'cargo')?.value ?? '');
        if (!user || !/^[A-Za-z0-9_.]{3,16}$/.test(nick)) return json(msg('Informe um usuário e um nick Minecraft válido (3 a 16 caracteres).'));
        return json(msg(await recruit(user, nick, role)));
      }
      if (name === 'ticket') {
        if (options[0]?.name === 'painel' && !canManage(interaction)) return json(msg('Apenas a equipe autorizada pode publicar o painel de tickets.'));
        if (options[0]?.name === 'painel') return json({ type: 4, data: { content: 'Precisa de ajuda? Abra um ticket privado abaixo.', components: [{ type: 1, components: [{ type: 2, style: 1, label: 'Abrir ticket', custom_id: 'valk_ticket_open' }] }] } });
      }
    }
    if (interaction.type === 3) {
      const id = interaction.data?.custom_id;
      if (id === 'valk_ticket_open') return json(await openTicket(interaction));
      if (id === 'valk_ticket_close') return json(await closeTicket(interaction));
    }
    return json(msg('Interação não reconhecida.'));
  } catch (error) {
    console.error('Valk Discord error:', error);
    return json(msg(`Não foi possível concluir: ${error instanceof Error ? error.message : 'erro interno'}`));
  }
});
