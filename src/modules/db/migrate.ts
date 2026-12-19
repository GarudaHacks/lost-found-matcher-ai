import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { pgConfig } from "./client";

export async function runMigrations(): Promise<void> {
    const migrationClient = postgres({
        ...pgConfig,
        max: 1,
        connect_timeout: 15,
    });

    const migrationDb = drizzle(migrationClient);

    try {
        console.log("🗄️ | Checking and applying PostgreSQL migrations >.<");
        await migrate(migrationDb, { migrationsFolder: "./drizzle/migrations" });
        console.log("✅ | PostgreSQL migrations ready >>.<<");
    } catch (err) {
        console.error("❌ | PostgreSQL migration failed :c", err);
        throw err;
    } finally {
        await migrationClient.end();
    }
}
