import * as ort from "onnxruntime-node";
import { getOnnxSession, inferenceQueue } from "./onnx";
import { imageToCHWTensor } from "./preprocess";

const RMBG_SIZE = 1024;

// this would run rmbg-1.4 quantized onnx model and returns min-max normalized foreground alpha matte [0..1]
export async function generateForegroundMask(imageBuffer: Buffer): Promise<{
    mask: Float32Array;
    width: number;
    height: number;
}> {
    const tensorData = await imageToCHWTensor(
        imageBuffer,
        RMBG_SIZE,
        [0.5, 0.5, 0.5],
        [1.0, 1.0, 1.0],
        "fill"
    );

    const outputTensor = await inferenceQueue.run(async () => {
        const session = await getOnnxSession("rmbg");
        const inputName = session.inputNames[0] ?? "input";
        const outputName = session.outputNames[0] ?? "output";
        const inputTensor = new ort.Tensor("float32", tensorData, [1, 3, RMBG_SIZE, RMBG_SIZE]);
        const results = await session.run({ [inputName]: inputTensor });
        return results[outputName]!;
    });

    const raw = outputTensor.data as Float32Array;
    const dims = outputTensor.dims;
    const h = Number(dims[dims.length - 2] ?? RMBG_SIZE);
    const w = Number(dims[dims.length - 1] ?? RMBG_SIZE);
    const count = h * w;

    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < count; i++) {
        const v = raw[i]!;
        if (v < min) min = v;
        if (v > max) max = v;
    }

    const range = max - min;
    const mask = new Float32Array(count);
    if (range > 1e-6) {
        for (let i = 0; i < count; i++) {
            mask[i] = (raw[i]! - min) / range;
        }
    }

    return { mask, width: w, height: h };
}
