import { r2 } from "./client";

export function buildReportImageKey(reportId: string, imageId: string): string {
    return `reports/${reportId}/${imageId}.webp`;
}

/**
 * upload report image to the r2 bucket
 * @param reportId
 * @param imageId
 * @param buffer
 * @param mimeType 
 * @returns the key of the image~
 */
export async function uploadReportImage(
    reportId: string,
    imageId: string,
    buffer: Buffer | Uint8Array,
    mimeType = "image/webp"
): Promise<string> {
    const key = buildReportImageKey(reportId, imageId);
    await r2.write(key, buffer, { type: mimeType });
    return key;
}

/**
 * download report image from the r2 bucket as a img buffer
 * @param key the img key
 * @returns 
 */
export async function downloadReportImage(key: string): Promise<Buffer> {
    const bytes = await r2.file(key).bytes();
    return Buffer.from(bytes);
}

export async function reportImageExists(key: string): Promise<boolean> {
    return await r2.exists(key);
}

export async function deleteReportImage(key: string): Promise<boolean> {
    try {
        await r2.delete(key);
        return true;
    } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("NoSuchKey") || msg.includes("404")) {
            return true;
        }
        console.error(`S3 STORAGE WARNING | delete failed for key=${key}:`, err);
        return false;
    }
}

/**
 * delete multiple report imgs
 * @param keys the keys[]
 * @returns true if every non-empty key succeeded
 */
export async function deleteReportImages(keys: string[]): Promise<{
    allDeleted: boolean;
    deletedKeys: string[];
    failedKeys: string[];
}> {
    const uniqueKeys = Array.from(new Set(keys.filter((k) => Boolean(k && k.trim()))));
    if (uniqueKeys.length === 0) {
        return { allDeleted: true, deletedKeys: [], failedKeys: [] };
    }

    const results = await Promise.all(
        uniqueKeys.map(async (key) => ({
            key,
            ok: await deleteReportImage(key),
        }))
    );

    const deletedKeys = results.filter((r) => r.ok).map((r) => r.key);
    const failedKeys = results.filter((r) => !r.ok).map((r) => r.key);

    return {
        allDeleted: failedKeys.length === 0,
        deletedKeys,
        failedKeys,
    };
}

export async function checkR2Health(): Promise<{ ok: boolean; error?: string }> {
    try {
        await r2.exists("_healthcheck_probe");
        return { ok: true };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
