import os from "node:os";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import * as ort from "onnxruntime-node";
import { env } from "../env";

export type VisionModelKey = "rmbg" | "dinov2" | "siglip2Vision" | "siglip2Text";

const MODEL_PATHS: Record<VisionModelKey, string> = {
    rmbg: join(env.LOCAL_MODELS_DIR, "rmbg-1.4", "model_quantized.onnx"),
    dinov2: join(env.LOCAL_MODELS_DIR, "dinov2-base-onnx", "model_quantized.onnx"),
    siglip2Vision: join(env.LOCAL_MODELS_DIR, "siglip2-onnx", "vision_model.onnx"),
    siglip2Text: join(env.LOCAL_MODELS_DIR, "siglip2-onnx", "text_model.onnx"),
};

const sessionCache = new Map<VisionModelKey, Promise<ort.InferenceSession>>();

class InferenceQueue {
    private active = 0;
    private waiters: Array<() => void> = [];

    constructor(private readonly maxConcurrent: number) { }

    async run<T>(task: () => Promise<T>): Promise<T> {
        if (this.active >= this.maxConcurrent) {
            await new Promise<void>((res) => this.waiters.push(res));
        }
        this.active++;
        try {
            return await task();
        } finally {
            this.active--;
            const next = this.waiters.shift();
            if (next) next();
        }
    }
}

export const inferenceQueue = new InferenceQueue(2);

function resolveExecutionProviders(): string[] {
    const mode = env.ONNX_EXECUTION_PROVIDER;
    if (mode === "cuda") return ["cuda", "cpu"];
    if (mode === "coreml") return ["coreml", "cpu"];
    return ["cpu"];
}

function buildSessionOptions(executionProviders: string[]): ort.InferenceSession.SessionOptions {
    const cpuCount = os.cpus().length || 4;
    const intraThreads = Math.max(1, Math.min(8, Math.floor(cpuCount / 2) || 2));
    return {
        executionProviders,
        graphOptimizationLevel: "all",
        intraOpNumThreads: intraThreads,
        interOpNumThreads: 1,
        enableMemPattern: true,
        enableCpuMemArena: true,
    };
}

export async function getOnnxSession(key: VisionModelKey): Promise<ort.InferenceSession> {
    const existing = sessionCache.get(key);
    if (existing) return existing;

    const loader = (async () => {
        const modelPath = resolve(MODEL_PATHS[key]);
        if (!existsSync(modelPath)) {
            throw new Error(`Missing ONNX model file: ${modelPath}`);
        }

        const providers = resolveExecutionProviders();
        try {
            const session = await ort.InferenceSession.create(
                modelPath,
                buildSessionOptions(providers)
            );
            console.log(`🧠 | Loaded ONNX model "${key}" (providers: ${providers.join(",")})`);
            return session;
        } catch (err) {
            if (providers[0] !== "cpu") {
                console.warn(
                    `module/vision | "${providers[0]}" failed for "${key}", falling back to CPU:`,
                    err instanceof Error ? err.message : String(err)
                );
                const cpuSession = await ort.InferenceSession.create(
                    modelPath,
                    buildSessionOptions(["cpu"])
                );
                console.log(`🧠 | Loaded ONNX model "${key}" (providers: cpu)`);
                return cpuSession;
            }
            throw err;
        }
    })();

    sessionCache.set(key, loader);
    return loader;
}
export async function warmUpVisionModels(): Promise<void> {
    console.log("🧠 | Loading the models in the memory!");
    await Promise.all([
        getOnnxSession("rmbg"),
        getOnnxSession("dinov2"),
        getOnnxSession("siglip2Vision"),
        getOnnxSession("siglip2Text"),
    ]);
    console.log("✅ | All 4 local ONNX models ready!");
}

export function getVisionHealth(): {
    ok: boolean;
    executionMode: string;
    models: Record<VisionModelKey, { exists: boolean; loaded: boolean }>;
} {
    const keys: VisionModelKey[] = ["rmbg", "dinov2", "siglip2Vision", "siglip2Text"];
    const models = {} as Record<VisionModelKey, { exists: boolean; loaded: boolean }>;
    let allOk = true;

    for (const k of keys) {
        const exists = existsSync(resolve(MODEL_PATHS[k]));
        const loaded = sessionCache.has(k);
        if (!exists) allOk = false;
        models[k] = { exists, loaded };
    }

    return {
        ok: allOk,
        executionMode: env.ONNX_EXECUTION_PROVIDER,
        models,
    };
}
