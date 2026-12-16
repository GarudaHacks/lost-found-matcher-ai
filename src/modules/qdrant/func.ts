


const DENSE_VECTOR_NAME = process.env.QDRANT_DENSE_VECTOR_NAME || "";
if (!DENSE_VECTOR_NAME.trim()) {
    throw new Error("Missing QDRANT_DENSE_VECTOR_NAME");
}

/**
 * for reading dense vector size
 * @param collectionInfo -- collection info
 * @returns -- dense vector size if exists
 */

function readDenseVectorSize(collectionInfo: any): number | undefined {
    const vectorsConfig = collectionInfo?.config?.params?.vectors;
    if (!vectorsConfig) return undefined;

    if (typeof vectorsConfig.size === "number") {
        return vectorsConfig.size;
    }

    const namedVectorSize = vectorsConfig?.[DENSE_VECTOR_NAME]?.size;
    if (typeof namedVectorSize === "number") {
        return namedVectorSize;
    }

    return undefined;
}