"""Recursos extras do bot VALKIRIA. Carregado pelo bot.py."""
import asyncio, os, random, logging
from datetime import datetime, timedelta, timezone
import aiohttp
import discord
from discord import app_commands
from discord.ext import tasks

log = logging.getLogger('valkiria-bot.extras')
CARGOS = ['Líder', 'Vice-líder', 'Oficial', 'Membro', 'Recruta']
SERVIDOR = os.getenv('MC_SERVER', 'bawmc.net').strip()
CANAL_EVENTOS = int(os.getenv('EVENT_CHANNEL_ID', '0') or 0)
CANAL_SUGESTOES = int(os.getenv('SUGGESTION_CHANNEL_ID', '0') or 0)
SEM_MENCAO = discord.AllowedMentions.none()

def barra(atual, total):
    cheio = min(10, int(10 * atual / max(total, 1)))
    return '▰' * cheio + '▱' * (10 - cheio)

def instalar(bot, sb, embed, is_staff):
    async def db(consulta):
        return await asyncio.to_thread(consulta.execute)

    async def negar(i):
        await i.response.send_message(embed=embed(title='Acesso restrito', description='Comando exclusivo da equipe.'), ephemeral=True)

    async def status_mc():
        async with aiohttp.ClientSession(timeout=aiohttp.ClientTimeout(total=8)) as s:
            async with s.get(f'https://api.mcsrvstat.us/3/{SERVIDOR}', headers={'User-Agent': 'valkiria-bot'}) as r:
                r.raise_for_status()
                return await r.json()

    @bot.tree.command(name='ajuda', description='Central de comandos da VALKIRIA')
    async def ajuda(i: discord.Interaction):
        e = embed(title='Central de comandos | VALKIRIA')
        soltos = []
        for c in bot.tree.get_commands():
            if isinstance(c, app_commands.Group):
                e.add_field(name=c.name.title(), value=' '.join(f'`/{c.name} {s.name}`' for s in c.commands)[:1024], inline=False)
            else:
                soltos.append(f'`/{c.name}`')
        e.add_field(name='Geral', value=' '.join(soltos)[:1024], inline=False)
        await i.response.send_message(embed=e, ephemeral=True)

    @bot.tree.command(name='servidor', description='Status do servidor de Minecraft')
    async def servidor(i: discord.Interaction):
        await i.response.defer()
        d = await status_mc()
        online = d.get('online', False)
        e = embed(title=f'{"🟢 Online" if online else "🔴 Offline"} | {SERVIDOR}')
        if online:
            p = d.get('players', {})
            e.add_field(name='Jogadores', value=f"{p.get('online', 0)}/{p.get('max', 0)}")
            e.add_field(name='Versão', value=str(d.get('version', '?'))[:100])
        await i.followup.send(embed=e)

    @bot.tree.command(name='clan', description='Painel geral do clã')
    async def clan(i: discord.Interaction):
        await i.response.defer()
        membros = (await db(sb.table('members').select('role'))).data or []
        metas = (await db(sb.table('clan_goals').select('title,current,target').eq('completed', False).limit(5))).data or []
        agora = datetime.now(timezone.utc).isoformat()
        eventos = (await db(sb.table('clan_events').select('title,starts_at').gte('starts_at', agora).order('starts_at').limit(3))).data or []
        e = embed(title='⚔️ VALKIRIA | Visão geral', description=f'**{len(membros)}** integrantes')
        e.add_field(name='Hierarquia', value='\n'.join(f'{c}: **{sum(m["role"] == c for m in membros)}**' for c in CARGOS))
        e.add_field(name='Próximos eventos', value='\n'.join(
            f'{x["title"]} <t:{int(datetime.fromisoformat(x["starts_at"].replace("Z", "+00:00")).timestamp())}:R>' for x in eventos) or 'Nenhum agendado')
        if metas:
            e.add_field(name='Metas', value='\n'.join(f'{barra(m["current"], m["target"])} {m["title"]} ({m["current"]}/{m["target"]})' for m in metas)[:1024], inline=False)
        await i.followup.send(embed=e, allowed_mentions=SEM_MENCAO)

    @bot.tree.command(name='perfil', description='Cartão de um membro do clã')
    async def perfil(i: discord.Interaction, usuario: discord.Member | None = None):
        alvo = usuario or i.user
        await i.response.defer()
        rows = (await db(sb.table('members').select('*').eq('discord_user_id', str(alvo.id)).limit(1))).data
        if not rows:
            return await i.followup.send(embed=embed(title='Perfil não encontrado', description='Peça à equipe para usar `/membro vincular`.'))
        m = rows[0]
        ativ = (await db(sb.table('member_activity').select('message_count').eq('discord_user_id', str(alvo.id)).limit(1))).data
        e = embed(title=m['nick'], description=alvo.mention)
        e.set_thumbnail(url=f'https://mc-heads.net/avatar/{m["nick"]}/128')
        e.add_field(name='Cargo', value=m['role'])
        e.add_field(name='No clã desde', value=str(m.get('since') or '?'))
        e.add_field(name='Mensagens', value=str(ativ[0]['message_count'] if ativ else 0))
        await i.followup.send(embed=e, allowed_mentions=SEM_MENCAO)

    @bot.tree.command(name='anuncio', description='Publica um anúncio oficial (equipe)')
    async def anuncio(i: discord.Interaction, canal: discord.TextChannel, titulo: str, mensagem: str, marcar: discord.Role | None = None):
        if not is_staff(i):
            return await negar(i)
        await i.response.defer(ephemeral=True)
        await canal.send(content=marcar.mention if marcar else None, embed=embed(title=f'📢 {titulo[:200]}', description=mensagem[:4000]),
                         allowed_mentions=discord.AllowedMentions(everyone=False, users=False, roles=[marcar] if marcar else False))
        await i.followup.send('Anúncio publicado.', ephemeral=True)

    @bot.tree.command(name='sugestao', description='Envie uma sugestão para o clã')
    async def sugestao(i: discord.Interaction, texto: str):
        await i.response.defer(ephemeral=True)
        canal = bot.get_channel(CANAL_SUGESTOES) or i.channel
        e = embed(title='💡 Nova sugestão', description=texto[:2000])
        e.set_author(name=i.user.display_name, icon_url=i.user.display_avatar.url)
        msg = await canal.send(embed=e)
        for r in ('👍', '👎'):
            await msg.add_reaction(r)
        await i.followup.send('Sugestão enviada.', ephemeral=True)

    class Sorteio(discord.ui.View):
        def __init__(self):
            super().__init__(timeout=None)
            self.ids = set()

        @discord.ui.button(label='Participar', emoji='🎉', style=discord.ButtonStyle.primary)
        async def entrar(self, i: discord.Interaction, _):
            self.ids.add(i.user.id)
            await i.response.send_message(f'Você está participando! Total: {len(self.ids)}', ephemeral=True)

    @bot.tree.command(name='sorteio', description='Cria um sorteio com botão (equipe)')
    async def sorteio(i: discord.Interaction, premio: str, minutos: app_commands.Range[int, 1, 1440]):
        if not is_staff(i):
            return await negar(i)
        view = Sorteio()
        fim = int((datetime.now(timezone.utc) + timedelta(minutes=minutos)).timestamp())
        await i.response.send_message(embed=embed(title=f'🎁 Sorteio: {premio[:200]}', description=f'Encerra <t:{fim}:R>'), view=view)
        canal = i.channel
        await asyncio.sleep(minutos * 60)
        view.stop()
        texto = f'🏆 <@{random.choice(list(view.ids))}> ganhou **{premio[:200]}**!' if view.ids else 'Sorteio encerrado sem participantes.'
        await canal.send(texto, allowed_mentions=discord.AllowedMentions(everyone=False, roles=False, users=True))

    @bot.tree.command(name='limpar', description='Apaga mensagens recentes deste canal (equipe)')
    async def limpar(i: discord.Interaction, quantidade: app_commands.Range[int, 1, 100]):
        if not is_staff(i):
            return await negar(i)
        await i.response.defer(ephemeral=True)
        apagadas = await i.channel.purge(limit=quantidade)
        await i.followup.send(f'{len(apagadas)} mensagens apagadas.', ephemeral=True)

    @bot.tree.error
    async def erro(i: discord.Interaction, exc: app_commands.AppCommandError):
        log.error('Erro em comando', exc_info=exc)
        e = embed(title='Algo deu errado', description='Não foi possível concluir o comando. A equipe pode conferir os logs.')
        enviar = i.followup.send if i.response.is_done() else i.response.send_message
        await enviar(embed=e, ephemeral=True)

    @tasks.loop(minutes=2)
    async def presenca():
        try:
            d = await status_mc()
            texto = f"{d.get('players', {}).get('online', 0)} jogando no {SERVIDOR}" if d.get('online') else f'{SERVIDOR} offline'
        except Exception:
            texto = '/ajuda | VALKIRIA'
        await bot.change_presence(activity=discord.Activity(type=discord.ActivityType.watching, name=texto))

    avisados = set()

    @tasks.loop(minutes=5)
    async def lembretes():
        canal = bot.get_channel(CANAL_EVENTOS)
        if not canal:
            return
        try:
            agora = datetime.now(timezone.utc)
            rows = (await db(sb.table('clan_events').select('*').gte('starts_at', agora.isoformat())
                             .lte('starts_at', (agora + timedelta(minutes=30)).isoformat()))).data or []
            for x in rows:
                if x['id'] not in avisados:
                    ts = int(datetime.fromisoformat(x['starts_at'].replace('Z', '+00:00')).timestamp())
                    await canal.send(embed=embed(title=f'⏰ {x["title"]}', description=f'Começa <t:{ts}:R>\n{x.get("description", "")}'))
                    avisados.add(x['id'])
        except Exception:
            log.exception('Falha nos lembretes de eventos')

    async def iniciar():
        for loop in (presenca, lembretes):
            if not loop.is_running():
                loop.start()
    bot.add_listener(iniciar, 'on_ready')
