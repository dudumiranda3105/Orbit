# Servidor do Orbit no Discord

Um bot que monta o servidor inteiro (cargos, canais, textos, proteção e perguntas de entrada) e depois pode sair. Ele não precisa ficar ligado nem de hospedagem. Só precisa do Node.js, que o projeto já usa.

Para ver o que será criado, sem conectar em nada:

```powershell
node docs/discord/setup.mjs --simular
```

## Montar o servidor

1. **Crie o servidor** no Discord: botão **+** > **Criar o meu**. Dê o nome que quiser.
2. **Pegue o token do bot** no [portal do Discord](https://discord.com/developers/applications): abra o app **Orbit** (ou crie um), entre em **Bot** e clique em **Reset Token**.
3. **Rode o bot** na pasta do projeto e cole o token quando ele pedir:

```powershell
node docs/discord/setup.mjs
```

4. **Autorize o bot** no link que aparecer, escolhendo o seu servidor. Ele pede Administrador porque o Discord exige isso para ligar o modo Comunidade.
5. Confira o resumo e responda **s**. No fim, responda **s** de novo para o bot sair.

O token é uma senha: não mande para ninguém nem cole em conversa. O bot não salva o token. Se ele vazar, clique em **Reset Token** de novo.

## Depois

- Dê o cargo **Tester da beta** para quem vai testar. Sem ele, a categoria Beta fechada não aparece.
- Dê o cargo **Equipe** só para quem você confia: ele pode apagar mensagens, silenciar, expulsar e banir.
- **Órbita fechada** também é dado à mão, para quem fechou um jogo em 100%.

## Mudar alguma coisa

Nomes, cores, canais e textos ficam em `server.mjs`. Pode rodar o bot mais de uma vez: ele cria o que falta e atualiza os textos dele, sem apagar nada nem desfazer o que você mudou. Se você renomear um canal ou cargo pelo Discord, troque o nome em `server.mjs` também, senão ele cria outro com o nome antigo.
