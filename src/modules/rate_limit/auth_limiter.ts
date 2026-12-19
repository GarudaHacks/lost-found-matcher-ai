import { timingSafeEqual } from "node:crypto";
import { env } from "../env";
import { normalizeClientIp } from "../ip";

export interface AuthRateLimitStatus {
    blocked: boolean;
    attempts: number;
    remaining: number;
    retryAfterSeconds: number;
}

const failedAttemptsByIp = new Map<string, number[]>();
let lastPruneAt = 0;

export function safeCompareApiKey(
    provided: string | undefined,
    expected: string
): boolean {
    if (typeof provided !== "string" || provided.length === 0) {
        return false;
    }
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) {
        return false;
    }
    return timingSafeEqual(a, b);
}

function pruneExpiredTimestamps(
    timestamps: number[],
    windowStart: number
): number[] {
    let firstValidIdx = 0;
    while (
        firstValidIdx < timestamps.length &&
        timestamps[firstValidIdx]! <= windowStart
    ) {
        firstValidIdx++;
    }
    return firstValidIdx === 0 ? timestamps : timestamps.slice(firstValidIdx);
}

function maybeSweepMap(now: number, windowMs: number): void {
    if (now - lastPruneAt < 60_000 && failedAttemptsByIp.size < 2000) {
        return;
    }
    lastPruneAt = now;
    const windowStart = now - windowMs;
    for (const [ip, list] of failedAttemptsByIp.entries()) {
        const active = pruneExpiredTimestamps(list, windowStart);
        if (active.length === 0) {
            failedAttemptsByIp.delete(ip);
        } else {
            failedAttemptsByIp.set(ip, active);
        }
    }
}

function buildStatus(
    active: number[],
    now: number,
    maxAttempts: number,
    windowMs: number
): AuthRateLimitStatus {
    const attempts = active.length;
    const blocked = attempts >= maxAttempts;
    const remaining = Math.max(0, maxAttempts - attempts);
    let retryAfterSeconds = 0;
    if (blocked && active[0] !== undefined) {
        retryAfterSeconds = Math.max(
            1,
            Math.ceil((active[0] + windowMs - now) / 1000)
        );
    }
    return { blocked, attempts, remaining, retryAfterSeconds };
}

export function checkAuthRateLimit(
    rawIp: string | null | undefined,
    now = Date.now()
): AuthRateLimitStatus {
    const ip = normalizeClientIp(rawIp);
    const maxAttempts = env.AUTH_MAX_FAILED_PER_HOUR;
    const windowMs = env.AUTH_RATE_LIMIT_WINDOW_MS;

    maybeSweepMap(now, windowMs);

    const existing = failedAttemptsByIp.get(ip);
    if (!existing || existing.length === 0) {
        return {
            blocked: false,
            attempts: 0,
            remaining: maxAttempts,
            retryAfterSeconds: 0,
        };
    }

    const active = pruneExpiredTimestamps(existing, now - windowMs);
    if (active.length === 0) {
        failedAttemptsByIp.delete(ip);
    } else {
        failedAttemptsByIp.set(ip, active);
    }

    return buildStatus(active, now, maxAttempts, windowMs);
}

export function recordFailedAuthAttempt(
    rawIp: string | null | undefined,
    now = Date.now()
): AuthRateLimitStatus {
    const ip = normalizeClientIp(rawIp);
    const maxAttempts = env.AUTH_MAX_FAILED_PER_HOUR;
    const windowMs = env.AUTH_RATE_LIMIT_WINDOW_MS;

    maybeSweepMap(now, windowMs);

    const existing = failedAttemptsByIp.get(ip) ?? [];
    const active = pruneExpiredTimestamps(existing, now - windowMs);
    active.push(now);
    failedAttemptsByIp.set(ip, active);

    return buildStatus(active, now, maxAttempts, windowMs);
}

export function clearAuthRateLimit(rawIp?: string): void {
    if (rawIp === undefined) {
        failedAttemptsByIp.clear();
        return;
    }
    failedAttemptsByIp.delete(normalizeClientIp(rawIp));
}
