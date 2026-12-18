# Orbit: documento de design

Data: 18/12/2026. Dono: iSoft. Status: aprovado pelo usuário em 18/12/2026.

## 1. O que é e por quê

Orbit é um launcher de jogos com rastreador de conquistas para **Windows**, feito para **uso pessoal**. Ele roda só no PC do usuário, sem servidor e sem conta online. Talvez vire projeto público no GitHub mais tarde.

O motivo: o usuário caça conquistas e usa o Your Gamer Profile (YGP, yourgamerprofile.com/iSoft), mas o YGP não aceita jogos de fora das lojas. Ele joga alguns jogos sem loja, como o Call of Duty 4, que têm conquistas por emulador de Steam (Goldberg, CODEX e outros). Ele quer:

- o histórico completo de conquistas e horas num lugar só;
- um aviso na hora em que destrava uma conquista, mesmo nos jogos que hoje não mostram nada;
- um app com a cara e o gosto dele.

**Sucesso:** ele abre o Orbit em vez das lojas e confia nos números de conquistas e horas que o app mostra.

## 2. Objetivos, não objetivos e anti-objetivos

**Objetivos da v1**
1. Uma biblioteca só com **todos os jogos da conta Steam** (instalados ou não), os jogos da Epic e da GOG instalados no PC e os jogos sem loja. Jogo instalado tem botão Jogar; jogo da Steam não instalado tem botão Instalar.
2. Conquistas e horas de todos esses jogos, incluindo as conquistas de emulador lidas dos arquivos locais.
3. Um aviso de conquista na hora, por cima do jogo, para conquistas de emulador.
4. Um perfil no estilo do YGP, com estatísticas, dentro do app.
5. Visual próprio, com escolha de tema e cor de destaque.

**Não objetivos (fora da v1)**
- RetroAchievements. O usuário decidiu deixar para depois. A tela de Configurações já reserva o lugar.
- Qualquer parte social: seguidores, curtidas, reviews, listas e feed.
- Sincronizar entre PCs, ter conta ou servidor.
- Baixar ou instalar jogos. O Orbit abre o jogo, e as lojas continuam fazendo o resto.
- macOS e Linux.

**Anti-objetivos (falha mesmo que funcione)**
- Qualquer coisa que arrisque ban por anti-cheat. Nada de injetar DLL nem ler memória de processo de jogo.
- Interface com "cara de IA". O usuário rejeitou a primeira versão por isso; a direção visual da seção 6 foi aprovada.
- Mandar dados do usuário para qualquer lugar além das APIs listadas na seção 5.
- Copiar código do Lymalink (GPL-3.0). Ele serve só de referência para ideias e formatos de arquivo.

## 3. Restrições

- Windows 10 e 11.
- Tudo local. Os dados ficam num banco SQLite na pasta do usuário.
- As chaves de API são do próprio usuário e ficam só no PC dele.
- Escrito do zero, com licença livre para virar público depois (ex.: MIT).
- As fontes da interface precisam de licença que permita incluir no projeto: Space Grotesk e Onest (ambas OFL).

## 4. Abordagens consideradas

Estas escolhas de "como fazer" foram tomadas no começo do brainstorming, antes desta sessão de telas.

**App**
- **Tauri 2 (Rust + React/TypeScript) com SQLite (escolhida).** App leve, o Rust lê arquivos e observa pastas com facilidade, e a interface é web, então o protótipo aprovado vira código quase direto.
- Electron. Mesma interface web, mas o app pesa e gasta bem mais memória para algo que fica aberto ao lado do jogo.
- Plugin do Playnite. Já resolve a biblioteca, mas prende o visual e a experiência ao Playnite, e o usuário quer um app com a cara dele.

**Aviso de conquista**
- **Notificação do Windows mais uma janela própria transparente, sempre no topo (escolhida).** Funciona por cima de jogos em janela ou em tela cheia sem borda, sem tocar no processo do jogo.
- Injetar uma DLL no jogo para desenhar o aviso dentro dele. Funciona até em tela cheia exclusiva, mas pode dar ban por anti-cheat. Descartada.

**Capas e artes**
- **SteamGridDB (escolhida)**, com a CDN da Steam para os jogos da Steam. A SteamGridDB tem capas, banners e logos no formato que as telas usam e só precisa de uma chave gratuita.
- IGDB. Bom para dados dos jogos, mas pede login pela Twitch e tem menos arte no formato vertical.

## 5. Como funciona

### 5.1 De onde vêm os jogos

| Origem | Como o Orbit acha os jogos | Como abre | Conquistas | Horas |
|---|---|---|---|---|
| Steam | Todos os jogos da conta, pela Steam Web API. As bibliotecas na pasta da Steam (detectada sozinha, ex.: `C:\Program Files (x86)\Steam`) dizem quais estão instalados. | Pela Steam (`steam://rungameid/<appid>`). Não instalado: Instalar abre a instalação na Steam. | Steam Web API, com a chave e a conta Steam do usuário. Também traz o ícone e a % global de cada conquista. | Steam Web API. |
| Epic | Lê os manifestos do Epic Games Launcher instalado. | Pelo Epic Launcher. | Fora da v1 (seção 8). | Medidas pelo Orbit (5.3). |
| GOG | Lê o banco local do GOG Galaxy. | Pelo GOG Galaxy, ou pelo executável. | Do banco local do Galaxy, quando ele tiver. | Do Galaxy ou medidas pelo Orbit. |
| Sem loja | Achados nas pastas de jogos que o usuário configura, ou adicionados um por um (5.2). | Abre o `.exe` direto. | Arquivos do emulador (5.4). | Medidas pelo Orbit. |

As origens que não estão instaladas aparecem como "não encontrado" nas Configurações, e o resto do app funciona igual.

### 5.2 Jogos sem loja

**Pastas de jogos.** Nas Configurações, o usuário escolhe uma ou mais pastas onde ficam os jogos fora das lojas (ex.: `D:\Jogos`). Cada subpasta é um jogo. O Orbit escolhe o executável principal (o maior `.exe` que não seja instalador, desinstalador, relatório de erro ou pacote de dependências), sugere nome e capa e procura as conquistas como no passo 3 abaixo. Jogo novo na pasta entra sozinho na Biblioteca. O usuário pode corrigir o executável, o nome e a capa na tela do jogo, ou esconder um jogo.

**Adicionar um jogo só**, pelo botão "Adicionar jogo":

1. O usuário escolhe o `.exe`.
2. O Orbit sugere o nome (pela pasta ou pelo arquivo) e mostra capas da SteamGridDB para escolher. Também dá para enviar uma imagem.
3. O Orbit procura sozinho conquistas de emulador perto do jogo (ex.: `steam_settings`, arquivos `.ini` de CODEX/RUNE) e nas pastas conhecidas (5.4). Se achar, mostra "Encontramos conquistas do Goldberg, 50 conquistas". Se não achar, o usuário escolhe a pasta na mão ou deixa o jogo sem conquistas.
4. Para saber nomes, descrições, ícones e % global das conquistas, o Orbit usa o appid do jogo na Steam (detectado nos arquivos do emulador ou digitado) e a Steam Web API.

Jogo sem capa mostra o espaço vazio com "Sem capa, escolher imagem".

### 5.3 Horas jogadas

Quando o jogo é aberto pelo Orbit, ele acompanha o processo e grava uma sessão (início, fim, duração) quando o processo fecha. Para Steam, as horas oficiais vêm da API. Sessões alimentam o mapa de atividade, "Jogando agora", "Jogados recentemente" e as estatísticas.

### 5.3.1 Orbit em segundo plano
O Orbit fica rodando na bandeja do Windows (ícone perto do relógio). Fechar a janela só esconde o app. Uma opção nas Configurações faz ele abrir junto com o Windows (ligada por padrão). Só pode haver um Orbit aberto por vez.

Em segundo plano ele:
- observa as pastas de emulador o tempo todo, então o aviso aparece mesmo se o jogo foi aberto pela Steam, pela Epic ou por atalho;
- vê quais processos estão rodando, comparando o caminho do executável com os jogos da biblioteca, e grava a sessão do mesmo jeito que em 5.3. Isso só lista processos, sem ler a memória deles.

### 5.3.2 Mapa de atividade e horas do ano
- Contam as sessões gravadas pelo Orbit (5.3 e 5.3.1) e, para os jogos da Steam, o aumento das horas totais que a API mostra entre uma consulta e outra (atribuído ao dia em que foi notado).
- Para o período antes de o Orbit ser instalado, o mapa usa as datas de desbloqueio das conquistas: um dia com conquista conta como dia jogado. As horas do ano antes da instalação não existem e não são inventadas.

### 5.3.3 Mesmo jogo em mais de uma origem
Um jogo é uma entrada só, com uma ou mais origens (ex.: comprado na Steam e jogado também por emulador). O Orbit junta as origens pelo appid da Steam ou, se não houver, pelo nome. Conquistas são somadas sem repetir: vale a data de desbloqueio mais antiga. Horas são somadas. Na tela do jogo, o usuário pode separar duas entradas que foram juntadas por engano.

### 5.4 Conquistas de emulador

**Pastas de conquistas.** Nas Configurações, o usuário escolhe as pastas onde ficam os arquivos de conquista dos emuladores (ex.: `D:\Conquistas`). O Orbit observa essas pastas, reconhece o formato de cada emulador pelos arquivos e lê de novo quando algo muda. Também olha, para cada jogo sem loja, os arquivos de conquista dentro da pasta do próprio jogo.

Formatos a ler. Na v1 entram Goldberg, CODEX e RUNE; os outros vêm depois, na ordem que o usuário precisar. Para referência, estas são as pastas que cada emulador costuma usar quando o usuário não muda nada:

| Emulador | Pasta padrão |
|---|---|
| Goldberg | `%AppData%\Goldberg SteamEmu Saves` |
| CODEX | `C:\Users\Public\Documents\Steam\CODEX` |
| RUNE | `C:\Users\Public\Documents\Steam\RUNE` |
| RELOADED | `%ProgramData%\Steam\RLD!` |
| SmartSteamEmu | `%AppData%\SmartSteamEmu` |
| Tenoke | `%AppData%\Steam\TENOKE` |

Os formatos de cada arquivo podem ser estudados no Lymalink e na documentação dos emuladores, mas o código é escrito do zero.

Quando um arquivo mostra uma conquista nova, o Orbit grava a conquista com data e hora e dispara o aviso (5.5).

### 5.5 Aviso de conquista

- **Cartão do Orbit:** janela própria, transparente, sempre no topo, que não rouba o foco nem recebe cliques. Mostra o ícone da conquista, "Conquista desbloqueada", o nome, o jogo com o ícone da origem e a raridade. Borda fina na cor de destaque. Some sozinho depois de alguns segundos.
- **Notificação do Windows** com o mesmo conteúdo, que também fica na central de notificações.
- **Som** opcional.
- **Posição** do cartão escolhida nas Configurações (cantos da tela).
- Botão "Testar aviso" nas Configurações.
- Limite conhecido: em jogo de tela cheia exclusiva o cartão pode não aparecer. A notificação do Windows continua funcionando.
- Conquistas da Steam oficial já têm o aviso da própria Steam. O Orbit só as registra.

### 5.6 Dados guardados (SQLite)

- **Jogos:** nome, origem, instalado ou não, escondido, id na loja, appid da Steam, caminho do executável, capa, banner, logo, favorito, finalizado (marcado pelo usuário), nota em estrelas (dada pelo usuário).
- **Conquistas:** jogo, id, nome, descrição, ícone desbloqueado e bloqueado, % global, origem.
- **Desbloqueios:** conquista e data e hora.
- **Sessões:** jogo, início e fim.
- **Perfil:** nome, foto, banner, bio, contas ligadas, os 5 jogos favoritos em ordem, itens do Setup.
- **Configurações:** tema, cor, tela inicial, chaves de API, pastas de emulador, opções de aviso.

As chaves de API ficam guardadas no Gerenciador de Credenciais do Windows, não no SQLite.

### 5.7 Atualização dos dados

- Primeira vez: carrega todos os jogos da conta Steam e as conquistas de cada um em segundo plano, com uma barra de progresso discreta, respeitando os limites da API. O app já pode ser usado enquanto isso.
- Ao abrir o app: procura jogos novos nas lojas e nas pastas de jogos e atualiza conquistas e horas da Steam.
- Enquanto um jogo está aberto: observa os arquivos de emulador o tempo todo; consulta a Steam de tempos em tempos.
- Quando um jogo fecha: atualiza conquistas e horas daquele jogo.
- Erros de rede ou de chave aparecem como aviso discreto na conta em Configurações, sem travar o resto.

## 6. Telas e visual

O protótipo clicável aprovado é a referência visual de todas as telas: `.superpowers/brainstorm/380-1797613918/content/prototipo-v3.html`. A fonte dele está em `.superpowers/brainstorm/380-1797613918/prototipo.src.html`, e os dados reais de conquistas usados nele em `ach.json` na mesma pasta. As notas de cada decisão estão em `docs/notas-de-design.md`.

### 6.1 Visual
- **Fontes:** Space Grotesk em títulos, números, menu e botões; Onest nos textos.
- **Tema:** escuro (padrão), claro ou igual ao Windows. No escuro, as artes dos jogos ocupam a tela e somem no fundo. No claro, os banners viram cartões arredondados.
- **Cor de destaque:** roxo `#8b5cf6` (padrão), azul, verde, rosa, laranja ou branco, trocada na hora nas Configurações. É usada pouco: botão Jogar, item ativo, selo 100%, barras de progresso, mapa de atividade e conquistas raras.
- **Logo:** só o desenho (buraco negro monocromático, `referencias/logo-orbit.png`), sem o texto "Orbit". Invertido no tema claro.
- **Ícones:** Phosphor. Ícones das lojas: os oficiais (Simple Icons). Emulador usa um ícone de controle.
- **Evitar:** texto em caixa alta espaçada, pontinhos coloridos, etiquetas por cima das artes, brilho roxo, sombras pesadas.

### 6.2 Estrutura
Barra no topo em todas as telas: logo, Home, Biblioteca, Conquistas, busca (Ctrl K), engrenagem das Configurações e o botão do perfil (foto, iSoft e total de conquistas). Clicar no botão do perfil abre o Perfil; não existe "Perfil" no menu.

### 6.3 Telas
1. **Home:** banner grande do último jogo jogado com Jogar e Ver conquistas, horas e conquistas; prateleira "Continuar" por cima do pé do banner; cartão de perfil (foto, nome, horas no ano, conquistas, jogos 100%, mapa de atividade de 20 semanas); lista de conquistas recentes (ícone, nome, descrição, ícone da origem, jogo, quando, % de jogadores; as raras, até 20%, na cor de destaque; emulador mostra "sem estatística global").
2. **Biblioteca:** título com o total de jogos, abas por origem (Todos, Steam, Epic, GOG, Emulador, Sem loja), filtro "Só instalados", ordenação, "Adicionar jogo" e a grade de capas. Embaixo de cada capa: ícone da loja, horas e conquistas. Selo "100%" na capa de jogo completo.
3. **Detalhes do jogo:** banner do jogo com Jogar e os números; barra de progresso; abas Todas, Desbloqueadas e Bloqueadas; lista das conquistas com ícone, descrição, data e raridade (as bloqueadas apagadas, com cadeado); cartão "Sobre" com origem, última vez, primeira vez, conquista mais rara e pasta do jogo.
4. **Conquistas:** linha do tempo de todas as conquistas, agrupada por dia e filtrável por origem; ao lado, números do mês e as mais raras.
5. **Perfil** (no estilo do YGP do usuário):
   - Banner escolhido pelo usuário, foto (sem moldura), nome, ícones das contas ligadas, os números Jogos, Finalizados, Completos, Conquistas e Horas, e "Editar perfil".
   - Abas: Perfil, Jogos, Conquistas, Estatísticas, Atividade.
   - Aba Perfil: Bio, Jogos favoritos (5, o primeiro com coroa), Jogos recentes com data e nota em estrelas, Vitrine de troféus (conquistas mais raras). Coluna lateral: Jogando agora, resumo do ano (jogos, finalizados, horas), mapa de atividade de 90 dias, Destaques (loja mais usada, tempo médio por jogo, jogos com 100%, conquista mais rara) e Setup do PC.
   - Aba Estatísticas: horas, jogos, conquistas, jogos 100% e média de conclusão; mapa de atividade do ano; mais jogados com barras; conquistas mais raras; conquistas por origem.
6. **Configurações:** Aparência (tema, cor, tela inicial), Contas e lojas (Steam, Epic, GOG, SteamGridDB, e RetroAchievements marcado como "em breve"), Pastas (pastas de jogos e pastas de conquistas, cada uma com liga e desliga e "Adicionar pasta"), Notificações (cartão no jogo, notificação do Windows, som, posição, "Testar aviso"), Sobre.
7. **Adicionar jogo sem loja:** janela com os três passos da seção 5.2.
8. **Aviso de conquista:** seção 5.5.

### 6.4 Definições usadas nas telas
- **Completo:** todas as conquistas desbloqueadas (100%).
- **Finalizado:** o usuário marca na tela do jogo que zerou.
- **Rara:** 20% dos jogadores ou menos.
- **Média de conclusão:** média da % de conquistas entre os jogos que têm conquistas e foram jogados.
- **Primeira abertura:** o Perfil começa com o nome da conta Steam e a foto dela, se a conta estiver ligada; o resto vazio, com um convite para preencher.

## 7. Escolhas deixadas para quem construir

- Estrutura de pastas, bibliotecas de Rust e de React, e como organizar o estado.
- O desenho exato das tabelas do SQLite, desde que guarde o que a seção 5.6 lista.
- Intervalos de atualização da Steam e quanto tempo o cartão de aviso fica na tela.
- Como ler cada formato de arquivo de emulador e do GOG Galaxy.
- Estados de carregando, vazio e erro de cada tela, seguindo o visual da seção 6.
- Atalhos de teclado além do Ctrl K.

## 8. Escolhas feitas por mim (Claude) sem pedido explícito

- "Finalizado" marcado à mão e nota em estrelas dada pelo usuário.
- Chaves de API no Gerenciador de Credenciais do Windows.
- Licença MIT se o projeto virar público.
- Aba Atividade do perfil: linha do tempo de sessões e conquistas. Aba Jogos: a grade da biblioteca. Aba Conquistas: a mesma lista da tela Conquistas.

- Orbit na bandeja, abrindo com o Windows (5.3.1).
- Mapa de atividade e horas do ano (5.3.2).
- Juntar o mesmo jogo de origens diferentes (5.3.3).
- **Conquistas da Epic fora da v1.** A Epic não tem API pública de conquistas; o único caminho é um login não oficial, que mandaria dados para um lugar fora da seção 5. Os jogos da Epic aparecem com horas, e a parte de conquistas mostra "Conquistas da Epic ainda não são lidas". Quando o jogo da Epic também tiver appid da Steam e conquistas por emulador, elas aparecem normalmente.

- Executável principal escolhido pelo maior `.exe` válido da pasta (5.2).
- Formatos de emulador da v1: Goldberg, CODEX e RUNE (5.4).

## 9. Decisões do usuário depois da revisão
- Biblioteca com todos os jogos da conta Steam, não só os instalados.
- O usuário configura as próprias pastas: uma ou mais de jogos sem loja e uma ou mais de arquivos de conquista.
- Perfil sem nível, sem selo e sem moldura na foto.
- Para testar a leitura de cada emulador, quem construir pede ao usuário arquivos de conquista reais de um jogo (ex.: o Call of Duty 4).
