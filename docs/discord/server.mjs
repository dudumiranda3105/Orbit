// Desenho do servidor do Orbit no Discord: cargos, canais e textos.
// Para mudar algo antes de montar, edite só este arquivo.

export const ACCENT = 0x7b5cd6;

const bit = (n) => 1n << BigInt(n);
export const P = {
  KICK_MEMBERS: bit(1),
  BAN_MEMBERS: bit(2),
  ADMINISTRATOR: bit(3),
  VIEW_AUDIT_LOG: bit(7),
  VIEW_CHANNEL: bit(10),
  SEND_MESSAGES: bit(11),
  MANAGE_MESSAGES: bit(13),
  MENTION_EVERYONE: bit(17),
  CONNECT: bit(20),
  SPEAK: bit(21),
  MUTE_MEMBERS: bit(22),
  DEAFEN_MEMBERS: bit(23),
  MOVE_MEMBERS: bit(24),
  MANAGE_NICKNAMES: bit(27),
  MANAGE_THREADS: bit(34),
  CREATE_PUBLIC_THREADS: bit(35),
  CREATE_PRIVATE_THREADS: bit(36),
  SEND_MESSAGES_IN_THREADS: bit(38),
  MODERATE_MEMBERS: bit(40),
};

export const TYPE = { text: 0, voice: 2, category: 4, announcement: 5, forum: 15 };

/** Do mais alto para o mais baixo na lista do Discord. */
export const ROLES = [
  { key: "founder", name: "Fundador", color: ACCENT, hoist: true, owner: true },
  {
    key: "staff",
    name: "Equipe",
    color: 0xa992f0,
    hoist: true,
    permissions:
      P.KICK_MEMBERS |
      P.BAN_MEMBERS |
      P.VIEW_AUDIT_LOG |
      P.MANAGE_MESSAGES |
      P.MUTE_MEMBERS |
      P.DEAFEN_MEMBERS |
      P.MOVE_MEMBERS |
      P.MANAGE_NICKNAMES |
      P.MANAGE_THREADS |
      P.MODERATE_MEMBERS,
  },
  { key: "tester", name: "Tester da beta", color: 0x3fb8a5, hoist: true },
  { key: "closed", name: "Órbita fechada", color: 0xe8b84a, hoist: true },
  { key: "hunter", name: "Caçador de conquistas", color: 0xe0719c },
  { key: "steam", name: "Steam", color: 0x66c0f4 },
  { key: "epic", name: "Epic Games", color: 0xc9ccd3 },
  { key: "gog", name: "GOG", color: 0xb86be0 },
  { key: "folders", name: "Fora das lojas", color: 0xf08a5d },
  { key: "releases", name: "Avisos de versão", color: 0 },
  { key: "group", name: "Procurando grupo", color: 0, mentionable: true },
];

/**
 * access: "read" = todos leem, só a equipe escreve; "beta" = só testers e equipe;
 * "beta-read" = testers leem; "staff" = só a equipe. Sem access = aberto a todos.
 * adopt: nomes que o Discord cria num servidor novo e que viram este canal.
 */
export const CATEGORIES = [
  {
    key: "start",
    name: "🪐 Comece aqui",
    channels: [
      { key: "welcome", name: "👋・boas-vindas", access: "read", topic: "O que é o Orbit e por onde começar." },
      { key: "rules", name: "📜・regras", access: "read", topic: "Poucas regras, para todo mundo ficar à vontade." },
      { key: "news", name: "📢・novidades", type: "announcement", access: "read", topic: "Versões novas e avisos do Orbit." },
    ],
  },
  {
    key: "community",
    name: "💜 Comunidade",
    adopt: ["Canais de Texto", "Text Channels"],
    channels: [
      { key: "general", name: "💬・geral", adopt: ["geral", "general"], topic: "Conversa solta sobre jogos e sobre o Orbit." },
      { key: "achievements", name: "🏆・conquistas", topic: "Pegou uma conquista rara ou fechou um jogo em 100%? Mostre aqui." },
      { key: "profiles", name: "🖼️・perfis", topic: "Mostre seu perfil do Orbit, seus favoritos e o setup do seu PC." },
      { key: "lfg", name: "🎮・bora-jogar", topic: "Chame gente para jogar. Diga o jogo, o horário e a plataforma." },
      { key: "offtopic", name: "🌌・papo-livre", topic: "Tudo que não é jogo nem Orbit." },
    ],
  },
  {
    key: "orbit",
    name: "🛠️ Ajude o Orbit",
    channels: [
      {
        key: "help",
        name: "❓・ajuda",
        type: "forum",
        topic:
          "Está com dúvida ou algo não aparece no seu Orbit? Abra um post.\n\n" +
          "Conte o que você tentou, o que esperava ver e o que apareceu. Uma captura da tela ajuda muito.\n\n" +
          "Nunca mande sua chave da Steam nem sua senha, nem para a equipe.",
        tags: [
          ["Steam", "🎮"],
          ["Epic e GOG", "🛒"],
          ["Pastas", "📁"],
          ["Conquistas", "🏆"],
          ["Conta", "👤"],
          ["Resolvido", "✅", true],
        ],
      },
      {
        key: "bugs",
        name: "🐛・bugs",
        type: "forum",
        topic:
          "Um bug por post. Diga:\n" +
          "1. O que você estava fazendo.\n" +
          "2. O que aconteceu e o que deveria ter acontecido.\n" +
          "3. A versão do Orbit (Configurações > Sobre) e a do Windows.\n\n" +
          "O arquivo orbit.log ajuda a achar o motivo: Configurações > Sobre > Abrir pasta. " +
          "Ele não guarda suas chaves, mas pode citar nomes de jogos e pastas, então olhe antes de mandar.",
        tags: [
          ["Interface", "🎨"],
          ["Conquistas", "🏆"],
          ["Sincronização", "🔄"],
          ["Instalador", "📦"],
          ["Fechou sozinho", "💥"],
          ["Confirmado", "📌", true],
          ["Resolvido", "✅", true],
        ],
      },
      {
        key: "ideas",
        name: "💡・ideias",
        type: "forum",
        topic:
          "O que faria o Orbit melhor para você? Uma ideia por post, com o motivo.\n\n" +
          "Antes de postar, procure se alguém já sugeriu e reaja com 👍. As mais votadas pesam na escolha.",
        reaction: "👍",
        tags: [
          ["Visual", "🎨"],
          ["Biblioteca", "📚"],
          ["Conquistas", "🏆"],
          ["Perfil", "👤"],
          ["Planejada", "🗓️", true],
          ["Feita", "✅", true],
        ],
      },
    ],
  },
  {
    key: "beta",
    name: "🧪 Beta fechada",
    access: "beta",
    channels: [
      { key: "builds", name: "📦・versões", access: "beta-read", topic: "O instalador mais novo da beta." },
      { key: "testing", name: "🧪・testes", access: "beta", topic: "Conversa de quem está testando. Bug confirmado vai para o fórum de bugs." },
    ],
  },
  {
    key: "voice",
    name: "🔊 Voz",
    adopt: ["Canais de Voz", "Voice Channels"],
    channels: [
      { key: "voice1", name: "Sala de controle", type: "voice", adopt: ["Geral", "General"] },
      { key: "voice2", name: "Em órbita", type: "voice" },
      { key: "duo", name: "Dupla", type: "voice", limit: 2 },
      { key: "afk", name: "Buraco negro (AFK)", type: "voice" },
    ],
  },
  {
    key: "team",
    name: "🔒 Equipe",
    access: "staff",
    channels: [
      { key: "staffchat", name: "🔒・equipe", access: "staff", topic: "Conversa interna." },
      { key: "alerts", name: "🛰️・alertas", access: "staff", topic: "Avisos do Discord e mensagens barradas pela proteção automática." },
    ],
  },
];

export const GUILD = {
  description: "Comunidade do Orbit, o launcher que junta seus jogos, suas horas e suas conquistas.",
  icon: "../../src-tauri/icons/icon.png",
  emoji: { name: "orbit", file: "../../src-tauri/icons/128x128.png" },
};

export const ONBOARDING = [
  {
    title: "Onde você joga?",
    options: [
      { title: "Steam", emoji: "🎮", role: "steam" },
      { title: "Epic Games", emoji: "🛒", role: "epic" },
      { title: "GOG", emoji: "🌌", role: "gog" },
      { title: "Fora das lojas", description: "Jogos instalados em pastas do PC", emoji: "📁", role: "folders" },
    ],
  },
  {
    title: "O que você quer acompanhar?",
    options: [
      { title: "Versões novas do Orbit", description: "Você é marcado quando sair uma", emoji: "📢", role: "releases" },
      { title: "Caça a conquistas", emoji: "🏆", role: "hunter" },
      { title: "Gente para jogar", description: "Você é marcado quando chamarem um grupo", emoji: "👥", role: "group" },
    ],
  },
];

export const AUTOMOD = [
  {
    name: "Convites de outros servidores",
    trigger_type: 1,
    trigger_metadata: { keyword_filter: ["*discord.gg/*", "*discord.com/invite/*", "*discordapp.com/invite/*"] },
    message: "Convites de outros servidores não são permitidos aqui.",
  },
  { name: "Spam", trigger_type: 3, trigger_metadata: {}, message: "Sua mensagem parece spam. Se foi engano, fale com a equipe." },
  {
    name: "Ofensas e conteúdo sexual",
    trigger_type: 4,
    trigger_metadata: { presets: [2, 3] },
    message: "Essa mensagem vai contra as regras do servidor.",
  },
  {
    name: "Muitas marcações",
    trigger_type: 5,
    trigger_metadata: { mention_total_limit: 6, mention_raid_protection_enabled: true },
    message: "Marque menos pessoas de uma vez.",
  },
];

/** {#chave} vira o link do canal, {@chave} o cargo e {personalizar} a tela de escolhas. */
export const MESSAGES = [
  {
    channel: "welcome",
    file: "../images/orbit-capa.png",
    embeds: [
      {
        title: "Bem-vindo ao Orbit",
        description:
          "O Orbit é um launcher para Windows que junta seus jogos da Steam, da Epic, da GOG e das pastas do seu PC. " +
          "Ele conta suas horas e mostra suas conquistas num lugar só.",
        fields: [
          { name: "Por onde começar", value: "Leia as {#rules} e escolha onde você joga em {personalizar}." },
          { name: "Para conversar", value: "{#general} para falar de tudo, {#achievements} para mostrar o que você desbloqueou e {#lfg} para chamar gente." },
          { name: "Para ajudar o Orbit", value: "Conte problemas em {#bugs} e sugestões em {#ideas}. Dúvidas vão em {#help}." },
          { name: "Cargos especiais", value: "{@closed} é de quem fechou um jogo em 100%: mostre a prova em {#achievements}.\n{@tester} é de quem testa a beta: peça à equipe." },
        ],
      },
    ],
  },
  {
    channel: "rules",
    embeds: [
      {
        title: "Regras",
        fields: [
          { name: "Respeito primeiro", value: "Nada de ofensa, preconceito ou perseguição, nem de brincadeira." },
          { name: "Sem links de pirataria", value: "Não peça nem mande downloads de jogos pirateados, cracks ou chaves. O Discord derruba servidores por isso." },
          { name: "Cada assunto no seu canal", value: "Problemas do Orbit vão em {#bugs}, para nada se perder na conversa." },
          { name: "Sem propaganda", value: "Convites de outros servidores são barrados. Quer divulgar algo seu? Fale com a equipe antes." },
          { name: "Avise sobre spoiler", value: "Use ||duas barras|| de cada lado do texto para esconder a parte que estraga a surpresa." },
          { name: "Cuide dos seus dados", value: "A equipe nunca pede sua senha nem sua chave da Steam. Se alguém pedir, denuncie." },
        ],
        footer: { text: "Quem quebra as regras pode levar aviso, silêncio ou banimento." },
      },
    ],
  },
  {
    channel: "builds",
    embeds: [
      {
        title: "Como instalar a beta",
        fields: [
          { name: "Baixe só daqui", value: "O instalador aparece neste canal. Não use arquivos que chegarem por mensagem direta." },
          { name: "Se o Windows avisar", value: "O instalador ainda não tem assinatura digital, então pode aparecer \"O Windows protegeu o computador\". Clique em **Mais informações** e depois em **Executar assim mesmo**." },
          { name: "Se der erro", value: "Abra um post em {#bugs} com o arquivo `orbit.log`. Ele fica em Configurações > Sobre > Abrir pasta." },
        ],
      },
    ],
  },
];
