import { expect, it, vi } from "vitest";
import { createApi, buildServer } from "./builder.mjs";
import { fakeDiscord } from "./fake-discord.mjs";
import * as template from "./server.mjs";

const NEW_SERVER = [
  { name: "Canais de Texto", type: 4 },
  { name: "Canais de Voz", type: 4 },
  { name: "geral", type: 0 },
  { name: "Geral", type: 2 },
];
const wanted = template.CATEGORIES.flatMap((c) => [c, ...c.channels]);

async function build(fake, extra = {}) {
  const sleep = vi.fn(async () => {});
  const api = createApi({ token: "segredo", fetch: fake.fetch, sleep });
  const result = await buildServer(api, { guildId: "1", botId: "7", log: () => {}, ...extra });
  return { ...result, sleep };
}
const byName = (fake, name) => fake.db.channels.filter((c) => c.name === name);
const denied = (c, perm) => Boolean(BigInt(c.permission_overwrites.find((o) => o.id === "1")?.deny ?? 0) & perm);

it("monta o servidor inteiro num servidor recém-criado", async () => {
  const fake = fakeDiscord({ channels: NEW_SERVER });
  const { warnings } = await build(fake);
  expect(warnings).toEqual([]);

  expect(fake.db.channels.map((c) => c.name).sort()).toEqual(wanted.map((c) => c.name).sort());
  for (const r of template.ROLES) expect(fake.db.roles.filter((x) => x.name === r.name)).toHaveLength(1);
  expect(fake.db.guild.features).toContain("COMMUNITY");
  expect(fake.db.onboarding.enabled).toBe(true);
  expect(fake.db.rules).toHaveLength(template.AUTOMOD.length);
  expect(fake.db.guild.icon).toMatch(/^data:image\/png;base64,/);

  const founder = fake.db.roles.find((r) => r.name === "Fundador");
  expect(fake.db.memberRoles).toEqual([["42", founder.id]]);
  // Só a equipe pode moderar; os outros cargos são enfeite.
  for (const r of template.ROLES.filter((x) => x.key !== "staff"))
    expect(fake.db.roles.find((x) => x.name === r.name).permissions).toBe("0");
  // Num servidor novo, qualquer membro poderia marcar @everyone.
  expect(BigInt(fake.db.roles[0].permissions) & template.P.MENTION_EVERYONE).toBe(0n);
});

it("esconde beta e equipe, e deixa os avisos só para leitura", async () => {
  const fake = fakeDiscord({ channels: NEW_SERVER });
  await build(fake);
  const role = (name) => fake.db.roles.find((r) => r.name === name).id;
  for (const key of ["builds", "testing", "staffchat", "alerts"]) {
    const [c] = byName(fake, wanted.find((x) => x.key === key).name);
    expect(denied(c, template.P.VIEW_CHANNEL), c.name).toBe(true);
  }
  for (const key of ["welcome", "rules", "news"]) {
    const [c] = byName(fake, wanted.find((x) => x.key === key).name);
    expect(denied(c, template.P.VIEW_CHANNEL), c.name).toBe(false);
    expect(denied(c, template.P.SEND_MESSAGES), c.name).toBe(true);
  }
  const alerts = byName(fake, "🛰️・alertas")[0];
  expect(alerts.permission_overwrites.map((o) => o.id)).not.toContain(role("Tester da beta"));
  const builds = byName(fake, "📦・versões")[0].permission_overwrites.find((o) => o.id === role("Tester da beta"));
  expect(BigInt(builds.allow) & template.P.VIEW_CHANNEL).not.toBe(0n);
  expect(BigInt(builds.allow) & template.P.SEND_MESSAGES).toBe(0n);
});

it("troca os atalhos dos textos por canais e cargos de verdade", async () => {
  const fake = fakeDiscord({ channels: NEW_SERVER });
  await build(fake);
  const all = JSON.stringify(fake.db.messages);
  expect(all).not.toMatch(/\{[#@p]/);
  expect(all).toContain(`<#${byName(fake, "🐛・bugs")[0].id}>`);
  expect(all).toContain("<id:customize>");
});

it("rodar de novo não duplica nem desfaz o que a pessoa mudou", async () => {
  const fake = fakeDiscord({ channels: NEW_SERVER });
  await build(fake);
  byName(fake, "💬・geral")[0].topic = "meu texto";
  fake.db.roles.find((r) => r.name === "Steam").color = 123;
  const custom = { id: "555", title: "Minha pergunta", options: [{ title: "a", role_ids: [], channel_ids: [byName(fake, "💬・geral")[0].id] }] };
  fake.db.onboarding.prompts.push(custom);
  const count = () => [fake.db.channels, fake.db.roles, fake.db.rules, fake.db.emojis, ...Object.values(fake.db.messages)].map((x) => x.length);
  const before = count();
  fake.db.log.length = 0;

  const { warnings } = await build(fake);
  expect(warnings).toEqual([]);
  expect(count()).toEqual(before);
  expect(fake.db.log.filter((l) => l.startsWith("POST"))).toEqual([]);
  expect(byName(fake, "💬・geral")[0].topic).toBe("meu texto");
  expect(fake.db.roles.find((r) => r.name === "Steam").color).toBe(123);
  expect(fake.db.onboarding.prompts.map((p) => p.title)).toEqual([...template.ONBOARDING.map((p) => p.title), "Minha pergunta"]);
});

it("continua de onde parou se cair no meio", async () => {
  for (const stop of [6, 14, 22, 30, 38, 46]) {
    let broken = true;
    const fake = fakeDiscord({
      channels: NEW_SERVER,
      fail: ({ n, method }) => (broken && n >= stop && method === "POST" ? { status: 500, body: { message: "caiu" } } : null),
    });
    await build(fake).catch(() => {});
    broken = false;
    const { warnings } = await build(fake);
    expect(warnings).toEqual([]);
    expect(fake.db.channels.map((c) => c.name).sort()).toEqual(wanted.map((c) => c.name).sort());
    expect(new Set(fake.db.roles.map((r) => r.name)).size).toBe(fake.db.roles.length);
  }
});

it("não mexe em canais que já existiam e nunca apaga nada", async () => {
  const mine = { name: "meu-canal", type: 0, topic: "antigo" };
  const fake = fakeDiscord({ channels: [...NEW_SERVER, mine] });
  await build(fake);
  expect(byName(fake, "meu-canal")[0]).toMatchObject(mine);
  expect(fake.db.log.some((l) => l.startsWith("DELETE"))).toBe(false);
});

it("espera quando o Discord pede calma", async () => {
  let once = true;
  const fake = fakeDiscord({
    channels: NEW_SERVER,
    fail: ({ method }) => (once && method === "POST" ? ((once = false), { status: 429, body: { retry_after: 1.5 } }) : null),
  });
  const { sleep, warnings } = await build(fake);
  expect(sleep).toHaveBeenCalledWith(1500 + 250);
  expect(warnings).toEqual([]);
});

it("um extra recusado vira aviso e o resto continua", async () => {
  const fake = fakeDiscord({
    channels: NEW_SERVER,
    fail: ({ path }) => (path.includes("auto-moderation") ? { status: 403, body: { message: "Missing Permissions" } } : null),
  });
  const { warnings } = await build(fake);
  expect(warnings).toHaveLength(1);
  expect(warnings[0]).toContain("Missing Permissions");
  expect(fake.db.onboarding.enabled).toBe(true);
});

it("token recusado dá um erro claro, sem mostrar o token", async () => {
  const fake = fakeDiscord({ fail: () => ({ status: 401, body: { message: "401: Unauthorized" } }) });
  const error = await build(fake).catch((e) => e);
  expect(error.message).toMatch(/token/i);
  expect(error.message).not.toContain("segredo");
});

it("os textos seguem o jeito de escrever do Orbit", () => {
  const text = JSON.stringify([template.CATEGORIES, template.MESSAGES, template.ONBOARDING, template.AUTOMOD, template.GUILD]);
  expect(text).not.toContain("—");
});

it("reconhece os próprios canais mesmo se o Discord guardar o emoji de outro jeito", async () => {
  const fake = fakeDiscord({ channels: NEW_SERVER });
  await build(fake);
  for (const c of fake.db.channels) c.name = c.name.replaceAll("\uFE0F", "");
  await build(fake);
  expect(fake.db.channels).toHaveLength(wanted.length);
});

it("configura também um servidor que já nasceu como Comunidade", async () => {
  const fake = fakeDiscord({ channels: NEW_SERVER, features: ["COMMUNITY", "NEWS"] });
  const { ids } = await build(fake);
  expect(fake.db.guild.rules_channel_id).toBe(ids.rules);
  expect(fake.db.guild.features).toEqual(["COMMUNITY", "NEWS"]);
  expect(BigInt(fake.db.roles[0].permissions) & template.P.MENTION_EVERYONE).toBe(0n);
});

it("quem procura grupo pode ser marcado pelos outros membros", async () => {
  const fake = fakeDiscord({ channels: NEW_SERVER });
  await build(fake);
  expect(fake.db.roles.filter((r) => r.mentionable).map((r) => r.name)).toEqual(["Procurando grupo"]);
});
