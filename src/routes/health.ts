import Elysia from "elysia";
import { checkDbHealth } from "../modules/db";
import { pingQdrantKeepAlive } from "../modules/qdrant";
import { checkR2Health } from "../modules/r2";
import { getVisionHealth } from "../modules/vision";
import { identityMacro } from "../middleware";

export const healthRoutes = new Elysia({ prefix: "/health" }).use(identityMacro);
healthRoutes.get("/", async ({ status }) => {
    const [dbHealth, qdrantHealth, r2Health] = await Promise.all([
        checkDbHealth(),
        pingQdrantKeepAlive(),
        checkR2Health(),
    ]);
    const visionHealth = getVisionHealth();

    const allOk = dbHealth.ok && qdrantHealth.ok && r2Health.ok && visionHealth.ok;

    return status(allOk ? 200 : 503, {
        status: allOk ? "ok" : "degraded",
        postgres: dbHealth,
        qdrant: qdrantHealth,
        r2: r2Health,
        vision: visionHealth,
        timestamp: new Date().toISOString(),
    });
}, {
    auth: true,
    detail: {
        tags: ["Health"],
        description: "Check PostgreSQL, Qdrant Cloud, Cloudflare R2, and local ONNX readiness.",
    },
});
