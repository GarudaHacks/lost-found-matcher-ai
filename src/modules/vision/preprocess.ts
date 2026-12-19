import sharp from "sharp";

export interface CleanImageResult {
    cleanBuffer: Buffer;
    mimeType: "image/webp";
    width: number;
    height: number;
    dhash: string;
}

/**
 * rotate w the exif data, cap max dimension at 1600px
 * @param rawBuffer -- raw image buffer
 * @returns -- result in webp format
 */
export async function prepareOriginalClean(rawBuffer: Buffer): Promise<CleanImageResult> {
    const { data, info } = await sharp(rawBuffer)
        .rotate()
        .resize(1600, 1600, { fit: "inside", withoutEnlargement: true })
        .webp({ quality: 86 })
        .toBuffer({ resolveWithObject: true });

    const dhash = await computeDHash(data);

    return {
        cleanBuffer: data,
        mimeType: "image/webp",
        width: info.width,
        height: info.height,
        dhash,
    };
}

/**
 * it computes dHash to check for near-duplicate detection later on
 * @param imageBuffer -- image buffer
 * @returns -- the hash ofc
 */
export async function computeDHash(imageBuffer: Buffer): Promise<string> {
    const { data } = await sharp(imageBuffer)
        .grayscale()
        .resize(9, 8, { fit: "fill" })
        .raw()
        .toBuffer({ resolveWithObject: true });

    let bits = 0n;
    for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 8; x++) {
            const left = data[y * 9 + x] ?? 0;
            const right = data[y * 9 + x + 1] ?? 0;
            bits = (bits << 1n) | (left > right ? 1n : 0n);
        }
    }
    return bits.toString(16).padStart(16, "0");
}

// this converts image to CHW Tensor format, because image modified by the 'sharp' usually is in HWC format. 
// so uhm? whats a chw? (channels, height, width)
// oh! so a hwc should be height, width, channels! get it? :P
// this also normalizes the image using the mean and std.
export async function imageToCHWTensor(
    imageBuffer: Buffer,
    size: number,
    mean: [number, number, number],
    std: [number, number, number],
    fit: "fill" | "contain" = "contain"
): Promise<Float32Array> {
    const { data } = await sharp(imageBuffer)
        .removeAlpha()
        .resize(size, size, {
            fit,
            background: { r: 128, g: 128, b: 128 },
        })
        .raw()
        .toBuffer({ resolveWithObject: true });

    const area = size * size;
    const tensor = new Float32Array(3 * area);

    for (let i = 0; i < area; i++) {
        const r = (data[i * 3]! / 255 - mean[0]) / std[0];
        const g = (data[i * 3 + 1]! / 255 - mean[1]) / std[1];
        const b = (data[i * 3 + 2]! / 255 - mean[2]) / std[2];

        tensor[i] = r;
        tensor[area + i] = g;
        tensor[2 * area + i] = b;
    }

    return tensor;
}

// so this func would apply foreground extraction with masking + gray world lighting normalization (to produce an embedding ready neutral-grey canvas!)
export async function buildEmbeddingView(
    cleanBuffer: Buffer,
    maskFloat32: Float32Array,
    maskWidth: number,
    maskHeight: number
): Promise<Buffer> {
    const workSize = 512;
    const { data: rgb } = await sharp(cleanBuffer)
        .removeAlpha()
        .resize(workSize, workSize, { fit: "fill" })
        .raw()
        .toBuffer({ resolveWithObject: true });

    // this would resample the mask to 512*512 via bilinear-ish nearest lookup and binarize it using soft threshold 0.15
    const area = workSize * workSize;
    const binary = new Uint8Array(area);
    let fgCount = 0;

    for (let y = 0; y < workSize; y++) {
        const my = Math.min(maskHeight - 1, Math.floor((y / workSize) * maskHeight));
        for (let x = 0; x < workSize; x++) {
            const mx = Math.min(maskWidth - 1, Math.floor((x / workSize) * maskWidth));
            const val = maskFloat32[my * maskWidth + mx] ?? 0;
            if (val > 0.15) {
                binary[y * workSize + x] = 1;
                fgCount++;
            }
        }
    }

    const fgRatio = fgCount / area;
    const bypassMask = fgRatio < 0.05 || fgRatio > 0.98;

    let finalMask = binary;
    if (!bypassMask) {
        // dilate by radius 8px using separable horizontal + vertical box pass to keep additional info such as the keychains and such. 
        const radius = 8;
        const horiz = new Uint8Array(area);
        for (let y = 0; y < workSize; y++) {
            let run = 0;
            const row = y * workSize;
            for (let x = 0; x < workSize; x++) {
                if (binary[row + x]) run = radius + 1;
                if (run > 0) {
                    horiz[row + x] = 1;
                    run--;
                }
            }
            run = 0;
            for (let x = workSize - 1; x >= 0; x--) {
                if (binary[row + x]) run = radius + 1;
                if (run > 0) {
                    horiz[row + x] = 1;
                    run--;
                }
            }
        }

        const dilated = new Uint8Array(area);
        for (let x = 0; x < workSize; x++) {
            let run = 0;
            for (let y = 0; y < workSize; y++) {
                if (horiz[y * workSize + x]) run = radius + 1;
                if (run > 0) {
                    dilated[y * workSize + x] = 1;
                    run--;
                }
            }
            run = 0;
            for (let y = workSize - 1; y >= 0; y--) {
                if (horiz[y * workSize + x]) run = radius + 1;
                if (run > 0) {
                    dilated[y * workSize + x] = 1;
                    run--;
                }
            }
        }
        finalMask = dilated;
    }

    // this would compute gray world white balance gains only over the foreground pixels (clamped so vibrant items aren't washed out)
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let activeCount = 0;

    for (let i = 0; i < area; i++) {
        if (bypassMask || finalMask[i] === 1) {
            sumR += rgb[i * 3]!;
            sumG += rgb[i * 3 + 1]!;
            sumB += rgb[i * 3 + 2]!;
            activeCount++;
        }
    }

    let gainR = 1;
    let gainG = 1;
    let gainB = 1;
    if (activeCount > 0) {
        const meanR = sumR / activeCount;
        const meanG = sumG / activeCount;
        const meanB = sumB / activeCount;
        const grayTarget = Math.max(40, Math.min(200, (meanR + meanG + meanB) / 3));

        const clampGain = (g: number) => Math.max(0.75, Math.min(1.35, g));
        gainR = meanR > 1 ? clampGain(grayTarget / meanR) : 1;
        gainG = meanG > 1 ? clampGain(grayTarget / meanG) : 1;
        gainB = meanB > 1 ? clampGain(grayTarget / meanB) : 1;
    }

    // gains r applied + neutral gray RGB(128,128,128) background composite, and find tight bounding box
    const out = Buffer.alloc(area * 3);
    let minX = workSize;
    let minY = workSize;
    let maxX = 0;
    let maxY = 0;

    for (let y = 0; y < workSize; y++) {
        for (let x = 0; x < workSize; x++) {
            const idx = y * workSize + x;
            if (bypassMask || finalMask[idx] === 1) {
                out[idx * 3] = Math.min(255, Math.round(rgb[idx * 3]! * gainR));
                out[idx * 3 + 1] = Math.min(255, Math.round(rgb[idx * 3 + 1]! * gainG));
                out[idx * 3 + 2] = Math.min(255, Math.round(rgb[idx * 3 + 2]! * gainB));
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
            } else {
                out[idx * 3] = 128;
                out[idx * 3 + 1] = 128;
                out[idx * 3 + 2] = 128;
            }
        }
    }

    let img = sharp(out, { raw: { width: workSize, height: workSize, channels: 3 } });

    if (!bypassMask && maxX > minX && maxY > minY) {
        const boxW = maxX - minX + 1;
        const boxH = maxY - minY + 1;
        const padX = Math.round(boxW * 0.1);
        const padY = Math.round(boxH * 0.1);
        const left = Math.max(0, minX - padX);
        const top = Math.max(0, minY - padY);
        const right = Math.min(workSize - 1, maxX + padX);
        const bottom = Math.min(workSize - 1, maxY + padY);
        const extractW = Math.max(16, right - left + 1);
        const extractH = Math.max(16, bottom - top + 1);

        img = img.extract({ left, top, width: extractW, height: extractH });
    }

    // resize to 224x224 w neutral gray so aspect ratio is preserved
    return await img
        .resize(224, 224, {
            fit: "contain",
            background: { r: 128, g: 128, b: 128 },
        })
        .png()
        .toBuffer();
}

// l2 normalize vec so dot product = cosine similarity.
export function l2Normalize(vec: Float32Array | number[]): number[] {
    let normSq = 0;
    for (let i = 0; i < vec.length; i++) {
        const v = vec[i]!;
        normSq += v * v;
    }
    const norm = Math.sqrt(normSq);
    const out = new Array<number>(vec.length);
    if (norm === 0) {
        for (let i = 0; i < vec.length; i++) out[i] = 0;
        return out;
    }
    for (let i = 0; i < vec.length; i++) {
        out[i] = vec[i]! / norm;
    }
    return out;
}
