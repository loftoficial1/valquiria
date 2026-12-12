// Registra os slash commands da Valk no servidor Discord.
// Execute com DISCORD_BOT_TOKEN e DISCORD_GUILD_ID definidos no ambiente.
const token = process.env.DISCORD_BOT_TOKEN;
const guild = process.env.DISCORD_GUILD_ID;
if (!token || !guild) throw new Error('Defina DISCORD_BOT_TOKEN e DISCORD_GUILD_ID.');
const commands = [
  { name: 'membros', description: 'Lista os membros cadastrados da Valk.' },
  { name: 'status', description: 'Verifica se a integração Valk está respondendo.' },
  { name: 'chat', description: 'Mostra as mensagens recentes do canal configurado.' },
  { name: 'vincular', description: 'Vincula um Discord a um membro já cadastrado.', options: [
    { type: 6, name: 'usuario', description: 'Conta Discord do membro', required: true },
    { type: 3, name: 'nickname', description: 'Nick exato no Minecraft', required: true },
  ] },
  { name: 'recrutar', description: 'Cadastra um novo membro e vincula o Discord.', options: [
    { type: 6, name: 'usuario', description: 'Conta Discord do novo membro', required: true },
    { type: 3, name: 'nickname', description: 'Nick no Minecraft', required: true },
    { type: 3, name: 'cargo', description: 'Cargo inicial no clã', required: true, choices: [
      { name: 'Líder', value: 'Líder' }, { name: 'Vice-líder', value: 'Vice-líder' },
      { name: 'Oficial', value: 'Oficial' }, { name: 'Membro', value: 'Membro' }, { name: 'Recruta', value: 'Recruta' },
    ] },
  ] },
  { name: 'ticket', description: 'Sistema de atendimento da Valk.', options: [
    { type: 1, name: 'painel', description: 'Publica o botão para abrir tickets.' },
  ] },
];
const response = await fetch(`https://discord.com/api/v10/applications/${process.env.DISCORD_APPLICATION_ID ?? '@me'}/guilds/${guild}/commands`, {
  method: 'PUT', headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(commands),
});
const data = await response.json();
if (!response.ok) throw new Error(JSON.stringify(data));
console.log(`Comandos registrados: ${data.map(c => '/' + c.name).join(', ')}`);
