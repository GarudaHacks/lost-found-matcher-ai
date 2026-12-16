import { Elysia } from "elysia";
import { getIPFromHeaders } from "../modules/ip";
import { AuthHeaderSchema } from "../models/auth_schema";
import { env } from "../modules/env";

export const identityMacro = new Elysia()
    .state("ip", "")
    .onBeforeHandle(async ({ request, headers, store: { ip }, set }) => {
        ip = await getIPFromHeaders(request.headers) ?? "";
    })
    .macro({
        auth: {
            schema: { AuthHeaderSchema },
            async resolve({ headers, status, store: { ip } }) {
                const { api_key } = headers;
                if (api_key == env.OVERRIDE_API_KEY) {
                    console.log("Override API Key Verified~ ip : ", ip);
                    return;
                } else {
                    return status(401, { message: "Unauthorized" });
                }
            }
        }
    })
