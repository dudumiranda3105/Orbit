// Uso: node docs/discord/setup.mjs            monta o servidor
//      node docs/discord/setup.mjs --simular  só mostra o que seria criado
import readline from "node:readline/promises";
import { Writable } from "node:stream";
import { createApi, buildServer } from "./builder.mjs";
import { CATEGORIES, ROLES } from "./server.mjs";

const MARK = { announcement: "avisos", forum: "fórum", voice: "voz" };
const ACCESS = { read: "só leitura", beta: "só testers", "beta-read": "só testers, leitura", staff: "só equipe" };

function preview() {
  console.log("\nCargos:");
  for (const r of ROLES) console.log(`  ${r.name}`);
  for (const c of CATEGORIES) {
    console.log(`\n${c.name}`);
    for (const ch of c.channels) {
      const notes = [MARK[ch.type], ACCESS[ch.access]].filter(Boolean).join(", ");
      console.log(`  ${ch.name}${notes ? `  (${notes})` : ""}`);
    }
  }
  console.log("");
}

async function ask(question, hidden = false) {
  const output = new Writable({ write: (chunk, _, done) => (hidden ? done() : process.stdout.write(chunk, done)) });
  if (hidden) process.stdout.write(question);
  const rl = readline.createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
  try {
    return (await rl.question(hidden ? "" : question)).trim();
  } finally {
    rl.close();
    if (hidden) process.stdout.write("\n");
  }
}
const yes = (answer) => /^s(im)?$/i.test(answer);

async function main() {
  if (process.argv.includes("--simular")) return preview();

  console.log("O token não aparece na tela e não é salvo.");
  const token = (await ask("Cole o token do bot e aperte Enter: ", true)).replace(/^Bot\s+/i, "").replace(/["']/g, "");
  if (!token) throw new Error("Nenhum token foi colado.");
  const api = createApi({ token });
  const bot = await api("GET", "/users/@me");

  let guilds = await api("GET", "/users/@me/guilds");
  if (!guilds.length) {
    const app = await api("GET", "/applications/@me");
    console.log("\nO bot ainda não está em nenhum servidor. Abra este link, escolha o seu e autorize:");
    console.log(`https://discord.com/oauth2/authorize?client_id=${app.id}&scope=bot&permissions=8\n`);
    await ask("Quando terminar, aperte Enter aqui. ");
    guilds = await api("GET", "/users/@me/guilds");
    if (!guilds.length) throw new Error("O bot continua fora do servidor. Autorize pelo link e rode de novo.");
  }
  let guild = guilds[0];
  if (guilds.length > 1) {
    guilds.forEach((x, i) => console.log(`  ${i + 1}. ${x.name}`));
    guild = guilds[Number(await ask("Número do servidor: ")) - 1];
    if (!guild) throw new Error("Esse número não está na lista.");
  }
  if (!(BigInt(guild.permissions) & 8n))
    throw new Error("O bot precisa da permissão de Administrador para montar o servidor. Convide de novo pelo link com permissions=8.");

  const channels = await api("GET", `/guilds/${guild.id}/channels`);
  preview();
  console.log(`Servidor: ${guild.name} (${channels.length} canais hoje). Nada será apagado.`);
  if (!yes(await ask("Montar agora? (s/n) "))) return console.log("Nada foi mudado.");

  const { warnings } = await buildServer(api, { guildId: guild.id, botId: bot.id, log: (step) => console.log(`  ${step}...`) });
  console.log("\nServidor pronto.");
  if (warnings.length) {
    console.log("Faltou isto (o resto ficou certo):");
    for (const w of warnings) console.log(`  ${w}`);
  }
  if (yes(await ask("O bot já terminou. Tirar ele do servidor? (s/n) "))) {
    await api("DELETE", `/users/@me/guilds/${guild.id}`);
    console.log("O bot saiu. Canais, cargos e textos continuam.");
  }
}

main().catch((e) => {
  console.error(`\nParou: ${e.message}`);
  console.error("Pode rodar de novo: ele continua de onde parou.");
  process.exitCode = 1;
});
