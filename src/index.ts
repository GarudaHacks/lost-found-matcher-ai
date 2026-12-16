import { config } from "dotenv";
import { Elysia } from "elysia";
import { getIPFromHeaders } from "./modules/ip";
import cron from "@elysia/cron";
import { matchesRoutes, reportsRoutes } from "./routes";
import openapi from "@elysia/openapi";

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

if (process.env.ENVIRONMENT == "development")
  app.use(openapi({
    documentation: {
      info: {
        title: "Lost & Found AI",
        description: "Lost & Found AI API",
        version: "1.0.0",
        contact: {
          name: "Hafidz Muhammad Rizky",
          url: "https://arcanius.id",
        }
      },
      tags: [
        {
          name: "Matches",
          description: "To interact with matches",
        },
        {
          name: "Reports",
          description: "To interact with reports",
        },
      ],
    },
    scalar: {
      theme: "light",
      spec: {
        layout: "stacked",
        hideModels: true,
        hideServers: true,
      },
    }
  }));

app.listen(port, () => {
  console.log(`🦊 | ElysiaJS - Lost & Found AI API started - Running on ${app.server?.hostname}:${app.server?.port}`);
  console.log(`🚪 | Total Endpoint(s): ${app.routes.length}`);
});