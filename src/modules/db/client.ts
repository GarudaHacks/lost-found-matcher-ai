import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../env";
import * as schema from "./schema";

export const pgConfig = {
    host: env.POSTGRESQL_URL,
    port: env.POSTGRESQL_PORT,
    username: env.POSTGRESQL_USERNAME,
    password: env.POSTGRESQL_PASSWORD,
    database: env.POSTGRESQL_DATABASE,
    onnotice: false as const,
};

export const queryClient = postgres({
    ...pgConfig,
    max: 15,
    idle_timeout: 30,
    connect_timeout: 15,
});

export const db = drizzle(queryClient, { schema });

export async function checkDbHealth(): Promise<{ ok: boolean; error?: string }> {
    try {
        await queryClient`SELECT 1`;
        return { ok: true };
    } catch (err) {
        return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}
