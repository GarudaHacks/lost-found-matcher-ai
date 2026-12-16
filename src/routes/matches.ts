import Elysia from "elysia";
import { identityMacro } from "../middleware";

export const matchesRoutes = new Elysia({ prefix: "/matches" }).use(identityMacro);

matchesRoutes.get("/", async ({ query, status }) => {
    return status(200, {
        message: "matches"
    });
}, {
    auth: true,
    detail: {
        tags: ["Matches"],
        description: "Get list of matches."
    }
});