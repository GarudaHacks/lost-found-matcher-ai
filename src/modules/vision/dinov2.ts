import * as ort from "onnxruntime-node";
import { getOnnxSession, inferenceQueue } from "./onnx";
import { imageToCHWTensor, l2Normalize } from "./preprocess";

const DINOV2_SIZE = 224;
const HIDDEN_DIM = 768;

export async function embedImageDinov2(embeddingViewBuffer: Buffer): Promise<number[]> {
    const tensorData = await imageToCHWTensor(
        embeddingViewBuffer,
        DINOV2_SIZE,
        [0.485, 0.456, 0.406],
        [0.229, 0.224, 0.225],
        "contain"
    );

    const hiddenState = await inferenceQueue.run(async () => {
        const session = await getOnnxSession("dinov2");
        const inputName = session.inputNames[0] ?? "pixel_values";
        const outputName = session.outputNames[0] ?? "last_hidden_state";
        const inputTensor = new ort.Tensor("float32", tensorData, [1, 3, DINOV2_SIZE, DINOV2_SIZE]);
        const results = await session.run({ [inputName]: inputTensor });
        return results[outputName]!;
    });

    const data = hiddenState.data as Float32Array;
    const seqLen = Number(hiddenState.dims[1] ?? 257);
    const dim = Number(hiddenState.dims[2] ?? HIDDEN_DIM);

    // the cls tokens
    const cls = new Float32Array(dim);
    for (let d = 0; d < dim; d++) {
        cls[d] = data[d]!;
    }
    const clsNorm = l2Normalize(cls);

    /**
     * the patch tokens!
     * from what i know: patch tokens are the "local" feature of the img. 
     * if there's an accessory, it will be captured in the patch tokens.
     */
    const patchCount = Math.max(1, seqLen - 1);
    const patchMean = new Float32Array(dim);
    for (let t = 1; t < seqLen; t++) {
        const offset = t * dim;
        for (let d = 0; d < dim; d++) {
            patchMean[d] = patchMean[d]! + data[offset + d]!;
        }
    }
    for (let d = 0; d < dim; d++) {
        patchMean[d] = patchMean[d]! / patchCount;
    }
    const patchNorm = l2Normalize(patchMean);

    const combined = new Float32Array(dim);
    for (let d = 0; d < dim; d++) {
        combined[d] = 0.5 * clsNorm[d]! + 0.5 * patchNorm[d]!;
    }

    return l2Normalize(combined);
}
