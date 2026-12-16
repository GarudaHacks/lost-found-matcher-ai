import { config } from "dotenv";
import { Elysia } from "elysia";
import { getIPFromHeaders } from "./modules/ip";
import cron from "@elysia/cron";
import { matchesRoutes, reportsRoutes } from "./routes";

config({ path: "secret/.env" });

const port = process.env.API_PORT;
if (!port) {
  throw new Error("API_PORT is not defined :c");
}

// TODO: qdrant check

const app = new Elysia({ prefix: "/api" })
  .state("ip", "")
  .onBeforeHandle(async ({ request, cookie: { api_key }, headers, store: { ip }, set }) => {
    try {
      ip = await getIPFromHeaders(request.headers) ?? "";
    } catch {
      // ip extraction failure should never block a request >.<
    }
  })
  .use(cron({
    name: 'cron-i-stole-from-sideprojects',
    pattern: '0 */15 * * *',
    async run() {

    }
  }))
  .use(matchesRoutes)
  .use(reportsRoutes);

app.listen(port, () => {
  console.log(`🦊 | ElysiaJS - Lost & Found AI API started - Running on ${app.server?.hostname}:${app.server?.port}`);
  console.log(`🚪 | Total Endpoint(s): ${app.routes.length}`);
});