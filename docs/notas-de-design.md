# Orbit: notas de design (em andamento)

Rascunho do brainstorming, antes do documento de design oficial. Nada foi construído ainda.

## O que é
Launcher e rastreador de conquistas para Windows, **só para uso pessoal, local no PC** (sem servidor, sem conta online). Talvez vire projeto público no GitHub depois de muito uso.

## Por que
- O Your Gamer Profile (perfil do usuário: yourgamerprofile.com/iSoft) não aceita jogos fora das lojas. O usuário joga alguns jogos sem loja (ex.: CoD MW4, que tem conquistas via emulador) e gosta de caçar conquistas: quer o histórico completo num lugar só.
- Quer um app com a cara e o gosto dele.

## O que precisa fazer
- **Biblioteca unificada:** Steam, Epic, GOG e outras lojas, mais jogos sem loja, numa lista só, com botão Jogar.
- **Conquistas e horas de tudo:** as oficiais das lojas e as dos emuladores, lidas dos arquivos locais, como o Lymalink (Goldberg, CODEX/Rune, RELOADED, SmartSteamEmu, Tenoke, SOVEREIGN, GOG Galaxy emu).
- **Notificação de conquista na hora**, inclusive nos jogos que hoje não mostram nada.
- **Perfil e estatísticas no estilo YGP**, no próprio app.

## Decisões tomadas
- **Nome:** Orbit.
- **Stack:** Tauri 2 (Rust no backend + React/TypeScript na interface), SQLite local. Capas e dados de jogos via IGDB ou SteamGridDB; Steam Web API para as conquistas oficiais.
- **Licença:** escrever do zero. Não copiar código do Lymalink, que é GPL-3.0; usar só como referência de ideias e formatos de arquivo.
- **Notificação (proposta, sem objeção do usuário):** na v1, notificação do Windows mais uma janela transparente sempre no topo (funciona em jogo sem borda). Sem injeção de DLL na v1, por causa do risco de ban por anti-cheat.

## Visual (referências em `../referencias/`)
- **Estilo:** preto (#09090b), minimalista, um único destaque roxo (#a78bfa), fonte Inter. As capas coloridas são o elemento principal.
- **Logo:** `logo-orbit.png`, buraco negro simplificado no estilo Interstellar, monocromático. Plano B: um "O" com órbita.
- `detalhes-jogo-satisfactory.webp`: **a tela de referência do estilo**. Arte do jogo dissolvendo no preto, botão Jogar roxo, "230h · 26/44", lista de conquistas com as bloqueadas apagadas e com cadeado.
- `home-banner.webp`: o usuário gostou do banner grande do jogo em destaque. O menu em cima foi descartado.
- `biblioteca.webp`: barra lateral e grade de capas.
- `notificacao-conquista.webp`: cartão pequeno no canto inferior direito, com borda roxa fina. **Aprovado.**
- `estatisticas.webp`: três números grandes, gráfico de linha roxo e lista dos mais jogados com barras.

**Ajustes sugeridos (o usuário não discordou):**
- Barra lateral em todo o app (Home, Biblioteca, Conquistas, Perfil, Configurações).
- A Home junta a barra lateral, o banner do último jogo e a grade de capas.
- Ícone pequeno de plataforma em cada capa (Steam, Epic, GOG, Emulador).
- Na biblioteca, clicar numa capa abre a tela de detalhes, em vez de repetir a capa num painel à direita.

## Redesenho (18/12/2026)
O usuário achou a primeira versão com "cara de IA" e pediu um redesenho completo. Foram mostradas 4 direções (A Cinema, B Coleção, C Painel, D Claro); ele escolheu **misturar A e D**. Modelo atual: `.superpowers/brainstorm/380-1797613918/content/mistura-ad-v2.html`.
- **Fontes:** Space Grotesk em títulos, números, menu e botões; Onest nos textos. (Substitui a Inter.)
- **Topo do D:** logo, Home, Biblioteca, Conquistas, busca, configurações e o botão do perfil (foto, iSoft, total de conquistas). Não tem item "Perfil" no menu: clicar no botão do perfil abre o Perfil.
- **Banner do A:** arte do último jogo ocupando a tela (no tema escuro), botões Jogar e Ver conquistas, horas e conquistas à direita. Prateleira "Continuar" por cima do pé do banner.
- **Capas:** ícone oficial da loja embaixo da capa (não por cima), selo "100%" com troféu na capa de jogo completo.
- **Cartão de perfil na Home:** foto, nome, horas no ano, conquistas, jogos 100% e mapa de atividade das últimas 20 semanas. **O usuário adorou.**
- **Conquistas recentes:** lista com ícone real da conquista, nome, descrição, jogo, quando e % de jogadores (rara em destaque). Conquista de emulador aparece sem % global. Substituiu os cartões com a arte do jogo, que ele achou estranhos.
- **Tema e cor:** o usuário escolhe nas Configurações (tema escuro, claro ou igual ao Windows; destaque roxo, azul, verde, rosa, laranja ou branco). Padrão: escuro com **roxo mais escuro (#8b5cf6)**.
- **Origem da conquista:** toda conquista mostra o ícone de onde veio (Steam, GOG, Epic, Emulador, RetroAchievements).
- **Ideias novas do usuário:** integração com **RetroAchievements** (usuário + chave da Web API) e leitura automática dos jogos da Steam instalados no PC.

## Protótipo de todas as telas
`.superpowers/brainstorm/380-1797613918/content/prototipo-v1.html` (fonte em `../prototipo.src.html`, dados reais de conquistas da Steam em `../ach.json`). Telas: Home, Biblioteca, Detalhes do jogo, Conquistas, Perfil, Configurações, Adicionar jogo sem loja, Aviso de conquista. Navegável pelo menu e por uma barra de teste embaixo.
- **Perfil (v2, no estilo do Your Gamer Profile do usuário, yourgamerprofile.com/iSoft):** banner grande, foto com moldura na cor de destaque, nome + nível, ícones das contas ligadas, números (jogos, finalizados, completos, conquistas, horas) e abas Perfil, Jogos, Conquistas, Estatísticas, Atividade. Aba Perfil: Bio, Jogos favoritos (o 1º com coroa), Jogos recentes com nota em estrelas, Vitrine de troféus; coluna lateral com Jogando agora, resumo do ano, mapa de atividade de 90 dias, Destaques e Setup do PC. Os gráficos da v1 foram pra aba Estatísticas. Protótipo: `prototipo-v2.html`.
- **RetroAchievements:** fica pra depois da primeira versão (decisão do usuário, 18/12/2026).
- **Jogo sem loja (proposta):** escolher o `.exe`; o Orbit sugere nome e capa e procura sozinho as conquistas do emulador perto do jogo e nas pastas conhecidas; dá pra escolher a pasta na mão. Jogo sem capa mostra "Sem capa, escolher imagem".
- **Aviso de conquista:** cartão do Orbit no canto, por cima do jogo, mais a notificação do Windows.

## Depois da revisão (18/12/2026)
- Biblioteca com todos os jogos da conta Steam (instalados ou não).
- O usuário configura as próprias pastas: jogos sem loja e arquivos de conquista. Nas Configurações, a seção virou "Pastas".
- Perfil sem nível, sem selo e sem moldura na foto. Protótipo atual: `prototipo-v3.html`.
- RetroAchievements e conquistas da Epic ficam para depois da v1.
- Documento de design oficial: `docs/superpowers/specs/2026-12-18-orbit-design.md`.

## Identidade (19/12/2026)

Modelos em `.superpowers/brainstorm/1429-1797700272/content/`.

- Home: versão A (`i-a-orbita.html`). O banner traz um buraco negro do jogo: as conquistas desbloqueadas espiralam pra perto do horizonte e as que faltam orbitam longe. O número X/Y fica dentro do buraco.
- Cada capa tem um anelzinho inclinado (o anel da logo) mostrando o progresso. Jogo 100% vira "órbita fechada": a capa ganha a borda de luz "Horizonte" (a mesma da foto do perfil), com "X de X, N h" embaixo.
- Aviso de conquista:
  - ícone com a borda Horizonte;
  - nome grande e a % de jogadores em destaque à direita;
  - embaixo, a régua de conquistas do jogo, com a nova piscando em branco ("27 de 44 neste jogo", "faltam 17").
- Perfil novo (`i-perfil-2.html`), com os dados reais do usuário:
  - banner grande à direita;
  - 497 h em destaque e os outros números menores, sem caixinhas;
  - bio clicável embaixo do nome;
  - abas em botões que ficam presas no topo;
  - "Jogando agora" com a régua de conquistas;
  - favoritos vazios sugerindo os mais jogados;
  - "Onde estão suas conquistas";
  - convite pro Setup.
- Foto do perfil: moldura "Horizonte", uma borda de luz na cor de destaque girando devagar em volta da foto redonda. Nada passa por cima do rosto. Isso substitui a regra anterior de "sem moldura na foto".
- Cor de destaque padrão continua o roxo escuro (#7b5cd6).
