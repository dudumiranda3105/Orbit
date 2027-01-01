// Discord falso para os testes: guarda tudo em memória e recusa o que a API real
// recusa segundo a documentação (limites, Comunidade, onboarding).
const VIEW = 1n << 10n;
const SEND = 1n << 11n;

export function fakeDiscord({ features = [], channels = [], fail } = {}) {
  let next = 1000;
  const id = () => String(next++);
  const db = {
    guild: { id: "1", name: "Orbit", owner_id: "42", icon: null, features: [...features], verification_level: 0, explicit_content_filter: 0 },
    roles: [
      { id: "1", name: "@everyone", permissions: String(VIEW | SEND | (1n << 17n)) },
      { id: "9", name: "Orbit", permissions: "8", managed: true },
    ],
    channels: channels.map((c) => ({ id: id(), permission_overwrites: [], ...c })),
    messages: {},
    rules: [],
    emojis: [],
    onboarding: { enabled: false, prompts: [], default_channel_ids: [] },
    memberRoles: [],
    log: [],
  };
  const bad = (message, status = 400) => {
    throw Object.assign(new Error(message), { status });
  };
  const everyone = (c, perm) => {
    const o = c.permission_overwrites?.find((x) => x.id === "1");
    return !(BigInt(o?.deny ?? 0) & perm);
  };
  const checkChannel = (b) => {
    if (b.name !== undefined && (!b.name || b.name.length > 100)) bad("nome do canal");
    if ([0, 5, 15].includes(b.type) && /[\sA-Z]/.test(b.name)) bad(`o Discord mudaria o nome: ${b.name}`);
    if ([5, 15].includes(b.type) && !db.guild.features.includes("COMMUNITY")) bad("tipo de canal exige Comunidade");
    if ((b.topic?.length ?? 0) > (b.type === 15 ? 4096 : 1024)) bad("tópico longo");
    if (b.parent_id && db.channels.find((c) => c.id === b.parent_id)?.type !== 4) bad("categoria não existe");
    for (const t of b.available_tags ?? []) if (!t.name || t.name.length > 20) bad(`etiqueta: ${t.name}`);
    for (const o of b.permission_overwrites ?? []) if (!db.roles.some((r) => r.id === o.id)) bad("cargo não existe");
  };
  const checkEmbeds = (embeds) => {
    let total = 0;
    for (const e of embeds) {
      if ((e.title?.length ?? 0) > 256 || (e.description?.length ?? 0) > 4096 || (e.fields?.length ?? 0) > 25) bad("embed");
      total += (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0);
      for (const f of e.fields ?? []) {
        if (!f.name || !f.value || f.name.length > 256 || f.value.length > 1024) bad(`campo: ${f.name}`);
        total += f.name.length + f.value.length;
      }
    }
    if (total > 6000) bad("embed grande demais");
  };

  const routes = [
    ["GET", /^\/guilds\/1$/, () => db.guild],
    ["PATCH", /^\/guilds\/1$/, (_, b) => {
      if (b.features?.includes("COMMUNITY") && !db.guild.features.includes("COMMUNITY")) {
        const has = (x) => db.channels.some((c) => c.id === x);
        if (!has(b.rules_channel_id) || !has(b.public_updates_channel_id)) bad("Comunidade sem canais");
        if (b.verification_level < 1 || b.explicit_content_filter !== 2) bad("Comunidade sem proteção");
      }
      if ((b.description?.length ?? 0) > 120) bad("descrição longa");
      return Object.assign(db.guild, b);
    }],
    ["GET", /^\/guilds\/1\/roles$/, () => db.roles],
    ["POST", /^\/guilds\/1\/roles$/, (_, b) => (db.roles.push({ id: id(), ...b }), db.roles.at(-1))],
    ["PATCH", /^\/guilds\/1\/roles\/(\d+)$/, ([r], b) => Object.assign(db.roles.find((x) => x.id === r), b)],
    ["GET", /^\/guilds\/1\/channels$/, () => db.channels],
    ["POST", /^\/guilds\/1\/channels$/, (_, b) => (checkChannel(b), db.channels.push({ id: id(), ...b }), db.channels.at(-1))],
    ["PATCH", /^\/guilds\/1\/channels$/, (_, b) => b.forEach((p) => (db.channels.find((c) => c.id === p.id).position = p.position))],
    ["PATCH", /^\/channels\/(\d+)$/, ([c], b) => {
      const ch = db.channels.find((x) => x.id === c);
      checkChannel({ ...ch, ...b });
      return Object.assign(ch, b);
    }],
    ["GET", /^\/channels\/(\d+)\/messages$/, ([c]) => db.messages[c] ?? []],
    ["POST", /^\/channels\/(\d+)\/messages$/, ([c], b) => {
      checkEmbeds(b.embeds);
      const m = { id: id(), author: { id: "7" }, ...b };
      (db.messages[c] ??= []).unshift(m);
      return m;
    }],
    ["PATCH", /^\/channels\/(\d+)\/messages\/(\d+)$/, ([c, m], b) => (checkEmbeds(b.embeds), Object.assign(db.messages[c].find((x) => x.id === m), b))],
    ["GET", /^\/guilds\/1\/auto-moderation\/rules$/, () => db.rules],
    ["POST", /^\/guilds\/1\/auto-moderation\/rules$/, (_, b) => {
      if (b.trigger_type !== 1 && db.rules.some((r) => r.trigger_type === b.trigger_type)) bad("só uma regra deste tipo");
      for (const a of b.actions) if ((a.metadata?.custom_message?.length ?? 0) > 150) bad("mensagem longa");
      db.rules.push({ id: id(), ...b });
      return db.rules.at(-1);
    }],
    ["GET", /^\/guilds\/1\/emojis$/, () => db.emojis],
    ["POST", /^\/guilds\/1\/emojis$/, (_, b) => (db.emojis.push({ id: id(), ...b }), db.emojis.at(-1))],
    ["GET", /^\/guilds\/1\/onboarding$/, () => db.onboarding],
    ["PUT", /^\/guilds\/1\/onboarding$/, (_, b) => {
      const open = b.default_channel_ids.map((c) => db.channels.find((x) => x.id === c));
      if (open.some((c) => !c || !everyone(c, VIEW))) bad("canal padrão escondido");
      if (b.enabled && (open.length < 7 || open.filter((c) => everyone(c, SEND)).length < 5)) bad("poucos canais padrão");
      for (const p of b.prompts) {
        if (!/^\d+$/.test(p.id ?? "") || !p.title || !p.options.length) bad("pergunta incompleta");
        for (const o of p.options) {
          if (!o.title || !(o.role_ids.length + o.channel_ids.length)) bad(`opção vazia: ${o.title}`);
          if (o.role_ids.some((r) => !db.roles.some((x) => x.id === r))) bad("cargo da opção");
        }
      }
      return (db.onboarding = structuredClone(b));
    }],
    ["PUT", /^\/guilds\/1\/members\/(\d+)\/roles\/(\d+)$/, ([m, r]) => void db.memberRoles.push([m, r])],
  ];

  const fetch = async (url, init = {}) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    const method = init.method ?? "GET";
    let body = init.body;
    if (body instanceof FormData) body = JSON.parse(body.get("payload_json"));
    else if (body) body = JSON.parse(body);
    db.log.push(`${method} ${path}`);
    const forced = fail?.({ method, path, body, n: db.log.length });
    if (forced) return new Response(JSON.stringify(forced.body ?? {}), { status: forced.status });
    for (const [m, re, run] of routes) {
      const hit = method === m && path.match(re);
      if (!hit) continue;
      try {
        const out = run(hit.slice(1), body);
        return out === undefined ? new Response(null, { status: 204 }) : new Response(JSON.stringify(out), { status: 200 });
      } catch (e) {
        if (!e.status) throw e;
        return new Response(JSON.stringify({ message: e.message }), { status: e.status });
      }
    }
    return new Response(JSON.stringify({ message: `rota desconhecida ${method} ${path}` }), { status: 404 });
  };
  return { db, fetch };
}
