import { S3Client } from "bun";
import { env } from "../env";

export const r2 = new S3Client({
    accessKeyId: env.CF_R2_S3_ACCESS_KEY_ID,
    secretAccessKey: env.CF_R2_S3_SECRET_ACCESS_KEY,
    bucket: env.CF_R2_BUCKETNAME,
    endpoint: env.CF_R2_S3_API,
});

export const R2_BUCKET_NAME = env.CF_R2_BUCKETNAME;
