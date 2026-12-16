import { QdrantClient } from "@qdrant/js-client-rest";
import { config } from "dotenv";
config({ path: "secret/.env" });

const QDRANT_API_KEY = process.env.QDRANT_API_KEY;
const QDRANT_BASE_URL = process.env.QDRANT_BASE_URL;
const COLLECTION_NAME = process.env.QDRANT_COLLECTION_NAME;

if (!QDRANT_BASE_URL || !QDRANT_API_KEY || !COLLECTION_NAME) {
    throw new Error("Missing QDRANT_BASE_URL or QDRANT_API_KEY or COLLECTION_NAME");
}

export const qdrant = new QdrantClient({
    url: QDRANT_BASE_URL,
    apiKey: QDRANT_API_KEY,
});

export { COLLECTION_NAME };