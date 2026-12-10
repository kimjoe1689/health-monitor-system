import { ensureSchema } from "./ensure-schema";
import app from "./http";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/download/healthApp.apk") {
      return androidPackage(env);
    }
    if (request.method !== "OPTIONS") {
      try {
        await ensureSchema(env.DB);
      } catch (err) {
        console.log(JSON.stringify({ level: "error", msg: "schema guard failed", err: String(err) }));
        return new Response(JSON.stringify({ error: "schema unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json; charset=utf-8", "Retry-After": "1" },
        });
      }
    }
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;

async function androidPackage(env: Env): Promise<Response> {
  const missing = new Response(JSON.stringify({ error: "download unavailable" }), {
    status: 404,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
  if (!env.ASSETS) return missing;
  const asset = await env.ASSETS.fetch(new Request("https://assets.local/download/healthApp.apk"));
  if (asset.status === 404) return missing;
  const headers = new Headers(asset.headers);
  headers.set("Content-Type", "application/vnd.android.package-archive");
  headers.set("Content-Disposition", 'attachment; filename="healthApp.apk"');
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(asset.body, { status: asset.status, headers });
}
