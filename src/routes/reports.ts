import Elysia from "elysia";
import { identityMacro } from "../middleware";

export const reportsRoutes = new Elysia({ prefix: "/matches" }).use(identityMacro);

reportsRoutes.get("/", async ({ query, status }) => {
    return status(200, {
        message: "reports"
    });
}, {
    auth: true
});