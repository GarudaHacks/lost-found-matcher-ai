import { Elysia } from "elysia";
import { AuthHeaderSchema } from "../models/auth_schema";
import { env } from "../modules/env";
import { getIPFromHeaders, normalizeClientIp } from "../modules/ip";
import {
    checkAuthRateLimit,
    recordFailedAuthAttempt,
    safeCompareApiKey,
} from "../modules/rate_limit";

export const identityMacro = new Elysia({ name: "identity-macro" })
    .state("ip", "")
    .onBeforeHandle(async ({ request, headers, store }) => {
        store.ip = normalizeClientIp(await getIPFromHeaders(request.headers));
    })
    .macro({
        auth: {
            headers: AuthHeaderSchema,
            async resolve({ headers, request, server, set, status, store }) {
                let rawIp: string | null = null;
                try {
                    rawIp = await getIPFromHeaders(request.headers);
                } catch {
                    rawIp = null;
                }
                if (!rawIp) {
                    rawIp = server?.requestIP(request)?.address ?? store.ip ?? "unknown";
                }
                const clientIp = normalizeClientIp(rawIp);

                const currentLimit = checkAuthRateLimit(clientIp);
                if (currentLimit.blocked) {
                    set.headers["retry-after"] = String(currentLimit.retryAfterSeconds);
                    return status(429, {
                        message: "Too many failed API key attempts. Please try again later.",
                        retry_after_seconds: currentLimit.retryAfterSeconds,
                    });
                }

                const { api_key } = headers;
                if (safeCompareApiKey(api_key, env.OVERRIDE_API_KEY)) {
                    console.log("Override API Key Verified~ ip : ", clientIp);
                    return;
                }

                const updated = recordFailedAuthAttempt(clientIp);
                if (updated.blocked) {
                    set.headers["retry-after"] = String(updated.retryAfterSeconds);
                    console.warn(
                        `WARN | IP ${clientIp} hit ${updated.attempts} wrong API key attempts/hr -> blocked for ${updated.retryAfterSeconds}s`
                    );
                    return status(429, {
                        message: "Too many failed API key attempts. Please try again later.",
                        retry_after_seconds: updated.retryAfterSeconds,
                    });
                }
                return status(401, {
                    message: "Unauthorized",
                    remaining_attempts: updated.remaining,
                });
            },
        },
    });
