import Elysia from "elysia";
import { identityMacro } from "../middleware";

export const reportsRoutes = new Elysia({ prefix: "/reports" }).use(identityMacro);

reportsRoutes.get("/", async ({ query, status }) => {
    return status(200, {
        message: "reports"
    });
}, {
    auth: true,
    detail: {
        tags: ["Reports"],
        description: "Get list of reports."
    }
});