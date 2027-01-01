// Monta o servidor descrito em server.mjs. Pode rodar mais de uma vez: cria o que
// falta, atualiza os próprios textos e nunca apaga nada.
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { AUTOMOD, ACCENT, CATEGORIES, GUILD, MESSAGES, ONBOARDING, P, ROLES, TYPE } from "./server.mjs";

const API = "https://discord.com/api/v10";
const LOCKED_WRITE =
  P.SEND_MESSAGES | P.CREATE_PUBLIC_THREADS | P.CREATE_PRIVATE_THREADS | P.SEND_MESSAGES_IN_THREADS;

export class DiscordError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function createApi({ token, fetch = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  return async function api(method, path, body, files = []) {
    for (let attempt = 1; ; attempt++) {
      const headers = { Authorization: `Bot ${token}`, "User-Agent": "DiscordBot (https://discord.com, 1.0)" };
      let payload;
      if (files.length) {
        payload = new FormData();
        payload.set("payload_json", JSON.stringify(body));
        files.forEach((f, i) => payload.set(`files[${i}]`, new Blob([f.data], { type: "image/png" }), f.name));
      } else if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        payload = JSON.stringify(body);
      }
      let res;
      try {
        res = await fetch(API + path, { method, headers, body: payload, signal: AbortSignal.timeout(30_000) });
      } catch {
        throw new DiscordError("Não consegui falar com o Discord. Confira sua internet e rode de novo.", 0);
      }
      if (res.status === 204) return null;
      const data = await res.json().catch(() => ({}));
      if (res.ok) return data;
      if (res.status === 429 && attempt <= 8) {
        await sleep(Math.ceil((data.retry_after ?? 1) * 1000) + 250);
        continue;
      }
      // Repetir um POST que deu 5xx poderia criar em dobro; rodar de novo é seguro.
      if (res.status >= 500 && method !== "POST" && attempt <= 3) {
        await sleep(1000 * attempt);
        continue;
      }
      if (res.status === 401) throw new DiscordError("O Discord recusou o token. Gere outro no portal e cole de novo.", 401);
      const detail = data.errors ? ` ${JSON.stringify(data.errors)}` : "";
      throw new DiscordError(`${data.message ?? "erro do Discord"} (${res.status} em ${method} ${path.replace(/\d{5,}/g, "…")})${detail}`, res.status);
    }
  };
}

/** O Discord pode guardar o emoji sem o seletor de variação (U+FE0F). */
const sameName = (a, b) => a.replaceAll("\uFE0F", "") === b.replaceAll("\uFE0F", "");
const local = (path) => new URL(path, import.meta.url);
const dataUri = async (path) => `data:image/png;base64,${(await readFile(local(path))).toString("base64")}`;
/** O Discord exige um id nas perguntas novas, no formato dele (baseado na data). */
const snowflake = (n) => String((BigInt(Date.now() - 1420070400000) << 22n) + BigInt(n));

function overwrites(access, roles, everyoneId) {
  const rule = (id, allow, deny = 0n) => ({ id, type: 0, allow: String(allow), deny: String(deny) });
  const staff = rule(roles.staff, P.VIEW_CHANNEL | P.SEND_MESSAGES | P.CONNECT);
  switch (access) {
    case "read":
      return [rule(everyoneId, 0n, LOCKED_WRITE), staff];
    case "beta":
      return [rule(everyoneId, 0n, P.VIEW_CHANNEL), rule(roles.tester, P.VIEW_CHANNEL), staff];
    case "beta-read":
      return [rule(everyoneId, 0n, P.VIEW_CHANNEL | LOCKED_WRITE), rule(roles.tester, P.VIEW_CHANNEL), staff];
    case "staff":
      return [rule(everyoneId, 0n, P.VIEW_CHANNEL), staff];
    default:
      return [];
  }
}

export async function buildServer(api, { guildId, botId, log = console.log }) {
  const g = `/guilds/${guildId}`;
  const warnings = [];
  const optional = async (what, run) => {
    try {
      await run();
    } catch (e) {
      if (!(e instanceof DiscordError) || e.status === 401) throw e;
      warnings.push(`${what}: ${e.message}`);
    }
  };

  const guild = await api("GET", g);

  log("Cargos");
  const existingRoles = await api("GET", `${g}/roles`);
  const everyone = existingRoles.find((r) => r.id === guildId);
  const roles = {};
  // Cada cargo novo entra embaixo dos outros, então criar de cima para baixo já deixa na ordem.
  for (const r of ROLES) {
    const found = existingRoles.find((x) => x.name === r.name && !x.managed);
    roles[r.key] = (
      found ??
      (await api("POST", `${g}/roles`, {
        name: r.name,
        color: r.color,
        hoist: r.hoist ?? false,
        mentionable: r.mentionable ?? false,
        permissions: String(r.permissions ?? 0n),
      }))
    ).id;
  }

  log("Canais");
  const channels = await api("GET", `${g}/channels`);
  const ids = {};
  const order = [];
  const created = new Set();
  const ensure = async (item, type, parentId) => {
    let channel = channels.find((c) => sameName(c.name, item.name));
    if (!channel) {
      const body = { name: item.name, permission_overwrites: overwrites(item.access, roles, guildId) };
      if (parentId) body.parent_id = parentId;
      if (item.topic) body.topic = item.topic;
      if (item.limit) body.user_limit = item.limit;
      if (item.reaction) body.default_reaction_emoji = { emoji_id: null, emoji_name: item.reaction };
      if (item.tags)
        body.available_tags = item.tags.map(([name, emoji, moderated = false]) => ({ name, moderated, emoji_id: null, emoji_name: emoji }));
      const spare = channels.find((c) => c.type === type && item.adopt?.includes(c.name));
      channel = spare ? await api("PATCH", `/channels/${spare.id}`, body) : await api("POST", `${g}/channels`, { ...body, type });
      if (spare) spare.name = item.name;
      created.add(item.key);
    }
    ids[item.key] = channel.id;
  };
  const needsCommunity = (c) => c.type === "announcement" || c.type === "forum";
  for (const category of CATEGORIES) {
    await ensure(category, TYPE.category);
    for (const c of category.channels)
      if (!needsCommunity(c)) await ensure(c, TYPE[c.type ?? "text"], ids[category.key]);
  }

  // Só na primeira montagem: depois disso, a configuração é de quem cuida do servidor.
  if (!guild.features.includes("COMMUNITY") || created.has("rules")) {
    log("Modo Comunidade");
    await api("PATCH", `${g}/roles/${guildId}`, { permissions: String(BigInt(everyone.permissions) & ~P.MENTION_EVERYONE) });
    await api("PATCH", g, {
      features: [...new Set([...guild.features, "COMMUNITY"])],
      rules_channel_id: ids.rules,
      public_updates_channel_id: ids.alerts,
      safety_alerts_channel_id: ids.alerts,
      system_channel_id: ids.general,
      afk_channel_id: ids.afk,
      afk_timeout: 900,
      verification_level: Math.max(guild.verification_level ?? 0, 1),
      explicit_content_filter: 2,
      default_message_notifications: 1,
      preferred_locale: "pt-BR",
      description: GUILD.description,
    });
  }
  for (const category of CATEGORIES)
    for (const c of category.channels) if (needsCommunity(c)) await ensure(c, TYPE[c.type], ids[category.key]);

  for (const category of CATEGORIES) order.push(category.key, ...category.channels.map((c) => c.key));
  if (created.size)
    await optional("Ordem dos canais", () => api("PATCH", `${g}/channels`, order.map((key, position) => ({ id: ids[key], position }))));

  log("Ícone e emoji");
  if (!guild.icon) await optional("Ícone do servidor", async () => api("PATCH", g, { icon: await dataUri(GUILD.icon) }));
  await optional("Emoji", async () => {
    const emojis = await api("GET", `${g}/emojis`);
    if (!emojis.some((e) => e.name === GUILD.emoji.name))
      await api("POST", `${g}/emojis`, { name: GUILD.emoji.name, image: await dataUri(GUILD.emoji.file), roles: [] });
  });

  log("Proteção automática");
  await optional("Proteção automática", async () => {
    const rules = await api("GET", `${g}/auto-moderation/rules`);
    for (const r of AUTOMOD) {
      // Fora as listas de palavras, o Discord só aceita uma regra de cada tipo.
      if (rules.some((x) => (r.trigger_type === 1 ? x.name === r.name : x.trigger_type === r.trigger_type))) continue;
      await api("POST", `${g}/auto-moderation/rules`, {
        name: r.name,
        event_type: 1,
        trigger_type: r.trigger_type,
        trigger_metadata: r.trigger_metadata,
        actions: [
          { type: 1, metadata: { custom_message: r.message } },
          { type: 2, metadata: { channel_id: ids.alerts } },
        ],
        enabled: true,
        exempt_roles: [roles.founder, roles.staff],
      });
    }
  });

  log("Perguntas de entrada");
  let onboarding = false;
  await optional("Perguntas de entrada", async () => {
    const current = await api("GET", `${g}/onboarding`);
    const missing = ONBOARDING.filter((p) => !current.prompts.some((x) => x.title === p.title));
    if (missing.length || !current.enabled) {
      const open = CATEGORIES.flatMap((c) => c.channels).filter((c) => c.type !== "voice" && (!c.access || c.access === "read"));
      await api("PUT", `${g}/onboarding`, {
        enabled: true,
        mode: 0,
        default_channel_ids: [...new Set([...current.default_channel_ids, ...open.map((c) => ids[c.key])])],
        prompts: [
          ...current.prompts.map((p) => ({
            ...p,
            options: p.options.map(({ emoji, ...o }) => ({ emoji_id: emoji?.id, emoji_name: emoji?.name, emoji_animated: emoji?.animated, ...o })),
          })),
          ...missing.map((p, i) => ({
            id: snowflake(i),
            type: 0,
            title: p.title,
            single_select: false,
            required: false,
            in_onboarding: true,
            options: p.options.map((o) => ({
              title: o.title,
              description: o.description ?? null,
              emoji_name: o.emoji,
              role_ids: [roles[o.role]],
              channel_ids: [],
            })),
          })),
        ],
      });
    }
    onboarding = true;
  });

  log("Textos");
  const fill = (text) =>
    text
      .replace(/\{#(\w+)\}/g, (_, key) => `<#${ids[key]}>`)
      .replace(/\{@(\w+)\}/g, (_, key) => `<@&${roles[key]}>`)
      .replaceAll("{personalizar}", onboarding ? "<id:customize>" : "**Canais e cargos**");
  for (const m of MESSAGES) {
    const embeds = m.embeds.map((e) => ({
      ...e,
      color: ACCENT,
      ...(e.description && { description: fill(e.description) }),
      fields: e.fields.map((f) => ({ name: f.name, value: fill(f.value) })),
    }));
    const files = [];
    const body = { embeds, allowed_mentions: { parse: [] } };
    if (m.file) {
      const name = basename(m.file);
      files.push({ name, data: await readFile(local(m.file)) });
      embeds[0].image = { url: `attachment://${name}` };
      body.attachments = [{ id: 0, filename: name }];
    }
    const path = `/channels/${ids[m.channel]}/messages`;
    const mine = (await api("GET", `${path}?limit=50`)).find((x) => x.author.id === botId);
    await (mine ? api("PATCH", `${path}/${mine.id}`, body, files) : api("POST", path, body, files));
  }

  await optional("Seu cargo de Fundador", () => api("PUT", `${g}/members/${guild.owner_id}/roles/${roles.founder}`));
  return { warnings, ids, roles };
}
