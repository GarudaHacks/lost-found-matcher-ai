import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { env } from "../env";

export type TokenLogStage =
    | "stage2_extract"
    | "stage2_embed"
    | "stage3_decision"
    | "stage4_judge";

export interface TokenUsageEntry {
    stage: TokenLogStage;
    model: string;
    serviceTier: "standard" | "flex" | "batch";
    inputTokens: number;
    outputTokens: number;
    thoughtTokens?: number;
    reportId?: string;
    matchId?: string;
    note?: string;
}

const PRICING_PER_1M: Record<string, {
    standard: { in: number; out: number };
    flex: { in: number; out: number };
    batch: { in: number; out: number };
}> = {
    "gemini-3.5-flash-lite": {
        standard: { in: 0.30, out: 2.50 },
        flex: { in: 0.15, out: 1.25 },
        batch: { in: 0.15, out: 1.25 },
    },
    "gemini-4-hydrogen": {
        standard: { in: 1.50, out: 7.50 },
        flex: { in: 0.75, out: 3.75 },
        batch: { in: 0.75, out: 3.75 },
    },
    "gemini-decision-2": {
        standard: { in: 0.10, out: 0.0 },
        flex: { in: 0.10, out: 0.0 },
        batch: { in: 0.10, out: 0.0 },
    },
    "gemini-embedding-2": {
        standard: { in: 0.20, out: 0.0 },
        flex: { in: 0.20, out: 0.0 },
        batch: { in: 0.10, out: 0.0 },
    },
};

let ensuredLogDir = false;

export function estimateTokenCostUsd(entry: TokenUsageEntry): number {
    const modelRates = PRICING_PER_1M[entry.model] ?? PRICING_PER_1M["gemini-4-hydrogen"];
    const tierRates = modelRates[entry.serviceTier];
    const billableOutput = entry.outputTokens + (entry.thoughtTokens ?? 0);
    const inCost = (entry.inputTokens / 1_000_000) * tierRates.in;
    const outCost = (billableOutput / 1_000_000) * tierRates.out;
    return inCost + outCost;
}

export async function logTokenUsage(entry: TokenUsageEntry): Promise<void> {
    try {
        if (!ensuredLogDir) {
            await mkdir(dirname(env.TOKEN_USAGE_LOG_PATH), { recursive: true });
            ensuredLogDir = true;
        }

        const ts = new Date().toISOString();
        const thoughts = entry.thoughtTokens ?? 0;
        const costUsd = estimateTokenCostUsd(entry).toFixed(6);
        const parts = [
            `ts=${ts}`,
            `stage=${entry.stage}`,
            `model=${entry.model}`,
            `tier=${entry.serviceTier}`,
            `in=${entry.inputTokens}`,
            `out=${entry.outputTokens}`,
            `thought=${thoughts}`,
            `est_usd=$${costUsd}`,
        ];
        if (entry.reportId) parts.push(`report_id=${entry.reportId}`);
        if (entry.matchId) parts.push(`match_id=${entry.matchId}`);
        if (entry.note) parts.push(`note=${JSON.stringify(entry.note)}`);

        await appendFile(env.TOKEN_USAGE_LOG_PATH, `${parts.join(" | ")}\n`, "utf8");
    } catch (err) {
        console.error("TOKEN_LEDGER | Failed to append token usage log:", err);
    }
}

export async function readRecentTokenLogs(limit = 50): Promise<string[]> {
    try {
        const raw = await readFile(env.TOKEN_USAGE_LOG_PATH, "utf8");
        const lines = raw.split("\n").filter((l) => l.trim().length > 0);
        return lines.slice(-limit);
    } catch {
        return [];
    }
}
