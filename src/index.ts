import { config } from "dotenv";
import { Elysia } from "elysia";
import { getIPFromHeaders } from "./modules/ip";
import cron from "@elysia/cron";
import { healthRoutes, matchesRoutes, reportsRoutes } from "./routes";
import openapi from "@elysia/openapi";
import { runMigrations } from "./modules/db";
import { ensureQdrantCollection } from "./modules/qdrant";
import { warmUpVisionModels } from "./modules/vision";

import { env } from "./modules/env";
import { runBatchPipelineCron, runQdrantKeepAliveCron } from "./modules/matcher";

let startupItemsIsStarted = false;
export async function startupItems(): Promise<void> {
  if (startupItemsIsStarted) return;
  await runMigrations();
  await ensureQdrantCollection();
  await warmUpVisionModels();
  startupItemsIsStarted = true;
}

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
    name: 'batch-pipeline-15m',
    pattern: "*/15 * * * *",
    async run() {
      await runBatchPipelineCron();
    }
  }))
  .use(cron({
    name: 'qdrant-keep-alive',
    pattern: "0 3 * * *",
    async run() {
      await runQdrantKeepAliveCron();
    }
  }))
  .use(healthRoutes)
  .use(reportsRoutes)
  .use(matchesRoutes);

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


async function start() {
  await startupItems();

  app.listen(env.API_PORT, () => {
    console.log(`🦊 | ElysiaJS - Lost & Found AI API started - Running on ${app.server?.hostname}:${app.server?.port}`);
    console.log(`🚪 | Total Endpoint(s): ${app.routes.length}`);
  })
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});