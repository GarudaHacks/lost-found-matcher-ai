import { config } from "dotenv";

config({ path: "secret/.env" });

function requireEnv(name: string): string {
    const val = process.env[name]?.trim();
    if (!val) {
        throw new Error(`Missing required environment variable: ${name} :c`);
    }
    return val;
}

export const env = {
    API_PORT: Number(requireEnv("API_PORT")),
    ENVIRONMENT: process.env.ENVIRONMENT?.trim() || "development",

    QDRANT_API_KEY: requireEnv("QDRANT_API_KEY"),
    QDRANT_BASE_URL: requireEnv("QDRANT_BASE_URL"),
    QDRANT_COLLECTION_NAME: requireEnv("QDRANT_COLLECTION_NAME"),
    QDRANT_DENSE_VECTOR_NAME: requireEnv("QDRANT_DENSE_VECTOR_NAME"),

    GOOGLE_AI_APIKEY: requireEnv("GOOGLE_AI_APIKEY"),
    GOOGLE_ENDPOINT_URL: process.env.GOOGLE_ENDPOINT_URL?.trim() || "https://generativelanguage.googleapis.com/v1beta/interactions",
    GOOGLE_AI_MODEL: process.env.GOOGLE_AI_MODEL?.trim() || "gemini-4-hydrogen",
    GOOGLE_DECISION_MODEL: process.env.GOOGLE_DECISION_MODEL?.trim() || "gemini-decision-2",
    GOOGLE_EXTRACTION_MODEL: process.env.GOOGLE_EXTRACTION_MODEL?.trim() || "gemini-3.5-flash-lite",
    GOOGLE_EMBEDDING_MODEL: process.env.GOOGLE_EMBEDDING_MODEL?.trim() || "gemini-embedding-2",

    POSTGRESQL_URL: requireEnv("POSTGRESQL_URL"),
    POSTGRESQL_PORT: Number(process.env.POSTGRESQL_PORT?.trim() || "5432"),
    POSTGRESQL_USERNAME: requireEnv("POSTGRESQL_USERNAME"),
    POSTGRESQL_PASSWORD: requireEnv("POSTGRESQL_PASSWORD"),
    POSTGRESQL_DATABASE: requireEnv("POSTGRESQL_DATABASE"),

    CF_R2_BUCKETNAME: requireEnv("CF_R2_BUCKETNAME"),
    CF_R2_S3_API: requireEnv("CF_R2_S3_API"),
    CF_R2_S3_ACCESS_KEY_ID: requireEnv("CF_R2_S3_ACCESS_KEY_ID"),
    CF_R2_S3_SECRET_ACCESS_KEY: requireEnv("CF_R2_S3_SECRET_ACCESS_KEY"),

    OVERRIDE_API_KEY: requireEnv("OVERRIDE_API_KEY"),
    AUTH_MAX_FAILED_PER_HOUR: Math.max(1, Number(process.env.AUTH_MAX_FAILED_PER_HOUR?.trim() || "10") || 10),
    AUTH_RATE_LIMIT_WINDOW_MS: Math.max(1000, Number(process.env.AUTH_RATE_LIMIT_WINDOW_MS?.trim() || "3600000") || 3_600_000),

    ONNX_EXECUTION_PROVIDER: (process.env.ONNX_EXECUTION_PROVIDER?.trim() || "auto").toLowerCase(),
    LOCAL_MODELS_DIR: process.env.LOCAL_MODELS_DIR?.trim() || "models",
    TOKEN_USAGE_LOG_PATH: process.env.TOKEN_USAGE_LOG_PATH?.trim() || "logs/token_usage.txt",
    GOOGLE_AI_SERVICE_TIER: (process.env.GOOGLE_AI_SERVICE_TIER?.trim() === "standard" ? "standard" : "flex") as "flex" | "standard",
} as const;
