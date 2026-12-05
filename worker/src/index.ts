import { ensureSchema } from "./ensure-schema";
import app from "./http";

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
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
