import { QdrantClient } from "@qdrant/js-client-rest";
import { env } from "../env";

export const COLLECTION_NAME = env.QDRANT_COLLECTION_NAME;
export const DENSE_VECTOR_NAME = env.QDRANT_DENSE_VECTOR_NAME;
export const SIGLIP2_VECTOR_NAME = "siglip2";
export const ATTRIBUTE_VECTOR_NAME = "attribute_text";
export const VECTOR_DIMENSION = 768;

export const qdrant = new QdrantClient({
    url: env.QDRANT_BASE_URL,
    apiKey: env.QDRANT_API_KEY,
    timeout: 30_000,
    checkCompatibility: false,
});
