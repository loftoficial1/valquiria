import os
import re
import asyncio
import logging
import json
import io
from datetime import datetime, timezone, timedelta

import discord
from discord import app_commands
from discord.ext import commands, tasks
from dotenv import load_dotenv
from supabase import create_client, Client

load_dotenv()
logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
log = logging.getLogger('valkiria-bot')

# Identidade visual única para respostas, painéis e relatórios.
BRAND_COLOR = discord.Color.from_rgb(164, 25, 39)
BRAND_MUTED = discord.Color.from_rgb(55, 59, 68)
BRAND_SUCCESS = discord.Color.from_rgb(39, 145, 99)
BRAND_WARNING = discord.Color.from_rgb(205, 137, 45)
BRAND_DANGER = discord.Color.from_rgb(177, 49, 57)


def brand_embed(*args, **kwargs) -> discord.Embed:
    'Cria embeds padronizados da VALKIRIA, mantendo compatibilidade com discord.Embed.'
    kwargs.setdefault('color', BRAND_COLOR)
    embed = discord.Embed(*args, **kwargs)
    if not embed.footer.text:
        embed.set_footer(text='VALKIRIA • Gestão oficial do clã')
    return embed

TOKEN = os.getenv('DISCORD_TOKEN', '').strip()
GUILD_ID = int(os.getenv('DISCORD_GUILD_ID', '0') or 0)
CATEGORY_ID = int(os.getenv('DISCORD_CATEGORY_ID', '0') or 0)
STAFF_ROLE_IDS = {int(x.strip()) for x in os.getenv('STAFF_ROLE_IDS', '').split(',') if x.strip().isdigit()}
COOLDOWN_EXEMPT_ROLE_IDS = {int(x.strip()) for x in os.getenv('COOLDOWN_EXEMPT_ROLE_IDS', '').split(',') if x.strip().isdigit()}
LOG_CHANNEL_ID = int(os.getenv('LOG_CHANNEL_ID', '0') or 0)
MEMBER_ROLE_ID = int(os.getenv('MEMBER_ROLE_ID', '0') or 0)
POLL_SECONDS = max(8, int(os.getenv('POLL_SECONDS', '12') or 12))
SUPABASE_URL = os.getenv('SUPABASE_URL', '').strip()
SUPABASE_KEY = os.getenv('SUPABASE_SERVICE_ROLE_KEY', '').strip()

if not all([TOKEN, GUILD_ID, CATEGORY_ID, SUPABASE_URL, SUPABASE_KEY]):
    raise SystemExit('Configure DISCORD_TOKEN, DISCORD_GUILD_ID, DISCORD_CATEGORY_ID, SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no .env')

sb: Client = create_client(SUPABASE_URL, SUPABASE_KEY)
intents = discord.Intents.default()
intents.guilds = True
intents.members = True
intents.message_content = True
bot = commands.Bot(command_prefix='!', intents=intents)
recrutamento = app_commands.Group(name='recrutamento', description='Análise, acompanhamento e decisão de candidaturas')
membro = app_commands.Group(name='membro', description='Cadastro, cargos, vínculos e atividade dos membros')
punicoes = app_commands.Group(name='punicoes', description='Gestão disciplinar e histórico de ocorrências')
evento = app_commands.Group(name='evento', description='Planejamento e consulta de eventos do clã')
meta = app_commands.Group(name='meta', description='Acompanhamento de metas e objetivos coletivos')
recusar_group = app_commands.Group(name='recusar', description='Ações administrativas de recusa de candidaturas')


def is_staff(interaction: discord.Interaction) -> bool:
    if not interaction.guild or not isinstance(interaction.user, discord.Member):
        return False
    if interaction.user.guild_permissions.administrator:
        return True
    return any(role.id in STAFF_ROLE_IDS for role in interaction.user.roles)


async def staff_only(interaction: discord.Interaction) -> bool:
    if is_staff(interaction):
        return True
    if not interaction.response.is_done():
        await interaction.response.send_message('Acesso restrito. Este recurso está disponível somente para a equipe autorizada da VALKIRIA.', ephemeral=True)
    return False


async def log_action(guild: discord.Guild, message: str):
    if not LOG_CHANNEL_ID:
        log.error('LOG_CHANNEL_ID não configurado: relatório não enviado.')
        raise RuntimeError('Configure LOG_CHANNEL_ID no .env para registrar esta operação antes de excluir o canal.')
    channel = guild.get_channel(LOG_CHANNEL_ID)
    if channel is None:
        try:
            channel = await guild.fetch_channel(LOG_CHANNEL_ID)
        except discord.HTTPException as exc:
            log.exception('Não foi possível localizar o canal de logs %s.', LOG_CHANNEL_ID)
            raise RuntimeError(f'Canal de logs indisponível (ID {LOG_CHANNEL_ID}).') from exc
    if not isinstance(channel, discord.TextChannel):
        raise RuntimeError('LOG_CHANNEL_ID não aponta para um canal de texto válido.')
    await channel.send(message, allowed_mentions=discord.AllowedMentions.none())


# Evita repetir tentativas continuamente quando há erro de configuração/permissão.
_delivery_retry_after: dict[str, datetime] = {}


async def resolve_discord_member(guild: discord.Guild, raw_value: str) -> discord.Member:
    """
    Resolve Discord ID, username (@usuario), nome global ou apelido.
    A busca por nome é limitada aos membros deste servidor.
    """
    value = str(raw_value or '').strip()
    if not value:
        raise ValueError('A candidatura não contém usuário ou ID do Discord.')

    # Aceita menções copiadas do Discord e IDs numéricos.
    mention_match = re.fullmatch(r'<@!?(\d{17,20})>', value)
    numeric_match = re.fullmatch(r'\d{17,20}', value)
    if mention_match or numeric_match:
        user_id = int((mention_match or numeric_match).group(1) if mention_match else numeric_match.group(0))
        member = guild.get_member(user_id)
        if member is None:
            try:
                member = await guild.fetch_member(user_id)
            except discord.NotFound:
                raise RuntimeError('Essa conta Discord não está no servidor VALKIRIA.')
        return member

    username = value.removeprefix('@').strip().casefold()
    if not username:
        raise ValueError('Nome de usuário Discord vazio.')

    # O cache pode não conter todos os membros; percorremos a lista da API.
    matches_by_username = []
    matches_by_global = []
    matches_by_display = []
    try:
        async for member in guild.fetch_members(limit=None):
            if member.name.casefold() == username:
                matches_by_username.append(member)
            if member.global_name and member.global_name.casefold() == username:
                matches_by_global.append(member)
            if member.display_name.casefold() == username:
                matches_by_display.append(member)
    except discord.Forbidden:
        raise RuntimeError(
            'Não consegui consultar os membros do servidor. Confira se Server Members Intent '
            'está ativada no Developer Portal e no código, e se o bot tem acesso ao servidor.'
        )
    except discord.HTTPException as exc:
        raise RuntimeError(f'Falha ao consultar membros do Discord (HTTP {exc.status}).')

    # Username é único; nome global/apelido só é aceito quando não há ambiguidade.
    if matches_by_username:
        return matches_by_username[0]
    unique_matches = {m.id: m for m in (matches_by_global or matches_by_display)}
    if len(unique_matches) == 1:
        return next(iter(unique_matches.values()))
    if len(unique_matches) > 1:
        raise RuntimeError(
            f'O nome "{value}" corresponde a mais de um membro. Peça o @username exato ou ID Discord.'
        )
    raise RuntimeError(
        f'Não encontrei "{value}" no servidor VALKIRIA. Confira o @username e peça ao candidato '
        'para entrar no servidor antes de enviar a candidatura.'
    )




async def notify_delivery_failure(guild: discord.Guild, row: dict, reason: str = 'Falha ao criar o canal privado.'):
    """Registra a falha sem apagar a candidatura; o bot tentará novamente depois."""
    application_id = str(row.get('id', 'desconhecida'))
    _delivery_retry_after[application_id] = datetime.now(timezone.utc) + timedelta(seconds=60)
    log.error(
        'Não foi possível criar canal para candidatura %s (nick=%s, guild=%s): %s. '
        'A candidatura continua pendente e haverá nova tentativa em 60 segundos.',
        application_id, row.get('nick'), guild.id, reason,
    )
    try:
        await log_action(guild, f'⚠️ Falha ao criar canal de **{row.get("nick", "candidato")}**. '
                         f'Confira as permissões/configurações do bot. Detalhe: `{str(reason)[:700]}`')
    except Exception:
        log.exception('Não foi possível publicar o erro no canal de logs.')


async def create_application_channel(guild: discord.Guild, row: dict):
    """Cria ou repara o canal privado, garantindo acesso ao candidato e à STAFF."""
    raw_discord = str(
        row.get('discord_user_id')
        or row.get('discord_username')
        or row.get('discord')
        or row.get('discord_tag')
        or row.get('discord_name')
        or ''
    ).strip()
    candidate = await resolve_discord_member(guild, raw_discord)
    user_id = str(candidate.id)

    # Normaliza o campo para o ID real; os próximos ciclos não precisarão buscar pelo nome.
    if str(row.get('discord_user_id') or '') != user_id:
        sb.table('recruitment_applications').update({
            'discord_user_id': user_id
        }).eq('id', row['id']).execute()
        row['discord_user_id'] = user_id

    category = guild.get_channel(CATEGORY_ID)
    if not isinstance(category, discord.CategoryChannel):
        raise RuntimeError('DISCORD_CATEGORY_ID não aponta para uma categoria válida.')
    if not STAFF_ROLE_IDS:
        raise RuntimeError('STAFF_ROLE_IDS está vazio. Configure os IDs dos cargos da equipe no .env.')

    staff_roles = []
    missing_roles = []
    for role_id in STAFF_ROLE_IDS:
        role = guild.get_role(role_id)
        if role is None:
            missing_roles.append(str(role_id))
        else:
            staff_roles.append(role)
    if missing_roles:
        raise RuntimeError('Cargos de STAFF não encontrados neste servidor: ' + ', '.join(missing_roles))

    bot_member = guild.me or guild.get_member(bot.user.id)
    if bot_member is None:
        raise RuntimeError('Não consegui localizar o membro do bot no servidor.')
    bot_permissions = category.permissions_for(bot_member)
    if not bot_member.guild_permissions.manage_channels or not bot_permissions.view_channel:
        raise RuntimeError(
            'Permissão insuficiente: dê ao bot Gerenciar canais no servidor e Ver canais na categoria de recrutamento. '
            f'(manage_channels_global={bot_member.guild_permissions.manage_channels}, '
            f'view_category={bot_permissions.view_channel})'
        )

    # Recupera um canal criado antes de uma queda e corrige suas permissões também.
    channel = discord.utils.find(
        lambda c: isinstance(c, discord.TextChannel) and c.topic and str(row['id']) in c.topic,
        guild.text_channels,
    )
    if channel is None:
        nick_slug = re.sub(r'[^a-z0-9_-]', '-', str(row.get('nick', 'candidato')).lower()).strip('-_')[:90] or 'candidato'
        overwrites = {
            guild.default_role: discord.PermissionOverwrite(view_channel=False),
            candidate: discord.PermissionOverwrite(view_channel=True, send_messages=True, read_message_history=True, attach_files=True, embed_links=True),
            bot_member: discord.PermissionOverwrite(view_channel=True, send_messages=True, read_message_history=True, manage_channels=True, manage_messages=True),
        }
        for role in staff_roles:
            overwrites[role] = discord.PermissionOverwrite(
                view_channel=True, send_messages=True, read_message_history=True,
                manage_messages=True, attach_files=True, embed_links=True,
            )
        channel = await guild.create_text_channel(
            name=nick_slug, category=category, overwrites=overwrites,
            topic=f"Candidatura VALKIRIA {row['id']} | Nick Minecraft: {row.get('nick', '')} | Somente candidato e equipe autorizada.",
            reason='Nova candidatura enviada pelo site VALKIRIA ||@LIDER @Sub-Lider @TESTER||',
            )
    else:
        # Reparação explícita de canais antigos: nome igual ao nick do jogador.
        desired_channel_name = re.sub(r'[^a-z0-9_-]', '-', str(row.get('nick', 'candidato')).lower()).strip('-_')[:90] or 'candidato'
        if channel.name != desired_channel_name:
            await channel.edit(name=desired_channel_name, reason='Padronizar canal com o nick do candidato')
        if channel.category_id != category.id:
            await channel.edit(category=category, reason='Reparar categoria do canal de recrutamento')
        await channel.set_permissions(candidate, overwrite=discord.PermissionOverwrite(
            view_channel=True, send_messages=True, read_message_history=True,
            attach_files=True, embed_links=True,
        ))
        for role in staff_roles:
            await channel.set_permissions(role, overwrite=discord.PermissionOverwrite(
                view_channel=True, send_messages=True, read_message_history=True,
                manage_messages=True, attach_files=True, embed_links=True,
            ))
        await channel.set_permissions(guild.default_role, overwrite=discord.PermissionOverwrite(view_channel=False))
        await channel.set_permissions(bot_member, overwrite=discord.PermissionOverwrite(
            view_channel=True, send_messages=True, read_message_history=True,
            manage_channels=True, manage_messages=True,
        ))

    # Confirma que todos os cargos configurados realmente receberam acesso.
    for role in staff_roles:
        perms = channel.overwrites_for(role)
        if perms.view_channel is not True or perms.send_messages is not True:
            raise RuntimeError(f'O cargo {role.name} não recebeu permissão de visualizar e responder no canal.')
    candidate_perms = channel.permissions_for(candidate)
    if not candidate_perms.view_channel or not candidate_perms.send_messages:
        raise RuntimeError('O candidato não recebeu permissão para visualizar e responder no canal.')

    embed = brand_embed(title='Nova candidatura | VALKIRIA', color=BRAND_COLOR)
    embed.description = (
        f"Olá, {candidate.mention}. Sua candidatura foi recebida e registrada com sucesso.\n\n"
        f"**Nick no Minecraft:** `{row.get('nick', '')}`\n"
        f"**Apresentação:** {str(row.get('reason', 'Não informado'))[:700]}\n\n"
        '**Próximas etapas**\n'
        'A equipe responsável realizará a análise por este canal. Acompanhe as mensagens e responda às solicitações quando necessário.\n\n'
        '**Aviso de segurança:** não compartilhe senhas, códigos de autenticação ou informações pessoais.'
    )
    embed.set_footer(text=f"Candidatura {str(row['id'])[:8]} • Canal privado")
    marker = str(row['id'])[:8]
    opening_already_sent = False
    try:
        async for previous in channel.history(limit=40):
            if previous.author.id == bot.user.id and any(
                item.footer and marker in (item.footer.text or '') for item in previous.embeds
            ):
                opening_already_sent = True
                break
    except discord.HTTPException:
        log.exception('Não foi possível verificar mensagens anteriores no canal %s.', channel.id)
    if not opening_already_sent:
        await channel.send(
            content=candidate.mention, embed=embed, view=RecruitmentChannelView(),
            allowed_mentions=discord.AllowedMentions(users=[candidate]),
        )

    # Só grava o canal e inicia o cooldown depois da mensagem ter sido enviada.
    sb.table('recruitment_applications').update({
        'discord_channel_id': str(channel.id),
        'channel_created_at': datetime.now(timezone.utc).isoformat(),
    }).eq('id', row['id']).eq('status', 'pending').execute()
    ip_hash = row.get('ip_hash')
    is_exempt = bool(row.get('cooldown_exempt', False))
    if ip_hash and not is_exempt:
        sb.table('recruitment_rate_limits').upsert({
            'ip_hash': ip_hash,
            'last_submission': datetime.now(timezone.utc).isoformat(),
        }).execute()
    await log_action(guild, f'📨 Canal privado de recrutamento criado para **{row.get("nick")}**: {channel.mention}. Acesso concedido ao candidato e à STAFF.')


class RecruitmentChannelView(discord.ui.View):
    def __init__(self):
        super().__init__(timeout=None)

    @discord.ui.button(label='Orientações', style=discord.ButtonStyle.secondary, custom_id='valk_recruit_info', emoji='ℹ️')
    async def info(self, interaction: discord.Interaction, button: discord.ui.Button):
        embed = brand_embed(
            title='Orientações da candidatura',
            description=(
                'Este é o canal privado destinado à avaliação da sua candidatura à **VALKIRIA**.\n\n'
                '• Acompanhe as mensagens da equipe e responda quando solicitado.\n'
                '• Forneça informações claras e verdadeiras.\n'
                '• Aguarde a conclusão da análise neste canal.\n\n'
                '**Segurança:** nunca compartilhe senhas, códigos de acesso ou dados pessoais.'
            ),
            color=BRAND_MUTED,
        )
        await interaction.response.send_message(embed=embed, ephemeral=True)

    @discord.ui.button(label='Solicitar encerramento', style=discord.ButtonStyle.secondary, custom_id='valk_recruit_close_request', emoji='📩')
    async def close_request(self, interaction: discord.Interaction, button: discord.ui.Button):
        await interaction.response.send_message(
            embed=brand_embed(
                title='Solicitação encaminhada',
                description='Sua solicitação foi registrada e encaminhada à equipe. Aguarde o retorno de um responsável.',
                color=BRAND_MUTED,
            ),
            ephemeral=True,
        )
        await log_action(interaction.guild, f'📩 {interaction.user.mention} solicitou o encerramento do canal {interaction.channel.mention}.')

    @discord.ui.button(label='Aceitar jogador e fechar ticket', style=discord.ButtonStyle.success, custom_id='valk_recruit_admin_accept', emoji='✅')
    async def admin_accept(self, interaction: discord.Interaction, button: discord.ui.Button):
        # A aprovação pelo painel exige a permissão nativa Administrador.
        if not isinstance(interaction.user, discord.Member) or not interaction.user.guild_permissions.administrator:
            await interaction.response.send_message(
                embed=brand_embed(
                    title='Acesso não autorizado',
                    description='A aprovação pelo painel é exclusiva de integrantes com a permissão **Administrador** no Discord.',
                    color=BRAND_DANGER,
                ), ephemeral=True,
            )
            return
        channel = interaction.channel
        if not isinstance(channel, discord.TextChannel):
            await interaction.response.send_message('Este botão só pode ser utilizado em um canal de recrutamento.', ephemeral=True)
            return
        if not MEMBER_ROLE_ID or interaction.guild.get_role(MEMBER_ROLE_ID) is None:
            await interaction.response.send_message(
                embed=brand_embed(
                    title='Configuração necessária',
                    description='O cargo de membro ainda não foi configurado. Defina **MEMBER_ROLE_ID** no arquivo `.env` e reinicie o bot.',
                    color=BRAND_WARNING,
                ), ephemeral=True,
            )
            return
        rows = sb.table('recruitment_applications').select('nick').eq('discord_channel_id', str(channel.id)).eq('status', 'pending').limit(1).execute().data or []
        if not rows:
            await interaction.response.send_message('Não há candidatura pendente vinculada a este canal.', ephemeral=True)
            return
        await decide(interaction, str(rows[0]['nick']), 'approved', close_channel=True)

    @discord.ui.button(label='Recusar candidatura e fechar canal', style=discord.ButtonStyle.danger, custom_id='valk_recruit_admin_reject', emoji='🔒')
    async def admin_reject(self, interaction: discord.Interaction, button: discord.ui.Button):
        # Esta ação é deliberadamente restrita à permissão nativa de Administrador do Discord.
        if not isinstance(interaction.user, discord.Member) or not interaction.user.guild_permissions.administrator:
            await interaction.response.send_message(
                embed=brand_embed(
                    title='Acesso não autorizado',
                    description='Esta ação é exclusiva de integrantes que possuam a permissão **Administrador** neste servidor.',
                    color=BRAND_DANGER,
                ),
                ephemeral=True,
            )
            return

        channel = interaction.channel
        guild = interaction.guild
        if not isinstance(channel, discord.TextChannel) or guild is None:
            await interaction.response.send_message('Esta ação só pode ser utilizada dentro de um canal de candidatura.', ephemeral=True)
            return

        await interaction.response.defer(ephemeral=True, thinking=True)
        try:
            rows = sb.table('recruitment_applications').select('*').eq(
                'discord_channel_id', str(channel.id)
            ).eq('status', 'pending').order('created_at', desc=True).limit(1).execute().data or []
            if not rows:
                await interaction.followup.send(
                    embed=brand_embed(
                        title='Nenhuma candidatura pendente',
                        description='Não foi localizada uma candidatura aguardando decisão vinculada a este canal. Nenhuma alteração foi realizada.',
                        color=BRAND_WARNING,
                    ),
                    ephemeral=True,
                )
                return

            row = rows[0]
            nick = str(row.get('nick') or 'Candidato')
            sb.rpc('decide_recruitment_application_bot', {
                'p_id': row['id'], 'p_status': 'rejected', 'p_discord_id': str(interaction.user.id)
            }).execute()

            raw_discord = str(
                row.get('discord_user_id') or row.get('discord_username') or row.get('discord')
                or row.get('discord_tag') or row.get('discord_name') or ''
            ).strip()
            candidate = None
            if raw_discord:
                try:
                    candidate = await resolve_discord_member(guild, raw_discord)
                except Exception as exc:
                    log.info('Não foi possível localizar %s para notificação após recusa pelo painel: %s', nick, exc)

            dm_status = 'não enviada (conta não localizada ou mensagens privadas indisponíveis)'
            if candidate:
                try:
                    await candidate.send(embed=brand_embed(
                        title='Resultado da candidatura | VALKIRIA',
                        description=(
                            f'Olá, **{nick}**. A equipe concluiu a análise da sua candidatura.\n\n'
                            'Desta vez, sua entrada não foi aprovada. Agradecemos seu interesse e o tempo dedicado '
                            'ao processo seletivo. Acompanhe os comunicados do servidor para futuras oportunidades.'
                        ),
                        color=BRAND_DANGER,
                    ))
                    dm_status = 'mensagem privada enviada'
                except discord.Forbidden:
                    dm_status = 'não enviada (mensagens privadas bloqueadas)'
                except discord.HTTPException as exc:
                    dm_status = f'não enviada (erro do Discord: {exc.status})'

            channel_id = channel.id
            channel_name = channel.name
            await log_action(
                guild,
                f'🗑️ **CANDIDATURA RECUSADA — CANAL EXCLUÍDO**\n'
                f'**Jogador:** `{nick}`\n'
                f'**Canal removido:** `#{channel_name}` (`{channel_id}`)\n'
                f'**Responsável:** {interaction.user.mention} (`{interaction.user.id}`)\n'
                f'**Candidatura:** `{row.get("id", "não informado")}`\n'
                f'**Notificação privada:** {dm_status}\n'
                '**Resultado:** registro mantido no sistema; canal excluído.'
            )
            await channel.delete(reason=f'Candidatura de {nick} recusada por {interaction.user} — relatório enviado ao canal de logs')
            await interaction.followup.send(
                embed=brand_embed(
                    title='Recusa concluída',
                    description=(f'A candidatura de **{nick}** foi recusada e o canal `#{channel_name}` foi excluído.\n\n'
                                 f'**Notificação ao candidato:** {dm_status}.\n'
                                 'O relatório da operação foi enviado ao canal de logs.'),
                    color=BRAND_SUCCESS,
                ),
                ephemeral=True,
            )
        except Exception as exc:
            log.exception('Falha ao recusar candidatura pelo botão administrativo no canal %s.', channel.id)
            await interaction.followup.send(
                embed=brand_embed(
                    title='Não foi possível concluir a operação',
                    description='Ocorreu uma falha durante a recusa. Verifique os registros do bot antes de tentar novamente.\n'
                                f'**Detalhe técnico:** `{str(exc)[:300]}`',
                    color=BRAND_DANGER,
                ),
                ephemeral=True,
            )


async def decide(interaction: discord.Interaction, nick: str, status: str, close_channel: bool = False):
    if not await staff_only(interaction):
        return
    await interaction.response.defer(ephemeral=True)
    row_resp = sb.table('recruitment_applications').select('*').ilike('nick', nick).eq('status', 'pending').order('created_at', desc=True).limit(1).execute()
    rows = row_resp.data or []
    if not rows:
        await interaction.followup.send(f'Não encontrei candidatura pendente para `{nick}`.', ephemeral=True)
        return
    row = rows[0]
    # Resolve o Discord antes da decisão para permitir @username e ID numérico.
    candidate_member = None
    candidate_id = str(
        row.get('discord_user_id')
        or row.get('discord_username')
        or row.get('discord')
        or row.get('discord_tag')
        or row.get('discord_name')
        or ''
    ).strip()
    dm_status = 'não foi possível localizar a conta Discord do candidato'
    try:
        candidate_member = await resolve_discord_member(interaction.guild, candidate_id)
        candidate_id = str(candidate_member.id)
        if str(row.get('discord_user_id') or '') != candidate_id:
            sb.table('recruitment_applications').update({
                'discord_user_id': candidate_id
            }).eq('id', row['id']).execute()
            row['discord_user_id'] = candidate_id
    except Exception as exc:
        dm_status = str(exc)
        log.warning('Não foi possível resolver o Discord da candidatura %s (%s): %s', row.get('id'), nick, exc)

    member_role = None
    if status == 'approved' and candidate_member is not None:
        if not MEMBER_ROLE_ID:
            await interaction.followup.send('A candidatura não foi alterada: configure MEMBER_ROLE_ID no .env para atribuir automaticamente o cargo de membro.', ephemeral=True)
            return
        member_role = interaction.guild.get_role(MEMBER_ROLE_ID) if interaction.guild else None
        if member_role is None:
            await interaction.followup.send('A candidatura não foi alterada: o cargo definido em MEMBER_ROLE_ID não foi encontrado no servidor.', ephemeral=True)
            return

    result = sb.rpc('decide_recruitment_application_bot', {
        'p_id': row['id'], 'p_status': status, 'p_discord_id': str(interaction.user.id)
    }).execute()
    role_status = 'não aplicável'
    if status == 'approved' and candidate_member is not None and member_role is not None:
        try:
            if member_role not in candidate_member.roles:
                await candidate_member.add_roles(member_role, reason=f'Candidatura VALKIRIA aprovada por {interaction.user}')
            role_status = f'cargo {member_role.name} atribuído'
        except discord.Forbidden:
            role_status = 'falha: o bot não tem permissão para atribuir o cargo configurado'
        except discord.HTTPException as exc:
            role_status = f'falha ao atribuir cargo (HTTP {exc.status})'
    decision = result.data or {}
    # Notifica por DM tanto na aprovação quanto na recusa e informa o resultado à STAFF.
    if candidate_member is not None:
        try:
            candidate_user = candidate_member
            if status == 'approved':
                dm_embed = brand_embed(
                    title='🎉 Candidatura aprovada — VALKIRIA',
                    description=(
                        f'Olá, **{nick}**! A equipe analisou seu pedido e **aprovou sua entrada na VALKIRIA**.\n\n'
                        'Você foi cadastrado no site como **Recruta**. Seja bem-vindo! '
                        'Acompanhe o servidor para receber as próximas orientações.'
                    ),
                    color=discord.Color.green(),
                )
            else:
                dm_embed = brand_embed(
                    title='Candidatura recusada — VALKIRIA',
                    description=(
                        f'Olá, **{nick}**. A equipe analisou seu pedido e, desta vez, **não aprovou sua entrada na VALKIRIA**.\n\n'
                        'Agradecemos seu interesse e o tempo dedicado ao recrutamento. '
                        'Você poderá acompanhar futuros períodos de recrutamento no nosso servidor.'
                    ),
                    color=discord.Color.red(),
                )
            dm_embed.set_footer(text='Mensagem automática de recrutamento • VALKIRIA')
            await candidate_user.send(embed=dm_embed)
            dm_status = 'DM enviada'
        except discord.Forbidden:
            dm_status = 'DM bloqueada pelas configurações de privacidade do jogador'
            log.warning('DM de decisão não entregue ao candidato %s: mensagens privadas bloqueadas.', candidate_id)
        except discord.HTTPException as exc:
            dm_status = f'falha no Discord ao enviar DM (código {exc.status})'
            log.exception('Falha ao enviar DM de decisão ao candidato %s.', candidate_id)
    channel_id = row.get('discord_channel_id')
    channel = interaction.guild.get_channel(int(channel_id)) if channel_id and interaction.guild else None
    if isinstance(channel, discord.TextChannel):
        desired_channel_name = re.sub(r'[^a-z0-9_-]', '-', nick.lower()).strip('-_')[:90] or 'candidato'
        if channel.name != desired_channel_name:
            await channel.edit(name=desired_channel_name, reason='Manter o nick do jogador como nome do canal')
        if status == 'approved':
            await channel.send(embed=brand_embed(
                title='Candidatura aprovada',
                description=(f'Parabéns, **{nick}**! Sua candidatura foi aprovada e seu cadastro foi vinculado à sua conta Discord.\n\n'
                             'O cargo de membro foi processado automaticamente. Este atendimento será encerrado; em caso de dúvidas, procure a equipe.'),
                color=BRAND_SUCCESS,
            ))
            if close_channel:
                try:
                    if candidate_member is not None:
                        await channel.set_permissions(candidate_member, view_channel=True, send_messages=False, add_reactions=False, reason='Candidatura aprovada; encerramento do atendimento')
                    closed_name = re.sub(r'[^a-z0-9_-]', '-', f'fechado-{nick.lower()}').strip('-_')[:95] or 'recrutamento-fechado'
                    await channel.edit(name=closed_name, reason='Candidatura aprovada e ticket encerrado')
                    await log_action(interaction.guild, f'🔒 **TICKET DE RECRUTAMENTO ENCERRADO**\n**Jogador:** `{nick}`\n**Canal:** {channel.mention}\n**Responsável:** {interaction.user.mention}\n**Vinculação Discord:** `{candidate_id or "não identificada"}`\n**Cargo:** {role_status}')
                except Exception:
                    log.exception('Candidatura %s aprovada, mas houve falha ao encerrar o canal.', row.get('id'))
        else:
            channel_id = channel.id
            channel_name = channel.name
            await log_action(
                interaction.guild,
                f'🗑️ **CANDIDATURA RECUSADA — CANAL EXCLUÍDO**\n'
                f'**Jogador:** `{nick}`\n**Canal removido:** `#{channel_name}` (`{channel_id}`)\n'
                f'**Responsável:** {interaction.user.mention} (`{interaction.user.id}`)\n'
                f'**Candidatura:** `{row.get("id", "não informado")}`\n'
                f'**Notificação privada:** {dm_status}\n'
                '**Resultado:** registro mantido no sistema; canal excluído.'
            )
            await channel.delete(reason=f'Candidatura de {nick} recusada por {interaction.user} — relatório enviado aos logs')
    label = 'aprovada e cadastro vinculado como Recruta' if status == 'approved' else 'recusada; canal excluído e relatório enviado aos logs'
    await interaction.followup.send(f'Inscrição de **{nick}** {label}.\n**Notificação:** {dm_status}.\n**Cargo no Discord:** {role_status}.', ephemeral=True)
    if status == 'approved':
        await log_action(interaction.guild, f"✅ **{nick}** — candidatura aprovada por {interaction.user.mention}. Notificação: {dm_status}.")


@recrutamento.command(name='aceitar', description='Aprova uma candidatura pendente pelo nick Minecraft')
@app_commands.describe(jogador='Nick Minecraft do candidato')
async def recruitment_accept(interaction: discord.Interaction, jogador: str):
    await decide(interaction, jogador.strip(), 'approved')


@recrutamento.command(name='recusar', description='Recusa uma candidatura pendente pelo nick Minecraft')
@app_commands.describe(jogador='Nick Minecraft do candidato')
async def recruitment_reject(interaction: discord.Interaction, jogador: str):
    await decide(interaction, jogador.strip(), 'rejected')


class BulkRejectConfirmView(discord.ui.View):
    def __init__(self, rows: list[dict], requester_id: int):
        super().__init__(timeout=90)
        self.rows = rows
        self.requester_id = requester_id
        self.finished = False

    async def interaction_check(self, interaction: discord.Interaction) -> bool:
        if interaction.user.id != self.requester_id:
            await interaction.response.send_message('Somente quem iniciou esta operação pode confirmá-la.', ephemeral=True)
            return False
        return await staff_only(interaction)

    @discord.ui.button(label='Confirmar recusa em massa', style=discord.ButtonStyle.danger, emoji='⛔')
    async def confirm(self, interaction: discord.Interaction, button: discord.ui.Button):
        if self.finished:
            await interaction.response.send_message('Esta operação já foi concluída.', ephemeral=True)
            return
        self.finished = True
        for child in self.children:
            child.disabled = True
        await interaction.response.edit_message(content='Processando as candidaturas pendentes. Isso pode levar alguns instantes…', embed=None, view=self)
        processed = 0
        failed = 0
        dm_sent = 0
        guild = interaction.guild
        for row in self.rows:
            nick = str(row.get('nick') or 'Candidato')
            try:
                # A decisão é feita pelo ID da candidatura, evitando atingir outra inscrição com o mesmo nick.
                sb.rpc('decide_recruitment_application_bot', {
                    'p_id': row['id'], 'p_status': 'rejected', 'p_discord_id': str(interaction.user.id)
                }).execute()
                processed += 1

                candidate = None
                raw_discord = str(row.get('discord_user_id') or row.get('discord_username') or row.get('discord') or row.get('discord_tag') or row.get('discord_name') or '').strip()
                if guild and raw_discord:
                    try:
                        candidate = await resolve_discord_member(guild, raw_discord)
                    except Exception as exc:
                        log.info('Não foi possível localizar o candidato %s para DM: %s', nick, exc)
                if candidate:
                    try:
                        dm = brand_embed(
                            title='Atualização da candidatura',
                            description=(f'Olá, **{nick}**. A equipe concluiu a análise da sua candidatura à **VALKIRIA**.\n\n'
                                         'Desta vez, sua entrada não foi aprovada. Agradecemos seu interesse e o tempo dedicado. '
                                         'Você poderá acompanhar futuras oportunidades de recrutamento no servidor.'),
                            color=BRAND_DANGER,
                        )
                        await candidate.send(embed=dm)
                        dm_sent += 1
                    except discord.HTTPException:
                        log.info('Não foi possível enviar DM de recusa para %s.', nick)
                channel_id = row.get('discord_channel_id')
                channel = guild.get_channel(int(channel_id)) if guild and channel_id and str(channel_id).isdigit() else None
                if isinstance(channel, discord.TextChannel):
                    channel_id = channel.id
                    channel_name = channel.name
                    dm_status_bulk = 'mensagem privada enviada' if candidate else 'não enviada ou não disponível'
                    await log_action(
                        guild,
                        f'🗑️ **CANDIDATURA RECUSADA — CANAL EXCLUÍDO (RECUSA EM MASSA)**\n'
                        f'**Jogador:** `{nick}`\n**Canal removido:** `#{channel_name}` (`{channel_id}`)\n'
                        f'**Responsável:** {interaction.user.mention} (`{interaction.user.id}`)\n'
                        f'**Candidatura:** `{row.get("id", "não informado")}`\n'
                        f'**Notificação privada:** {dm_status_bulk}\n'
                        '**Resultado:** registro mantido no sistema; canal excluído.'
                    )
                    await channel.delete(reason=f'Candidatura de {nick} recusada em massa por {interaction.user} — relatório enviado aos logs')
            except Exception:
                failed += 1
                log.exception('Falha ao recusar candidatura em massa: id=%s nick=%s', row.get('id'), nick)

        summary = brand_embed(
            title='Operação concluída',
            description=(f'**Candidaturas processadas:** {processed}\n'
                         f'**Falhas:** {failed}\n'
                         f'**Mensagens privadas entregues:** {dm_sent}\n\n'
                         'As notificações privadas podem não ser entregues quando o candidato bloqueia DMs.'),
            color=BRAND_SUCCESS if failed == 0 else BRAND_WARNING,
        )
        await interaction.edit_original_response(content=None, embed=summary, view=self)
        if guild:
            await log_action(guild, f'📋 **RELATÓRIO DE RECUSA EM MASSA**\n**Responsável:** {interaction.user.mention}\n**Candidaturas processadas:** {processed}\n**Falhas:** {failed}\n**Mensagens privadas entregues:** {dm_sent}.')

    @discord.ui.button(label='Cancelar', style=discord.ButtonStyle.secondary, emoji='↩️')
    async def cancel(self, interaction: discord.Interaction, button: discord.ui.Button):
        self.finished = True
        for child in self.children:
            child.disabled = True
        await interaction.response.edit_message(content='Operação cancelada. Nenhuma candidatura foi alterada.', embed=None, view=self)


@recusar_group.command(name='todos', description='Recusa todas as candidaturas pendentes após confirmação')
async def reject_all_applications(interaction: discord.Interaction):
    if not await staff_only(interaction):
        return
    await interaction.response.defer(ephemeral=True, thinking=True)
    rows = sb.table('recruitment_applications').select('*').eq('status', 'pending').order('created_at').limit(500).execute().data or []
    if not rows:
        await interaction.followup.send(embed=brand_embed(
            title='Fila de recrutamento', description='Não existem candidaturas pendentes para processar.', color=BRAND_MUTED
        ), ephemeral=True)
        return
    embed = brand_embed(
        title='Confirmar recusa em massa',
        description=(f'Foram encontradas **{len(rows)} candidatura(s) pendente(s)**.\n\n'
                     'Ao confirmar, todas serão marcadas como recusadas, os candidatos serão notificados por mensagem privada '
                     'quando possível e os canais de recrutamento serão encerrados para novas mensagens.\n\n'
                     '**Esta ação não pode ser desfeita pelo bot.**'),
        color=BRAND_DANGER,
    )
    embed.add_field(name='Solicitado por', value=interaction.user.mention, inline=True)
    embed.add_field(name='Limite desta execução', value='Até 500 candidaturas', inline=True)
    await interaction.followup.send(embed=embed, view=BulkRejectConfirmView(rows, interaction.user.id), ephemeral=True)


@recrutamento.command(name='pendentes', description='Lista candidaturas aguardando avaliação')
async def recruitment_pending(interaction: discord.Interaction):
    if not await staff_only(interaction):
        return
    rows = sb.table('recruitment_applications').select('nick,discord_user_id,created_at,discord_channel_id').eq('status', 'pending').order('created_at').limit(20).execute().data or []
    if not rows:
        await interaction.response.send_message('Não há candidaturas pendentes.', ephemeral=True)
        return
    lines = [f"• **{r['nick']}** — <@{r['discord_user_id']}> — {('<#'+r['discord_channel_id']+'>') if r.get('discord_channel_id') else 'canal aguardando'}" for r in rows]
    await interaction.response.send_message(embed=brand_embed(title='Candidaturas pendentes', description='\n'.join(lines), color=discord.Color.orange()), ephemeral=True, allowed_mentions=discord.AllowedMentions.none())


@membro.command(name='adicionar', description='Adiciona um membro à lista do site')
@app_commands.describe(nick='Nick Minecraft', cargo='Cargo inicial')
@app_commands.choices(cargo=[app_commands.Choice(name=x, value=x) for x in ['Recruta','Membro','Oficial','Vice-líder','Líder']])
async def member_add(interaction: discord.Interaction, nick: str, cargo: app_commands.Choice[str]):
    if not await staff_only(interaction): return
    if not re.fullmatch(r'[A-Za-z0-9_.]{3,16}', nick):
        await interaction.response.send_message('Nick inválido (3–16 letras, números, _ ou ponto).', ephemeral=True); return
    sb.table('members').insert({'nick': nick, 'role': cargo.value}).execute()
    await record_history(nick, 'Adição', f'Membro adicionado como {cargo.value}', interaction.user)
    await interaction.response.send_message(f'**{nick}** adicionado como **{cargo.value}**.', ephemeral=True)
    await log_action(interaction.guild, f'➕ **{nick}** adicionado como **{cargo.value}** por {interaction.user.mention}.')


@membro.command(name='remover', description='Remove um membro da lista do site')
@app_commands.describe(nick='Nick Minecraft')
async def member_remove(interaction: discord.Interaction, nick: str):
    if not await staff_only(interaction): return
    res = sb.table('members').delete().ilike('nick', nick).execute()
    if not res.data:
        await interaction.response.send_message(f'Não encontrei **{nick}**.', ephemeral=True); return
    await record_history(nick, 'Remoção', 'Membro removido da lista do site', interaction.user)
    await interaction.response.send_message(f'**{nick}** removido da lista de membros.', ephemeral=True)
    await log_action(interaction.guild, f'➖ **{nick}** removido por {interaction.user.mention}.')


@membro.command(name='cargo', description='Altera o cargo de um membro')
@app_commands.describe(nick='Nick Minecraft', cargo='Novo cargo')
@app_commands.choices(cargo=[app_commands.Choice(name=x, value=x) for x in ['Recruta','Membro','Oficial','Vice-líder','Líder']])
async def member_role(interaction: discord.Interaction, nick: str, cargo: app_commands.Choice[str]):
    if not await staff_only(interaction): return
    res = sb.table('members').update({'role': cargo.value}).ilike('nick', nick).execute()
    if not res.data:
        await interaction.response.send_message(f'Não encontrei **{nick}**.', ephemeral=True); return
    await record_history(nick, 'Alteração de cargo', f'Novo cargo: {cargo.value}', interaction.user)
    await interaction.response.send_message(f'Cargo de **{nick}** alterado para **{cargo.value}**.', ephemeral=True)
    await log_action(interaction.guild, f'✏️ Cargo de **{nick}** alterado para **{cargo.value}** por {interaction.user.mention}.')


class MembersPanel(discord.ui.View):
    def __init__(self):
        super().__init__(timeout=None)

    @discord.ui.button(label='Candidaturas pendentes', style=discord.ButtonStyle.primary, custom_id='valk_panel_pending', emoji='📨')
    async def pending(self, interaction: discord.Interaction, button: discord.ui.Button):
        if not await staff_only(interaction): return
        rows = sb.table('recruitment_applications').select('nick,discord_user_id,discord_channel_id').eq('status', 'pending').order('created_at').limit(20).execute().data or []
        desc = '\n'.join(f"• **{r['nick']}** — {('<#'+r['discord_channel_id']+'>') if r.get('discord_channel_id') else 'canal em criação'}" for r in rows) or 'Nenhuma candidatura pendente.'
        await interaction.response.send_message(embed=brand_embed(title='Fila de recrutamento', description=desc, color=discord.Color.orange()), ephemeral=True, allowed_mentions=discord.AllowedMentions.none())

    @discord.ui.button(label='Atualizar painel', style=discord.ButtonStyle.secondary, custom_id='valk_panel_refresh', emoji='🔄')
    async def refresh(self, interaction: discord.Interaction, button: discord.ui.Button):
        if not await staff_only(interaction): return
        counts = sb.table('recruitment_applications').select('id', count='exact').eq('status', 'pending').execute()
        embed = brand_embed(title='Central de operações | VALKIRIA', description='Gestão administrativa do clã em um só lugar.\n\nSelecione uma ação abaixo para consultar recrutamento, acompanhar indicadores e administrar a equipe.', color=BRAND_COLOR)
        embed.add_field(name='Candidaturas aguardando análise', value=f'**{counts.count or 0}**', inline=True)
        embed.add_field(name='Atalhos', value='`/recrutamento` • `/membro` • `/punicoes` • `/evento` • `/meta`', inline=False)
        embed.set_thumbnail(url='https://cdn.discordapp.com/embed/avatars/5.png')
        await interaction.response.edit_message(embed=embed, view=self)

    @discord.ui.button(label='Resumo do clã', style=discord.ButtonStyle.success, custom_id='valk_panel_summary', emoji='📊')
    async def summary(self, interaction: discord.Interaction, button: discord.ui.Button):
        if not await staff_only(interaction): return
        members=sb.table('members').select('id',count='exact').execute().count or 0
        pending=sb.table('recruitment_applications').select('id',count='exact').eq('status','pending').execute().count or 0
        sanctions=sb.table('member_sanctions').select('id',count='exact').execute().count or 0
        goals=sb.table('clan_goals').select('id',count='exact').eq('completed',False).execute().count or 0
        embed=brand_embed(title='Resumo da VALKIRIA',description=f'**Membros:** {members}\n**Candidaturas pendentes:** {pending}\n**Punições registradas:** {sanctions}\n**Metas ativas:** {goals}',color=discord.Color.from_rgb(190,35,45))
        await interaction.response.send_message(embed=embed,ephemeral=True)

    @discord.ui.button(label='Agenda', style=discord.ButtonStyle.secondary, custom_id='valk_panel_events', emoji='📅')
    async def events(self, interaction: discord.Interaction, button: discord.ui.Button):
        if not await staff_only(interaction): return
        rows=sb.table('clan_events').select('title,starts_at').gte('starts_at',datetime.now(timezone.utc).isoformat()).order('starts_at').limit(5).execute().data or []
        desc='\n'.join(f"• **{r['title']}** — <t:{int(datetime.fromisoformat(r['starts_at'].replace('Z','+00:00')).timestamp())}:R>" for r in rows) or 'Nenhum evento futuro.'
        await interaction.response.send_message(embed=brand_embed(title='Próximos eventos',description=desc,color=discord.Color.blurple()),ephemeral=True)

    @discord.ui.button(label='Metas', style=discord.ButtonStyle.secondary, custom_id='valk_panel_goals', emoji='🎯')
    async def goals(self, interaction: discord.Interaction, button: discord.ui.Button):
        if not await staff_only(interaction): return
        rows=sb.table('clan_goals').select('title,current,target').eq('completed',False).limit(8).execute().data or []
        desc='\n'.join(f"• **{r['title']}** — {r['current']}/{r['target']}" for r in rows) or 'Nenhuma meta ativa.'
        await interaction.response.send_message(embed=brand_embed(title='Metas ativas',description=desc,color=discord.Color.gold()),ephemeral=True)


@bot.tree.command(name='painel_membros', description='Publica a central administrativa interativa da VALKIRIA')
async def members_panel(interaction: discord.Interaction):
    if not await staff_only(interaction): return
    counts = sb.table('recruitment_applications').select('id', count='exact').eq('status', 'pending').execute()
    embed = brand_embed(title='Central de operações | VALKIRIA', description='Painel administrativo oficial do clã. Utilize os controles para acompanhar os indicadores e acessar as principais rotinas.', color=BRAND_COLOR)
    embed.add_field(name='Candidaturas pendentes', value=f'**{counts.count or 0}**', inline=True)
    embed.add_field(name='Recrutamento', value='`/recrutamento aceitar` • `/recrutamento recusar` • `/recusar todos`', inline=False)
    embed.add_field(name='Administração', value='`/membro` • `/punicoes` • `/evento` • `/meta`', inline=False)
    embed.set_thumbnail(url='https://cdn.discordapp.com/embed/avatars/5.png')
    await interaction.response.send_message(embed=embed, view=MembersPanel())


@tasks.loop(seconds=POLL_SECONDS)
async def poll_applications():
    guild = bot.get_guild(GUILD_ID)
    if not guild:
        log.error('Servidor Discord %s não encontrado pelo bot. Confira DISCORD_GUILD_ID e se o bot foi convidado.', GUILD_ID)
        return
    try:
        rows = sb.table('recruitment_applications').select('*').eq('status', 'pending').is_('discord_channel_id', 'null').order('created_at').limit(30).execute().data or []
        # O site pode gravar o Discord como username em outra coluna; não filtre
        # apenas por discord_user_id, pois isso impedia a candidatura de entrar na fila.
        rows = [
            row for row in rows
            if any(str(row.get(field) or '').strip() for field in (
                'discord_user_id', 'discord_username', 'discord', 'discord_tag', 'discord_name'
            ))
        ]
        if rows:
            log.info('Fila de recrutamento: %s candidatura(s) pendente(s) para criação de canal.', len(rows))
        for row in rows:
            application_id = str(row.get('id', ''))
            retry_at = _delivery_retry_after.get(application_id)
            if retry_at and datetime.now(timezone.utc) < retry_at:
                continue
            try:
                await create_application_channel(guild, row)
                _delivery_retry_after.pop(application_id, None)
            except Exception as exc:
                log.exception('Falha ao criar canal privado para candidatura %s (nick=%s).', application_id, row.get('nick'))
                await notify_delivery_failure(guild, row, str(exc))
    except Exception:
        log.exception('Falha ao consultar candidaturas no Supabase')


@poll_applications.before_loop
async def before_poll():
    await bot.wait_until_ready()


async def refresh_open_ticket_panels(guild: discord.Guild):
    """Atualiza mensagens antigas de tickets pendentes para incluir os novos controles."""
    try:
        rows = sb.table('recruitment_applications').select('discord_channel_id').eq('status', 'pending').limit(500).execute().data or []
        updated = 0
        for row in rows:
            raw_channel_id = str(row.get('discord_channel_id') or '')
            if not raw_channel_id.isdigit():
                continue
            channel = guild.get_channel(int(raw_channel_id))
            if not isinstance(channel, discord.TextChannel):
                continue
            try:
                async for message in channel.history(limit=30):
                    if message.author.id != bot.user.id or not message.embeds:
                        continue
                    if any(embed.footer and 'Candidatura' in (embed.footer.text or '') for embed in message.embeds):
                        await message.edit(view=RecruitmentChannelView())
                        updated += 1
                        break
            except discord.HTTPException:
                log.warning('Não foi possível atualizar o painel do ticket %s.', channel.id, exc_info=True)
        if updated:
            log.info('Painéis de %s ticket(s) pendente(s) foram atualizados.', updated)
    except Exception:
        log.exception('Falha ao atualizar os painéis dos tickets pendentes.')


@bot.event
async def on_ready():
    if not poll_applications.is_running():
        poll_applications.start()
    bot.add_view(RecruitmentChannelView())
    bot.add_view(MembersPanel())
    guild_for_panels = bot.get_guild(GUILD_ID)
    if guild_for_panels:
        await refresh_open_ticket_panels(guild_for_panels)
    try:
        active_polls = sb.table('clan_polls').select('id,options').eq('active', True).limit(100).execute().data or []
        for poll in active_polls:
            bot.add_view(PollView(str(poll['id']), poll.get('options') or []))
    except Exception:
        log.exception('Falha ao restaurar botões das enquetes')
    try:
        guild_ref = discord.Object(id=GUILD_ID)
        bot.tree.copy_global_to(guild=guild_ref)
        synced = await bot.tree.sync(guild=guild_ref)
        log.info('Conectado como %s; %s comandos sincronizados.', bot.user, len(synced))
    except Exception:
        log.exception('Falha ao sincronizar comandos')
    guild = bot.get_guild(GUILD_ID)
    if guild:
        category = guild.get_channel(CATEGORY_ID)
        me = guild.me
        log.info('Bot VALKIRIA online em %s (%s). Categoria=%s (%s).', guild.name, guild.id,
                 getattr(category, 'name', 'NÃO ENCONTRADA'), CATEGORY_ID)
        if me:
            log.info('Permissões globais do bot: manage_channels=%s, view_channel=%s.',
                     me.guild_permissions.manage_channels, me.guild_permissions.view_channel)
    else:
        log.error('Bot online, mas não encontrou o servidor configurado (DISCORD_GUILD_ID=%s).', GUILD_ID)
    log.info('Bot VALKIRIA online.')



# ---------------------------------------------------------------------------
# Sistemas adicionais de gestão: histórico, atividade, punições, eventos,
# metas, enquetes e backup. Todos os dados persistentes ficam no Supabase.
# ---------------------------------------------------------------------------

def db_rows(table: str, columns: str = '*', limit: int = 100):
    return sb.table(table).select(columns).limit(limit).execute().data or []

async def record_history(nick: str, action: str, details: str, actor: discord.abc.User):
    sb.table('member_history').insert({
        'nick': nick, 'action': action, 'details': details[:1000],
        'actor_discord_id': str(actor.id)
    }).execute()

async def find_member(nick: str):
    res = sb.table('members').select('*').ilike('nick', nick).limit(1).execute()
    return (res.data or [None])[0]

async def set_valk_nickname(member: discord.Member, minecraft_nick: str) -> bool:
    """Define o apelido Discord no padrão [VALK] NickMinecraft."""
    desired = f'[VALK] {minecraft_nick}'[:32]
    if member.nick == desired:
        return False
    await member.edit(nick=desired, reason='Sincronização automática de nick da VALKIRIA')
    return True


@membro.command(name='sincronizar_nicks', description='Atualiza o nick Discord de todos os membros vinculados')
async def member_sync_nicknames(interaction: discord.Interaction):
    if not await staff_only(interaction): return
    await interaction.response.defer(ephemeral=True, thinking=True)
    rows = sb.table('members').select('nick,discord_user_id').not_.is_('discord_user_id', 'null').execute().data or []
    updated = 0
    unchanged = 0
    missing = 0
    failed = []
    guild = interaction.guild
    if guild is None:
        await interaction.followup.send('Este comando só pode ser usado dentro do servidor.', ephemeral=True)
        return
    for row in rows:
        nick = str(row.get('nick') or '').strip()
        raw_id = str(row.get('discord_user_id') or '').strip()
        if not nick or not raw_id.isdigit():
            missing += 1
            continue
        member = guild.get_member(int(raw_id))
        if member is None:
            try:
                member = await guild.fetch_member(int(raw_id))
            except discord.NotFound:
                missing += 1
                continue
            except discord.HTTPException as exc:
                failed.append(f'{nick}: erro ao buscar membro ({exc.status})')
                continue
        try:
            changed = await set_valk_nickname(member, nick)
            if changed:
                updated += 1
            else:
                unchanged += 1
            await asyncio.sleep(0.35)
        except discord.Forbidden:
            failed.append(f'{nick}: sem permissão (cargo do bot ou permissão Gerenciar Apelidos)')
        except discord.HTTPException as exc:
            failed.append(f'{nick}: erro Discord HTTP {exc.status}')
    summary = (f'**Sincronização concluída.**\n'
               f'Atualizados: **{updated}**\n'
               f'Já estavam corretos: **{unchanged}**\n'
               f'Conta não encontrada/vínculo inválido: **{missing}**\n'
               f'Falhas: **{len(failed)}**')
    if failed:
        summary += '\n\n' + '\n'.join(f'• {item}' for item in failed[:10])
    await interaction.followup.send(summary, ephemeral=True)
    await log_action(guild, f'🏷️ Sincronização de apelidos concluída por {interaction.user.mention}: {updated} atualizados, {unchanged} corretos, {missing} não encontrados, {len(failed)} falhas.')


@membro.command(name='vincular', description='Vincula um membro do site à conta Discord')
@app_commands.describe(nick='Nick Minecraft cadastrado no site', usuario='Conta Discord correspondente')
async def member_link(interaction: discord.Interaction, nick: str, usuario: discord.Member):
    if not await staff_only(interaction): return
    row=await find_member(nick)
    if not row:
        await interaction.response.send_message('Membro não encontrado no site.',ephemeral=True); return
    sb.table('members').update({'discord_user_id':str(usuario.id)}).eq('id',row['id']).execute()
    nickname_status = 'apelido atualizado'
    try:
        await set_valk_nickname(usuario, nick)
    except discord.Forbidden:
        nickname_status = 'vínculo salvo, mas não consegui alterar o apelido (verifique as permissões e a hierarquia de cargos do bot)'
    except discord.HTTPException as exc:
        nickname_status = f'vínculo salvo, mas o Discord retornou erro HTTP {exc.status} ao alterar o apelido'
    await record_history(nick,'Vínculo Discord',f'Conta vinculada: {usuario} ({usuario.id})',interaction.user)
    await interaction.response.send_message(f'Conta {usuario.mention} vinculada a **{nick}**; {nickname_status}.',ephemeral=True)
    await log_action(interaction.guild,f'🔗 {usuario.mention} vinculado ao membro **{nick}** por {interaction.user.mention}.')

@membro.command(name='info', description='Mostra os dados e atividade de um membro')
@app_commands.describe(nick='Nick Minecraft')
async def member_info(interaction: discord.Interaction, nick: str):
    if not await staff_only(interaction): return
    row = await find_member(nick)
    if not row:
        await interaction.response.send_message(f'Não encontrei **{nick}** na lista do clã.', ephemeral=True); return
    hist = sb.table('member_history').select('created_at,action,details').ilike('nick', nick).order('created_at', desc=True).limit(5).execute().data or []
    activity = sb.table('member_activity').select('last_seen_at,message_count').eq('discord_user_id', str(row.get('discord_user_id') or '0')).limit(1).execute().data or []
    last = activity[0] if activity else {}
    embed = brand_embed(title=f"Ficha de {row['nick']}", color=discord.Color.from_rgb(190,35,45))
    embed.add_field(name='Cargo', value=row.get('role','Membro'), inline=True)
    embed.add_field(name='Desde', value=str(row.get('since','—')), inline=True)
    embed.add_field(name='Mensagens registradas', value=str(last.get('message_count',0)), inline=True)
    embed.add_field(name='Última atividade', value=str(last.get('last_seen_at','Sem registro')), inline=False)
    if hist: embed.add_field(name='Últimas alterações', value='\n'.join(f"• {h['action']}: {h.get('details','')}" for h in hist)[:1000], inline=False)
    await interaction.response.send_message(embed=embed, ephemeral=True)

@membro.command(name='historico', description='Consulta o histórico administrativo de um membro')
async def member_history(interaction: discord.Interaction, nick: str):
    if not await staff_only(interaction): return
    rows = sb.table('member_history').select('*').ilike('nick', nick).order('created_at', desc=True).limit(20).execute().data or []
    if not rows:
        await interaction.response.send_message('Nenhum registro encontrado.', ephemeral=True); return
    desc='\n'.join(f"`{str(r.get('created_at',''))[:16]}` **{r['action']}** — {r.get('details','')} (por <@{r.get('actor_discord_id','0')}>)" for r in rows)
    await interaction.response.send_message(embed=brand_embed(title=f'Histórico: {nick}', description=desc[:4000], color=discord.Color.blurple()), ephemeral=True, allowed_mentions=discord.AllowedMentions.none())

async def change_member_role(interaction: discord.Interaction, nick: str, cargo: str, action: str):
    row = await find_member(nick)
    if not row:
        await interaction.response.send_message(f'Não encontrei **{nick}**.', ephemeral=True); return
    sb.table('members').update({'role':cargo}).eq('id',row['id']).execute()
    await record_history(row['nick'], action, f"{row.get('role')} → {cargo}", interaction.user)
    await interaction.response.send_message(f"Cargo de **{nick}** atualizado para **{cargo}**.", ephemeral=True)
    await log_action(interaction.guild, f'🔁 **{nick}**: {row.get("role")} → **{cargo}** por {interaction.user.mention}.')

@membro.command(name='promover', description='Promove um membro para o próximo cargo')
async def member_promote(interaction: discord.Interaction, nick: str):
    if not await staff_only(interaction): return
    order=['Recruta','Membro','Oficial','Vice-líder','Líder']; row=await find_member(nick)
    if not row: await interaction.response.send_message('Membro não encontrado.',ephemeral=True); return
    try: new=order[min(order.index(row['role'])+1,len(order)-1)]
    except ValueError: new='Membro'
    if new==row['role']: await interaction.response.send_message('O membro já está no cargo máximo.',ephemeral=True); return
    await change_member_role(interaction,nick,new,'Promoção')

@membro.command(name='rebaixar', description='Rebaixa um membro para o cargo anterior')
async def member_demote(interaction: discord.Interaction, nick: str):
    if not await staff_only(interaction): return
    order=['Recruta','Membro','Oficial','Vice-líder','Líder']; row=await find_member(nick)
    if not row: await interaction.response.send_message('Membro não encontrado.',ephemeral=True); return
    try: new=order[max(order.index(row['role'])-1,0)]
    except ValueError: new='Recruta'
    if new==row['role']: await interaction.response.send_message('O membro já está no cargo mínimo.',ephemeral=True); return
    await change_member_role(interaction,nick,new,'Rebaixamento')

@membro.command(name='ausente', description='Registra uma ausência justificada')
async def member_absent(interaction: discord.Interaction, nick: str, motivo: str):
    if not await staff_only(interaction): return
    if not await find_member(nick): await interaction.response.send_message('Membro não encontrado.',ephemeral=True); return
    sb.table('member_history').insert({'nick':nick,'action':'Ausência','details':motivo[:1000],'actor_discord_id':str(interaction.user.id)}).execute()
    await interaction.response.send_message(f'📌 Ausência de **{nick}** registrada.',ephemeral=True)
    await log_action(interaction.guild,f'📌 Ausência registrada para **{nick}**: {motivo[:500]}')

@membro.command(name='atividade', description='Lista membros sem atividade recente')
@app_commands.describe(dias='Considerar inativo após quantos dias (padrão 14)')
async def member_inactivity(interaction: discord.Interaction, dias: app_commands.Range[int,1,365]=14):
    if not await staff_only(interaction): return
    members=sb.table('members').select('nick,role,discord_user_id').limit(500).execute().data or []
    acts=sb.table('member_activity').select('discord_user_id,last_seen_at').limit(1000).execute().data or []
    amap={a['discord_user_id']:a.get('last_seen_at') for a in acts}; cutoff=datetime.now(timezone.utc)-timedelta(days=dias)
    inactive=[]
    for m in members:
        stamp=amap.get(str(m.get('discord_user_id') or ''))
        try: old=not stamp or datetime.fromisoformat(stamp.replace('Z','+00:00')) < cutoff
        except Exception: old=True
        if old: inactive.append(f"• **{m['nick']}** ({m['role']}) — {stamp or 'sem atividade registrada'}")
    await interaction.response.send_message(embed=brand_embed(title=f'Membros sem atividade há {dias}+ dias',description='\n'.join(inactive[:40]) or 'Nenhum membro nesta condição.',color=discord.Color.orange()),ephemeral=True)

@punicoes.command(name='advertir', description='Registra uma advertência para um membro')
async def punish_warn(interaction: discord.Interaction, nick: str, motivo: str):
    if not await staff_only(interaction): return
    if not await find_member(nick): await interaction.response.send_message('Membro não encontrado no site.',ephemeral=True); return
    sb.table('member_sanctions').insert({'nick':nick,'kind':'Advertência','reason':motivo[:1000],'actor_discord_id':str(interaction.user.id)}).execute()
    await record_history(nick,'Advertência',motivo,interaction.user)
    member_row=await find_member(nick)
    if member_row and member_row.get('discord_user_id'):
        try:
            warned=await bot.fetch_user(int(member_row['discord_user_id']))
            await warned.send(f'⚠️ Você recebeu uma advertência na **VALKIRIA**.\nMotivo: {motivo[:800]}')
        except discord.HTTPException:
            log.info('Não foi possível enviar DM de advertência para %s',nick)
    await interaction.response.send_message(f'⚠️ Advertência registrada para **{nick}**.',ephemeral=True)
    await log_action(interaction.guild,f'⚠️ Advertência para **{nick}** por {interaction.user.mention}: {motivo[:500]}')

@punicoes.command(name='suspender', description='Aplica timeout temporário a um membro do Discord')
@app_commands.describe(usuario='Membro do Discord', minutos='Duração em minutos (1 a 40320)', motivo='Motivo da suspensão')
async def punish_timeout(interaction: discord.Interaction, usuario: discord.Member, minutos: app_commands.Range[int,1,40320], motivo: str):
    if not await staff_only(interaction): return
    try: await usuario.timeout(timedelta(minutes=minutos),reason=f'{interaction.user}: {motivo}')
    except discord.Forbidden:
        await interaction.response.send_message('Não tenho permissão ou meu cargo está abaixo do usuário.',ephemeral=True); return
    sb.table('member_sanctions').insert({'nick':usuario.display_name,'kind':'Timeout','reason':f'{minutos} min — {motivo}'[:1000],'actor_discord_id':str(interaction.user.id),'discord_user_id':str(usuario.id)}).execute()
    await interaction.response.send_message(f'⏱️ {usuario.mention} suspenso por {minutos} minutos.',ephemeral=True)
    await log_action(interaction.guild,f'⏱️ {usuario.mention} recebeu timeout de {minutos} min por {interaction.user.mention}: {motivo[:400]}')

@punicoes.command(name='historico', description='Consulta punições registradas de um membro')
async def punish_history(interaction: discord.Interaction, nick: str):
    if not await staff_only(interaction): return
    rows=sb.table('member_sanctions').select('*').ilike('nick',nick).order('created_at',desc=True).limit(20).execute().data or []
    desc='\n'.join(f"• **{r['kind']}** — {r['reason']} (`{str(r['created_at'])[:10]}`)" for r in rows) or 'Nenhuma punição registrada.'
    await interaction.response.send_message(embed=brand_embed(title=f'Punições: {nick}',description=desc[:4000],color=discord.Color.red()),ephemeral=True)

@punicoes.command(name='limpar', description='Limpa punições de um membro')
async def punish_clear(interaction: discord.Interaction, nick: str):
    if not await staff_only(interaction): return
    res=sb.table('member_sanctions').delete().ilike('nick',nick).execute()
    await record_history(nick,'Punições limpas',f"{len(res.data or [])} registro(s) removido(s)",interaction.user)
    await interaction.response.send_message(f"Registros removidos: {len(res.data or [])}.",ephemeral=True)

@evento.command(name='criar', description='Agenda um evento do clã')
@app_commands.describe(titulo='Nome do evento', quando='Data e hora em ISO (ex.: 2026-12-20 20:00)', descricao='Detalhes')
async def event_create(interaction: discord.Interaction, titulo: str, quando: str, descricao: str):
    if not await staff_only(interaction): return
    try: dt=datetime.fromisoformat(quando).astimezone(timezone.utc)
    except ValueError:
        await interaction.response.send_message('Data inválida. Use AAAA-MM-DD HH:MM.',ephemeral=True); return
    sb.table('clan_events').insert({'title':titulo[:100],'starts_at':dt.isoformat(),'description':descricao[:1500],'created_by':str(interaction.user.id)}).execute()
    await interaction.response.send_message(f'📅 Evento **{titulo}** agendado para <t:{int(dt.timestamp())}:F>.',ephemeral=True)
    await log_action(interaction.guild,f'📅 Novo evento: **{titulo}** — <t:{int(dt.timestamp())}:F>\n{descricao[:500]}')

@evento.command(name='listar', description='Lista próximos eventos')
async def event_list(interaction: discord.Interaction):
    rows=sb.table('clan_events').select('*').gte('starts_at',datetime.now(timezone.utc).isoformat()).order('starts_at').limit(10).execute().data or []
    desc='\n'.join(f"• **{r['title']}** — <t:{int(datetime.fromisoformat(r['starts_at'].replace('Z','+00:00')).timestamp())}:F>\n{r.get('description','')}" for r in rows) or 'Nenhum evento futuro.'
    await interaction.response.send_message(embed=brand_embed(title='Agenda VALKIRIA',description=desc[:4000],color=discord.Color.blurple()),ephemeral=True)

@meta.command(name='criar', description='Cria uma meta coletiva')
async def goal_create(interaction: discord.Interaction, titulo: str, objetivo: app_commands.Range[int,1,1000000]):
    if not await staff_only(interaction): return
    sb.table('clan_goals').insert({'title':titulo[:100],'target':objetivo,'current':0,'created_by':str(interaction.user.id)}).execute()
    await interaction.response.send_message(f'🎯 Meta **{titulo}** criada: 0/{objetivo}.',ephemeral=True)

@meta.command(name='listar', description='Mostra metas do clã')
async def goal_list(interaction: discord.Interaction):
    rows=sb.table('clan_goals').select('*').eq('completed',False).order('created_at',desc=True).limit(15).execute().data or []
    desc='\n'.join(f"• **{r['title']}** — {r['current']}/{r['target']} ({min(100,int(r['current']*100/max(1,r['target'])))}%)\nID: `{r['id']}`" for r in rows) or 'Nenhuma meta ativa.'
    await interaction.response.send_message(embed=brand_embed(title='Metas da VALKIRIA',description=desc,color=discord.Color.gold()),ephemeral=True)

@meta.command(name='concluir', description='Marca uma meta como concluída')
async def goal_complete(interaction: discord.Interaction, meta_id: str):
    if not await staff_only(interaction): return
    res=sb.table('clan_goals').update({'completed':True}).eq('id',meta_id).execute()
    if not res.data: await interaction.response.send_message('Meta não encontrada.',ephemeral=True); return
    await interaction.response.send_message('🎉 Meta marcada como concluída!',ephemeral=True)
    await log_action(interaction.guild,f'🎉 Meta `{meta_id}` concluída por {interaction.user.mention}.')

@meta.command(name='progresso', description='Atualiza o progresso de uma meta')
async def goal_progress(interaction: discord.Interaction, meta_id: str, progresso: app_commands.Range[int,0,1000000]):
    if not await staff_only(interaction): return
    found=sb.table('clan_goals').select('target,title').eq('id',meta_id).limit(1).execute().data or []
    if not found: await interaction.response.send_message('Meta não encontrada. Use /meta listar para consultar o ID.',ephemeral=True); return
    completed=progresso >= int(found[0]['target'])
    sb.table('clan_goals').update({'current':progresso,'completed':completed}).eq('id',meta_id).execute()
    await interaction.response.send_message('🎉 Meta concluída!' if completed else 'Progresso atualizado.',ephemeral=True)
    if completed: await log_action(interaction.guild,f"🎉 Meta **{found[0]['title']}** concluída por {interaction.user.mention}.")

class PollChoiceButton(discord.ui.Button):
    def __init__(self, poll_id: str, label: str, index: int):
        super().__init__(label=label[:80],style=discord.ButtonStyle.primary,custom_id=f'valk_poll:{poll_id}:{index}')
        self.poll_id=poll_id; self.index=index
    async def callback(self, interaction: discord.Interaction):
        try:
            sb.table('clan_poll_votes').upsert({'poll_id':self.poll_id,'discord_user_id':str(interaction.user.id),'choice_index':self.index},on_conflict='poll_id,discord_user_id').execute()
            await interaction.response.send_message('Seu voto foi registrado!',ephemeral=True)
        except Exception:
            log.exception('Falha ao registrar voto')
            await interaction.response.send_message('Não foi possível registrar seu voto. Tente novamente.',ephemeral=True)

class PollView(discord.ui.View):
    def __init__(self,poll_id:str,options:list[str]):
        super().__init__(timeout=None)
        for i,opt in enumerate(options[:5]): self.add_item(PollChoiceButton(poll_id,opt,i))

@bot.tree.command(name='enquete',description='Cria uma votação para o clã (até 5 opções)')
@app_commands.describe(pergunta='Pergunta da votação',opcoes='Opções separadas por ponto e vírgula')
async def poll_create(interaction: discord.Interaction, pergunta: str, opcoes: str):
    if not await staff_only(interaction): return
    options=[x.strip() for x in opcoes.split(';') if x.strip()]
    if not 2<=len(options)<=5:
        await interaction.response.send_message('Informe de 2 a 5 opções separadas por ponto e vírgula.',ephemeral=True); return
    row=sb.table('clan_polls').insert({'question':pergunta[:250],'options':options,'created_by':str(interaction.user.id)}).execute().data[0]
    embed=brand_embed(title='📊 Enquete VALKIRIA',description=pergunta,color=discord.Color.blurple())
    for i,opt in enumerate(options): embed.add_field(name=f'Opção {i+1}',value=opt,inline=True)
    await interaction.response.send_message(f'Enquete publicada! ID: `{row["id"]}`',ephemeral=True)
    await interaction.channel.send(embed=embed,view=PollView(str(row['id']),options))
    bot.add_view(PollView(str(row['id']),options))

@bot.tree.command(name='resultado_enquete',description='Mostra os resultados de uma enquete pelo ID')
async def poll_results(interaction: discord.Interaction, enquete_id: str):
    if not await staff_only(interaction): return
    poll=sb.table('clan_polls').select('*').eq('id',enquete_id).limit(1).execute().data
    if not poll:
        await interaction.response.send_message('Enquete não encontrada.',ephemeral=True); return
    row=poll[0]; votes=sb.table('clan_poll_votes').select('choice_index').eq('poll_id',enquete_id).execute().data or []
    options=row.get('options') or []; counts=[0]*len(options)
    for vote in votes:
        idx=vote.get('choice_index',-1)
        if 0<=idx<len(counts): counts[idx]+=1
    total=sum(counts)
    desc='\n'.join(f'**{opt}** — {counts[i]} voto(s) ({round(counts[i]*100/total) if total else 0}%)' for i,opt in enumerate(options))
    await interaction.response.send_message(embed=brand_embed(title=f"Resultado: {row['question']}",description=f'{desc}\n\nTotal: {total} voto(s)',color=discord.Color.blurple()),ephemeral=True)

@bot.tree.command(name='ranking',description='Mostra o ranking de atividade dos membros')
async def activity_ranking(interaction: discord.Interaction):
    roster=sb.table('members').select('nick,discord_user_id').not_.is_('discord_user_id','null').execute().data or []
    activity=sb.table('member_activity').select('discord_user_id,message_count').order('message_count',desc=True).limit(1000).execute().data or []
    names={str(m['discord_user_id']):m['nick'] for m in roster if m.get('discord_user_id')}
    rows=sorted([{'nick':names[a['discord_user_id']],'message_count':a['message_count']} for a in activity if a['discord_user_id'] in names],key=lambda x:x['message_count'],reverse=True)[:10]
    desc='\n'.join(f"**{i+1}. {r['nick']}** — {r['message_count']} mensagens" for i,r in enumerate(rows)) or 'Ainda não há atividade registrada para membros vinculados.'
    await interaction.response.send_message(embed=brand_embed(title='🏆 Ranking de atividade',description=desc,color=discord.Color.gold()),ephemeral=True)

@bot.tree.command(name='backup_valkiria',description='Exporta backup dos dados administrativos em JSON')
async def backup_valkiria(interaction: discord.Interaction):
    if not await staff_only(interaction): return
    await interaction.response.defer(ephemeral=True)
    tables=['members','recruitment_applications','member_history','member_sanctions','member_activity','clan_events','clan_goals','clan_polls','clan_poll_votes']
    data={}
    for table in tables:
        data[table]=sb.table(table).select('*').limit(5000).execute().data or []
    payload=json.dumps({'created_at':datetime.now(timezone.utc).isoformat(),'data':data},ensure_ascii=False,indent=2).encode('utf-8')
    file=discord.File(io.BytesIO(payload),filename=f"valkiria-backup-{datetime.now(timezone.utc).strftime('%Y%m%d-%H%M')}.json")
    await interaction.followup.send('Backup gerado. Guarde o arquivo em local seguro.',file=file,ephemeral=True)

@bot.event
async def on_member_join(member: discord.Member):
    await log_action(member.guild,f'👋 {member.mention} entrou no servidor da VALKIRIA.')

@bot.event
async def on_message(message: discord.Message):
    if message.author.bot or not message.guild or message.guild.id != GUILD_ID: return
    # Atualiza atividade de forma agregada; não armazena conteúdo das mensagens.
    try:
        sb.rpc('record_member_activity',{'p_discord_user_id':str(message.author.id),'p_nick':getattr(message.author,'display_name','Membro')[:80]}).execute()
    except Exception:
        log.debug('Não foi possível atualizar atividade para %s',message.author.id,exc_info=True)
    await bot.process_commands(message)

bot.tree.add_command(punicoes)
bot.tree.add_command(evento)
bot.tree.add_command(meta)
bot.tree.add_command(recusar_group)

bot.tree.add_command(recrutamento)
bot.tree.add_command(membro)
import extras
extras.instalar(bot, sb, brand_embed, is_staff)
import tickets
tickets.instalar(bot, brand_embed, is_staff, STAFF_ROLE_IDS, CATEGORY_ID, LOG_CHANNEL_ID)

bot.run(TOKEN)
