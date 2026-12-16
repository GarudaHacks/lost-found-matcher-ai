import { resolve } from "node:path";
import { AutoTokenizer, env as hfEnv } from "@huggingface/transformers";
import * as ort from "onnxruntime-node";
import { env } from "../env";
import { getOnnxSession, inferenceQueue } from "./onnx";
import { imageToCHWTensor, l2Normalize } from "./preprocess";

const SIGLIP_SIZE = 224;
const SIGLIP_MAX_LENGTH = 64;

let tokenizerPromise: Promise<any> | null = null;

async function getSiglip2Tokenizer(): Promise<any> {
    if (!tokenizerPromise) {
        tokenizerPromise = (async () => {
            hfEnv.allowRemoteModels = false;
            hfEnv.allowLocalModels = true;
            const tokenizerDir = resolve(env.LOCAL_MODELS_DIR, "siglip2-onnx", "tokenizer");
            return await AutoTokenizer.from_pretrained(tokenizerDir, {
                local_files_only: true,
            });
        })();
    }
    return tokenizerPromise;
}

// extract 768-d l2-normalized siglip2 vision embedding (lighting-invariant + cross-modal aligned).
export async function embedImageSiglip2(embeddingViewBuffer: Buffer): Promise<number[]> {
    const tensorData = await imageToCHWTensor(
        embeddingViewBuffer,
        SIGLIP_SIZE,
        [0.5, 0.5, 0.5],
        [0.5, 0.5, 0.5],
        "contain"
    );

    const poolerOutput = await inferenceQueue.run(async () => {
        const session = await getOnnxSession("siglip2Vision");
        const inputName = session.inputNames[0] ?? "pixel_values";
        const outputName = session.outputNames.includes("pooler_output")
            ? "pooler_output"
            : session.outputNames[1] ?? session.outputNames[0]!;
        const inputTensor = new ort.Tensor("float32", tensorData, [1, 3, SIGLIP_SIZE, SIGLIP_SIZE]);
        const results = await session.run({ [inputName]: inputTensor });
        return results[outputName]!;
    });

    return l2Normalize(poolerOutput.data as Float32Array);
}

// text embedding for text-only & hybrid search
export async function embedTextSiglip2(text: string): Promise<number[]> {
    const tokenizer = await getSiglip2Tokenizer();
    // siglip2 is trained on lowercase, so we convert the text to lowercase.
    const normalizedText = text.trim().toLowerCase();
    const encoded = await tokenizer(normalizedText, {
        padding: "max_length",
        truncation: true,
        max_length: SIGLIP_MAX_LENGTH,
    });

    const rawIds = encoded.input_ids?.data;
    const ids = new BigInt64Array(SIGLIP_MAX_LENGTH);
    for (let i = 0; i < SIGLIP_MAX_LENGTH; i++) {
        const val = rawIds?.[i] ?? 1n;
        ids[i] = typeof val === "bigint" ? val : BigInt(val);
    }

    const poolerOutput = await inferenceQueue.run(async () => {
        const session = await getOnnxSession("siglip2Text");
        const inputName = session.inputNames[0] ?? "input_ids";
        const outputName = session.outputNames.includes("pooler_output")
            ? "pooler_output"
            : session.outputNames[1] ?? session.outputNames[0]!;
        const inputTensor = new ort.Tensor("int64", ids, [1, SIGLIP_MAX_LENGTH]);
        const results = await session.run({ [inputName]: inputTensor });
        return results[outputName]!;
    });

    return l2Normalize(poolerOutput.data as Float32Array);
}
