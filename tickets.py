"""Sistema de atendimento e tickets da VALKIRIA."""
import asyncio
import io
import logging
import os
import re
from pathlib import Path

import discord
from discord import ui

log = logging.getLogger('valkiria-bot.tickets')
ARTE = Path(__file__).parent / 'assets'

# Categorias pensadas para a rotina de um clã Minecraft.
CATEGORIAS = {
    'suporte': ('Suporte e problemas', '🛠️', 'Dificuldades com o servidor, acesso, eventos ou atividades do clã.'),
    'denuncia': ('Denúncia de jogador', '⚠️', 'Relate condutas inadequadas ou infrações às regras.'),
    'equipe': ('Conduta da equipe', '🔒', 'Relato reservado envolvendo líder, vice-líder ou outro integrante da equipe.'),
    'apelacao': ('Revisão de punição', '⚖️', 'Solicite a revisão de uma punição aplicada no servidor ou no clã.'),
    'membro': ('Assuntos de membros', '👥', 'Dúvidas sobre cargos, atividades, cadastro ou participação no clã.'),
    'alianca': ('Alianças e parcerias', '🤝', 'Propostas de aliança, parceria ou contato entre clãs.'),
    'evento': ('Eventos e competições', '🏆', 'Inscrições, dúvidas ou problemas relacionados a eventos e partidas.'),
    'outro': ('Outro assunto', '💬', 'Fale com a equipe sobre um assunto que não se encaixa nas opções anteriores.'),
}


def arquivo(nome, e):
    e.set_image(url=f'attachment://{nome}')
    return discord.File(ARTE / nome, filename=nome)


def instalar(bot, embed, is_staff, cargos_staff, categoria_padrao, canal_logs):
    categoria_id = int(os.getenv('TICKET_CATEGORY_ID') or categoria_padrao)
    abrindo = set()

    async def registrar(guild, texto, anexo=None):
        if not canal_logs:
            return False
        canal = guild.get_channel(canal_logs)
        if not canal:
            return False
        await canal.send(texto, allowed_mentions=discord.AllowedMentions.none(), **({'file': anexo} if anexo else {}))
        return True

    class Relato(ui.Modal):
        nick = ui.TextInput(label='Seu nick no Minecraft', max_length=16, min_length=3,
                            placeholder='Ex.: SeuNick')
        relato = ui.TextInput(label='Descreva sua solicitação', style=discord.TextStyle.paragraph,
                              min_length=15, max_length=1000,
                              placeholder='Explique a situação com o máximo de detalhes possível...')
        quando = ui.TextInput(label='Contexto (opcional)', required=False, max_length=120,
                              placeholder='Ex.: nome do servidor, evento ou data aproximada')
        provas = ui.TextInput(label='Links ou evidências (opcional)', required=False, max_length=400,
                              placeholder='Envie links de imagens, vídeos ou registros relevantes.')

        def __init__(self, tipo):
            nome = CATEGORIAS[tipo][0]
            super().__init__(title=f'Ticket • {nome}'[:45])
            self.tipo = tipo

        async def on_submit(self, i: discord.Interaction):
            await i.response.defer(ephemeral=True, thinking=True)
            guild, uid = i.guild, i.user.id
            if not guild:
                return await i.followup.send('Este atendimento só pode ser aberto dentro do servidor da VALKIRIA.', ephemeral=True)
            aberto = discord.utils.find(lambda c: (c.topic or '').startswith(f'ticket:{uid}:'), guild.text_channels)
            if aberto or uid in abrindo:
                return await i.followup.send(
                    f'Você já possui um atendimento em andamento. {aberto.mention if aberto else "Aguarde a criação do canal atual."}',
                    ephemeral=True)
            abrindo.add(uid)
            canal = None
            try:
                nome, emoji, _ = CATEGORIAS[self.tipo]
                ver = discord.PermissionOverwrite(view_channel=True, send_messages=True,
                                                   read_message_history=True, attach_files=True,
                                                   embed_links=True)
                perms = {guild.default_role: discord.PermissionOverwrite(view_channel=False),
                         i.user: ver, guild.me: ver}
                # Os relatos reservados continuam visíveis apenas ao autor e à equipe autorizada.
                perms.update({r: ver for r in (guild.get_role(rid) for rid in cargos_staff) if r})
                slug = re.sub(r'[^a-z0-9-]', '', self.tipo.lower())[:12] or 'ticket'
                canal = await guild.create_text_channel(
                    f'{slug}-{i.user.name}'[:90], category=guild.get_channel(categoria_id),
                    overwrites=perms, topic=f'ticket:{uid}:{self.tipo}',
                    reason=f'Ticket {nome} aberto por {i.user}'
                )
                e = embed(title=f'{emoji} {nome}', description=self.relato.value)
                e.add_field(name='Solicitante', value=i.user.mention, inline=True)
                e.add_field(name='Nick no Minecraft', value=discord.utils.escape_markdown(self.nick.value), inline=True)
                e.add_field(name='Categoria', value=nome, inline=False)
                if self.quando.value:
                    e.add_field(name='Contexto', value=self.quando.value, inline=False)
                if self.provas.value:
                    e.add_field(name='Evidências', value=self.provas.value, inline=False)
                e.add_field(name='Orientação', value='A equipe autorizada dará continuidade ao atendimento por este canal. Evite abrir tickets duplicados e mantenha as informações relevantes nesta conversa.', inline=False)
                e.set_thumbnail(url=f'https://mc-heads.net/avatar/{self.nick.value}/128')
                await canal.send(
                    content=f'{i.user.mention} • Sua solicitação foi registrada. Aguarde o retorno da equipe.',
                    embed=e, file=arquivo('aberto.png', e), view=Controles(),
                    allowed_mentions=discord.AllowedMentions(users=True, roles=False, everyone=False)
                )
                await i.followup.send(f'Atendimento criado com sucesso: {canal.mention}\nGuarde este canal para acompanhar a solicitação.', ephemeral=True)
                await registrar(guild, f'🎫 **Ticket aberto** · {nome}\nSolicitante: {i.user.mention}\nCanal: {canal.mention}')
            except (discord.HTTPException, discord.Forbidden):
                log.exception('Falha ao abrir ticket')
                if canal:
                    try:
                        await canal.delete(reason='Falha ao configurar o ticket')
                    except discord.HTTPException:
                        pass
                await i.followup.send('Não foi possível criar seu atendimento. Tente novamente em instantes ou contate um administrador.', ephemeral=True)
            finally:
                abrindo.discard(uid)

    class Escolha(ui.View):
        def __init__(self):
            super().__init__(timeout=300)

        @ui.select(
            placeholder='Escolha o motivo do atendimento...',
            min_values=1, max_values=1,
            options=[discord.SelectOption(label=n, value=k, emoji=emoji, description=desc)
                     for k, (n, emoji, desc) in CATEGORIAS.items()]
        )
        async def categoria(self, i: discord.Interaction, s: ui.Select):
            await i.response.send_modal(Relato(s.values[0]))

    class Painel(ui.View):
        def __init__(self):
            super().__init__(timeout=None)

        @ui.button(label='Criar atendimento', emoji='🎫', style=discord.ButtonStyle.primary,
                   custom_id='valk_ticket_abrir')
        async def abrir(self, i: discord.Interaction, _):
            e = embed(title='Novo atendimento | VALKIRIA',
                      description=(
                          'Para que possamos direcionar sua solicitação corretamente, selecione abaixo '
                          'a categoria que melhor representa o assunto.\n\n'
                          '**Antes de abrir:**\n'
                          '• Confira se já existe um atendimento seu em andamento.\n'
                          '• Descreva a situação com clareza e inclua informações relevantes.\n'
                          '• Utilize evidências apenas quando forem pertinentes ao caso.\n\n'
                          'Após o envio, um canal privado será criado para você e a equipe responsável.'
                      ))
            await i.response.send_message(embed=e, view=Escolha(), ephemeral=True)

    class Controles(ui.View):
        def __init__(self):
            super().__init__(timeout=None)

        @ui.button(label='Assumir atendimento', emoji='🙋', style=discord.ButtonStyle.secondary,
                   custom_id='valk_ticket_assumir')
        async def assumir(self, i: discord.Interaction, botao: ui.Button):
            dono = (i.channel.topic or '').split(':')[1]
            if not is_staff(i) or str(i.user.id) == dono:
                return await i.response.send_message('Esta ação é exclusiva da equipe autorizada.', ephemeral=True)
            if botao.disabled:
                return await i.response.send_message('Este atendimento já foi assumido por outro integrante da equipe.', ephemeral=True)
            botao.disabled, botao.label = True, f'Em atendimento: {i.user.display_name}'[:80]
            await i.response.edit_message(view=self)
            await i.channel.send(f'🙋 {i.user.mention} assumiu este atendimento e dará continuidade à solicitação.',
                                 allowed_mentions=discord.AllowedMentions(users=True, roles=False, everyone=False))

        @ui.button(label='Encerrar atendimento', emoji='🔒', style=discord.ButtonStyle.danger,
                   custom_id='valk_ticket_fechar')
        async def fechar(self, i: discord.Interaction, _):
            partes = (i.channel.topic or '::').split(':', 2)
            if len(partes) < 3 or partes[0] != 'ticket':
                return await i.response.send_message('Não foi possível identificar os dados deste ticket.', ephemeral=True)
            _, dono, tipo = partes
            if str(i.user.id) != dono and not is_staff(i):
                return await i.response.send_message('Você não tem permissão para encerrar este atendimento.', ephemeral=True)
            canal, guild = i.channel, i.guild
            encerrado = embed(
                title='Atendimento encerrado',
                description=f'Este atendimento foi encerrado por {i.user.mention}.\n\nObrigado por entrar em contato com a **VALKIRIA**.'
            )
            await i.response.send_message(embed=encerrado, file=arquivo('encerrado.png', encerrado))
            salvo = False
            # Relatos sobre a equipe não são exportados para o canal geral de logs.
            if tipo != 'equipe':
                linhas = [
                    f'[{m.created_at:%d/%m/%Y %H:%M} UTC] {m.author}: '
                    f'{m.clean_content or (m.embeds[0].description if m.embeds else "")} '
                    + ' '.join(a.url for a in m.attachments)
                    async for m in canal.history(limit=None, oldest_first=True)
                ]
                anexo = discord.File(io.BytesIO('\n'.join(linhas).encode('utf-8')), filename=f'{canal.name}.txt')
                salvo = await registrar(guild, f'🔒 **Ticket encerrado** · {canal.name}\nEncerrado por: {i.user.mention}', anexo)
            if salvo:
                await asyncio.sleep(10)
                await canal.delete(reason='Atendimento encerrado e relatório enviado aos logs')
            else:
                membro = guild.get_member(int(dono))
                if membro:
                    await canal.set_permissions(membro, view_channel=False)
                await canal.edit(topic=f'encerrado:{dono}', name=f'fechado-{canal.name}'[:90])

    @bot.tree.command(name='ticket', description='Publica o painel oficial de atendimento da VALKIRIA')
    async def ticket(i: discord.Interaction, canal: discord.TextChannel | None = None):
        if not is_staff(i):
            return await i.response.send_message('Acesso restrito à equipe autorizada da VALKIRIA.', ephemeral=True)
        await i.response.defer(ephemeral=True)
        destino = canal or i.channel
        e = embed(
            title='Central de Atendimento | VALKIRIA',
            description=(
                'A **VALKIRIA** disponibiliza este canal para organizar solicitações e manter '
                'a comunicação com os membros de forma clara e privada.\n\n'
                '**Como funciona**\n'
                '1. Clique em **Criar atendimento**.\n'
                '2. Selecione a categoria adequada.\n'
                '3. Preencha o formulário com informações objetivas.\n'
                '4. Acompanhe a resposta da equipe no canal privado criado.\n\n'
                'Cada membro pode manter **um atendimento aberto por vez**. Utilize o sistema com '
                'responsabilidade; solicitações sem relação com o clã ou feitas de forma abusiva '
                'poderão ser encerradas.'
            )
        )
        await destino.send(embed=e, file=arquivo('banner.png', e), view=Painel())
        await i.followup.send(f'Painel oficial publicado em {destino.mention}.', ephemeral=True)

    async def iniciar():
        bot.add_view(Painel())
        bot.add_view(Controles())

    bot.add_listener(iniciar, 'on_ready')
