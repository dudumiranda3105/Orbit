# Distribuição do Orbit

## Testes automáticos

O fluxo **Testes e instaladores Windows** roda em pull requests, pushes para `main` e `dev`, tags `v*` e execuções manuais. Após os testes de React e Rust e a compilação do Tauri, baixe o artefato `Orbit-Windows-x64-test` na execução do GitHub Actions por até 14 dias. Ele contém o EXE e o MSI para teste local, sem chaves de distribuição ou configuração do Supabase.

## Preparar uma versão pública

Atualize a versão do Orbit em `package.json`, `package-lock.json`, `src-tauri/Cargo.toml` e `src-tauri/Cargo.lock`. O Tauri lê a versão do pacote npm. Crie as notas em `docs/releases/<versão>.md`, como [0.6.1](releases/0.6.1.md). O fluxo manual usa esse texto no rascunho.

O Orbit 0.5.0 precisa ser atualizado manualmente uma vez. A partir do instalador 0.6.0 com atualizador configurado, o app consulta o manifesto do GitHub Releases e valida a assinatura do instalador antes de executá-lo.

1. Gere o par de chaves uma vez com `npm run tauri -- signer generate -w <caminho-seguro-fora-do-repositorio>`. Guarde a chave privada para assinar as próximas versões.
2. No repositório do GitHub, adicione o conteúdo do arquivo público como variável `ORBIT_UPDATER_PUBLIC_KEY`. Adicione a chave privada e sua senha como segredos `TAURI_SIGNING_PRIVATE_KEY` e `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Configure também as variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. Faça a [configuração do Supabase](supabase.md) e execute o workflow **Orbit Windows** na referência da versão. Ele monta um release em rascunho com os instaladores e o manifesto `latest.json`. Confira os arquivos e a versão antes de publicar.
4. Valide uma atualização assinada entre dois builds de teste. Confira instalação, reabertura e preservação dos dados. O endpoint do app usa a última release pública. Valide também o login, a sincronização completa da Steam e o RetroAchievements com contas de teste reais.

O instalador local padrão pode ser gerado sem a chave de release. Nesse build, a tela de Atualizações oferece o link do GitHub para baixar uma versão manualmente.

## Assinatura do Windows

A assinatura do atualizador é verificada pelo Orbit. Para identificar o editor no Windows, ainda precisamos de uma assinatura Authenticode. Antes de contratar um certificado, avalie o custo, a validação de identidade e a proteção da chave no GitHub Actions. Ao configurar a assinatura, verifique o executável e ambos os instaladores com `Get-AuthenticodeSignature`. Mesmo um arquivo assinado pode receber [avisos do SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation).
