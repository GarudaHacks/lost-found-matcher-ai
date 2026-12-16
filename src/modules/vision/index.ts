import { embedImageDinov2 } from "./dinov2";
import { getVisionHealth, warmUpVisionModels } from "./onnx";
import { buildEmbeddingView, prepareOriginalClean } from "./preprocess";
import { generateForegroundMask } from "./rmbg";
import { embedImageSiglip2, embedTextSiglip2 } from "./siglip2";

export interface ProcessedImageResult {
    cleanBuffer: Buffer;
    mimeType: "image/webp";
    width: number;
    height: number;
    dhash: string;
    dinov2Vector: number[];
    siglip2Vector: number[];
}

/**
 * what will this do?
 * it would call all of them and magic chain them~!
 * starting with cleaning, preprocessing stuff, applying remove bg + lighting normalization
 * then getting embeddings using dinov2 and siglip2 from it
 */
export async function processUploadedImage(rawBuffer: Buffer): Promise<ProcessedImageResult> {
    const clean = await prepareOriginalClean(rawBuffer);
    const { mask, width: maskW, height: maskH } = await generateForegroundMask(clean.cleanBuffer);
    const embeddingView = await buildEmbeddingView(clean.cleanBuffer, mask, maskW, maskH);

    const [dinov2Vector, siglip2Vector] = await Promise.all([
        embedImageDinov2(embeddingView),
        embedImageSiglip2(embeddingView),
    ]);

    return {
        cleanBuffer: clean.cleanBuffer,
        mimeType: clean.mimeType,
        width: clean.width,
        height: clean.height,
        dhash: clean.dhash,
        dinov2Vector,
        siglip2Vector,
    };
}

export {
    embedImageDinov2,
    embedImageSiglip2,
    embedTextSiglip2,
    getVisionHealth,
    warmUpVisionModels,
};
