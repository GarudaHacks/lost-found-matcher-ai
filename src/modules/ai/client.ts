import { GoogleGenAI } from "@google/genai";
import { env } from "../env";

export const aiV1 = new GoogleGenAI({
    vertexai: true,
    project: "garuda-hacks-6-0",
    location: "global",
    httpOptions: {
        timeout: 900_000,
    },
});

export const aiBeta = new GoogleGenAI({
    vertexai: true,
    project: "garuda-hacks-6-0",
    location: "global",
    apiVersion: "v1beta1",
    httpOptions: {
        timeout: 120_000,
    },
});

export interface ImageInputItem {
    buffer: Buffer;
    mimeType: string;
    label?: string;
    role?: "OVERVIEW" | "DETAIL" | "AUTO";
}

export async function withFlexRetry<T>(
    fn: () => Promise<T>,
    opts: { maxRetries?: number; baseDelayMs?: number; label?: string } = {}
): Promise<T> {
    const maxRetries = opts.maxRetries ?? 2;
    const baseDelayMs = opts.baseDelayMs ?? 1500;
    const label = opts.label ?? "gemini";

    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await fn();
        } catch (err) {
            lastError = err;
            const msg = err instanceof Error ? err.message : String(err);
            const anyErr = err as { status?: number; statusCode?: number };
            const statusCode = anyErr?.statusCode ?? anyErr?.status;
            const isRetryable =
                statusCode === 429 ||
                statusCode === 503 ||
                statusCode === 504 ||
                msg.includes("429") ||
                msg.includes("503") ||
                msg.includes("high demand") ||
                msg.includes("service_unavailable") ||
                msg.includes("UNAVAILABLE") ||
                msg.includes("RESOURCE_EXHAUSTED") ||
                msg.includes("timeout") ||
                msg.includes("ECONNRESET");

            if (!isRetryable || attempt === maxRetries) {
                throw err;
            }

            const jitter = Math.floor(Math.random() * 400);
            const delay = baseDelayMs * Math.pow(2, attempt) + jitter;
            console.warn(
                `modules/ai | [${label}] transient error (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delay}ms: ${msg}`
            );
            await new Promise((r) => setTimeout(r, delay));
        }
    }

    throw lastError;
}

export function parseStructuredJson<T>(raw: string | null | undefined, context: string): T {
    if (!raw || !raw.trim()) {
        throw new Error(`Empty JSON response from ${context}`);
    }
    const cleaned = raw
        .trim()
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```$/i, "")
        .trim();
    return JSON.parse(cleaned) as T;
}
