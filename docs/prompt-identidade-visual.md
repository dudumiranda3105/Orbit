# Orbit: levar a identidade visual nova pro app (prompt para outra IA)

Cole tudo abaixo da linha no Antigravity, no ChatGPT/Codex ou em outra IA de código.

---

Você vai aplicar a **identidade visual nova** do **Orbit**, um launcher de jogos pessoal para Windows. O app é feito com Tauri 2 (Rust + React/TypeScript/Vite) e usa SQLite. O usuário já aprovou o visual em modelos HTML. Seu trabalho é levar esse visual pras telas de verdade, com os dados reais.

## Onde está o projeto

- Pasta: `C:\Users\Dudu\Documents\Tools\orbit`. Trabalhe na branch **`dev`**.
- Leia antes de começar:
  - `docs/notas-de-design.md`, principalmente a seção **"Identidade (19/12/2026)"**. Ela é a fonte da verdade.
  - Os modelos aprovados em `docs/design/identidade/`. Abra cada um no navegador e leia o código:
    - `home.html`: Home com o buraco negro, os anéis nas capas, as órbitas fechadas e o aviso de conquista.
    - `perfil.html`: o perfil novo.
    - `molduras-foto.html`: a moldura escolhida é a **2. Horizonte**.
  - Nos modelos, as imagens com caminho `/files/p-...` (foto, banner, capas locais) não abrem fora do servidor de modelos. No app, use os dados reais: foto e banner do perfil, capas e heroes que o app já baixa.
  - As capas da Steam nos modelos vêm do CDN da Steam e servem só de exemplo.

## Regras

1. **Testes antes do código** em tudo que tem lógica: cálculos, formatação, montagem de dados e mudanças no Rust. Para cada uma, escreva o teste, veja ele falhar, faça o código e veja passar. Componentes visuais precisam de pelo menos um teste de renderização com dados reais e com estado vazio.
2. **Verificação.** Rust (no bash):
   - `export PATH="/c/Users/Dudu/.cargo/bin:$PATH"`
   - `cargo test --manifest-path src-tauri/Cargo.toml`

   Frontend: `npx vitest run` e `npx tsc --noEmit`. Tudo precisa passar, e o Rust não pode ter nenhum warning.
3. **Commits:** um por tarefa, em português, na `dev`.
4. **Texto da interface:**
   - português do Brasil, simples;
   - **nunca** usar travessão (—);
   - nada de rótulo em CAIXA ALTA espaçada.
5. **Cores:**
   - A cor de destaque vem **sempre** de variável CSS (`--accent`), escolhida nas Configurações. Nunca deixe roxo fixo no código.
   - Pra desenhar em canvas, leia a cor com `getComputedStyle`.
6. **Fontes:** Space Grotesk em títulos, números, menu e botões. Onest nos textos.
7. **Movimento:** toda animação respeita `prefers-reduced-motion`. Com ela ligada, tudo fica parado, mas visível e correto. Animações com `requestAnimationFrame` precisam:
   - parar ao desmontar o componente;
   - pausar quando a janela fica escondida (`document.hidden`).
8. **Os dois temas:** confira cada tela no tema escuro e no claro.
9. **Rede e segurança:** não adicione nenhum endereço novo de internet. Não mexa em chaves, no Supabase nem no `.env.local`.
10. **Skills:** não use a skill "orbit-design" (ela está desatualizada e contradiz o design aprovado). Use as skills de frontend e design se tiver.
11. **Subagentes:** se usar subagentes, use modelos leves nas tarefas simples e um modelo intermediário nas que juntam várias partes e nas revisões.
12. **Ao final de cada tarefa:**
    - tire print da tela no app rodando (`npm run tauri dev`);
    - compare com o modelo;
    - corrija o que estiver diferente.

## Tarefas

### 1. Cor de destaque e borda "Horizonte"

- Em `src/styles/tokens.css`, troque o roxo padrão de `--accent` (hoje `#8b5cf6`) por **`#7b5cd6`**.
- Crie a variável `--accent-text`, uma versão mais clara do destaque pra texto sobre fundo escuro (no roxo padrão, `#ab96f2`). Ela é calculada a partir da cor escolhida, então funciona com qualquer cor de destaque.
- Crie um componente reutilizável **`HorizonRim`**. É a borda de luz que gira devagar em volta de uma imagem:
  - um `conic-gradient` animado com `@property --ang`, uma volta a cada 16 a 18 s;
  - por trás, um brilho borrado da mesma cor;
  - um contorno fino na cor do fundo separando a borda da imagem;
  - formas: redonda (foto do perfil) e com cantos arredondados (capas e ícones).
  - O CSS de referência está em `molduras-foto.html` (opção 2) e nas classes `.fr` e `.ic` de `home.html`.

**Pronto quando:** o componente funciona com qualquer cor de destaque, fica parado com reduced motion e tem teste de renderização.

### 2. Anel de progresso nas capas

- No `Cover.tsx` (ou num componente novo usado por ele), mostre embaixo de cada capa:
  - o anelzinho inclinado, que é o anel da logo preenchido conforme o progresso;
  - "X/Y" e as horas.
- Jogo sem conquistas mostra só as horas.
- Jogo 100% mostra "Órbita fechada" na cor `--accent-text`.
- Referência: a função `ring()` e a classe `.meta` em `home.html`.

**Pronto quando:** Home e Biblioteca usam o anel, com teste pra 0%, parcial, 100% e jogo sem conquistas.

### 3. Home com o buraco negro

Faça em `src/screens/Home.tsx`, seguindo `home.html`.

- **Banner do último jogo:** o texto fica à esquerda ("Você jogou ontem, 230 h no total", o nome do jogo, Jogar e Ver conquistas).
- **Componente `BlackHole` (canvas), à direita do banner:**
  - Os pontos são as conquistas do jogo. As desbloqueadas espiralam de fora pra perto do horizonte quando a tela abre (1,8 s, com 55 ms de atraso entre cada uma) e depois giram rápido ali. As que faltam ficam numa órbita larga e lenta, em cinza.
  - A última desbloqueada fica branca, com um aro.
  - O disco de luz e a luz dobrada por cima do buraco usam a cor de destaque.
  - O número "X/Y" fica dentro do buraco.
  - Embaixo vai a legenda: "N puxadas" e "N ainda orbitando".
  - O desenho está em `home.html`, no script `// buraco negro do jogo`. Leve a lógica pro componente com os dados reais.
  - Se o último jogo não tem conquistas, não mostre o buraco negro, só o banner com as horas.
- **"Continuar":** as capas recentes com o anel da tarefa 2.
- **"Órbitas fechadas":** os jogos 100%, cada capa com o `HorizonRim` e "X de X, N h" embaixo. Se nenhum jogo estiver 100%, a seção não aparece.
- **"Conquistas recentes":** ícone, nome, jogo, data e % de jogadores. Se não houver a %, mostre só a data.

**Pronto quando:** a Home bate com o modelo usando os dados reais, nos dois temas.

### 4. Perfil novo

Faça em `src/screens/Profile.tsx`, seguindo `perfil.html`. O perfil mantém tudo o que já tem; o que muda é o visual.

- **Topo:**
  - banner grande encostado à direita, escurecendo pra esquerda e pra baixo;
  - foto redonda (168 px) com o `HorizonRim`;
  - nome grande e "Steam conectada" com o ícone;
  - embaixo do nome, a bio. Vazia, ela vira um link "Escreva uma bio" com lápis, que abre o `EditProfileDialog`;
  - à direita, "Editar perfil" e um botão só de ícone pra "Sair da conta", com `aria-label`.
- **Números:** as horas totais bem grandes ("497 h") e, ao lado e menores, conquistas, jogos, finalizados e completos. Sem caixinhas nem divisórias. Número 0 fica em cor apagada.
- **Abas** (Perfil, Jogos, Conquistas, Estatísticas, Atividade): viram botões em formato de pílula e ficam presas no topo ao rolar. Continuam funcionando como hoje.
- **Coluna principal:**
  - **"Jogando agora":** cartão largo com a arte do jogo, a capa, o nome, a loja e as horas, a régua de conquistas (um tracinho por conquista, os desbloqueados na cor de destaque), "X de Y conquistas" e o botão Jogar.
  - **"Jogos favoritos", "escolha até 5":** sem favoritos, mostre os 5 mais jogados como sugestão. A capa fica apagada (opacidade 0,32, meio cinza) e acende ao passar o mouse. Clicar fixa o jogo como favorito (usa `favorite_rank`). O primeiro é maior e tem a coroa.
  - **"Jogos recentes":** capas com o anel da tarefa 2.
  - **"Conquistas recentes".**
- **Coluna da direita:**
  - **o resumo do ano** (jogos, finalizados e horas);
  - **"Mapa de atividade"**, com as sessões reais. Sem sessões, mostre um estado vazio dizendo que o mapa começa a encher quando você jogar pelo Orbit;
  - **"Onde estão suas conquistas":** cada jogo com conquistas ganha uma linha com capinha, nome, barra fina e "X/Y", ordenada por quantidade;
  - **"Setup":** vazio, mostra um convite ("Mostre seu PC") que abre a edição.

**Pronto quando:** o perfil bate com o modelo usando os dados reais do usuário, incluindo os estados vazios.

### 5. Aviso de conquista novo

Faça em `src/toast.tsx` e `src/toast.css`, seguindo `.toast` em `home.html`.

- **Linha de cima:**
  - o ícone da conquista (62 px) com o `HorizonRim`;
  - "Conquista desbloqueada" em `--accent-text`;
  - o nome grande e o jogo;
  - à direita, a % de jogadores em destaque.
- **Embaixo:** a régua de conquistas do jogo. A conquista nova pisca em branco 3 vezes. Logo abaixo, "N de M neste jogo" e "faltam K".
- Se o aviso ainda não recebe o progresso do jogo (desbloqueadas e total), adicione esses campos no evento que o Rust manda, com teste no Rust.
- Sem a % de jogadores (emulador), o lado direito fica vazio.
- O aviso agrupado ("N conquistas desbloqueadas") continua existindo, com o mesmo estilo.

**Pronto quando:** o aviso de teste das Configurações mostra o visual novo, e um desbloqueio real também.

### 6. Revisão final

- Rode todos os testes.
- Abra cada tela nos dois temas e com reduced motion ligado.
- Procure travessão (—) em todo texto novo.
- Faça o commit e escreva um resumo curto do que mudou.
