const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (status: number) => new Response(null, { status, headers: cors });

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return reply(204);
  if (request.method !== "POST") return reply(405);
  const auth = request.headers.get("Authorization");
  if (!auth?.startsWith("Bearer ")) return reply(401);

  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return reply(503);

  try {
    // O identificador vem da sessão validada pelo Auth, nunca do corpo do pedido.
    const userResponse = await fetch(`${url}/auth/v1/user`, {
      headers: { apikey: key, Authorization: auth },
    });
    if (!userResponse.ok) return reply(userResponse.status >= 500 ? 502 : 401);
    const { id } = await userResponse.json();
    if (typeof id !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) {
      return reply(401);
    }

    const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
    const prefixes = ["png", "jpg", "jpeg", "webp", "gif"].map((ext) => `${id}/avatar.${ext}`);
    const avatars = await fetch(`${url}/storage/v1/object/avatars`, {
      method: "DELETE",
      headers,
      body: JSON.stringify({ prefixes }),
    });
    if (!avatars.ok) return reply(502);

    const deleted = await fetch(`${url}/auth/v1/admin/users/${id}`, {
      method: "DELETE",
      headers,
    });
    return reply(deleted.ok || deleted.status === 404 ? 204 : 502);
  } catch {
    return reply(502);
  }
});
