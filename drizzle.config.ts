import { defineConfig } from "drizzle-kit";
import { config } from "dotenv";

config({ path: "secret/.env" });

export default defineConfig({
    schema: "./src/modules/db/schema.ts",
    out: "./drizzle/migrations",
    dialect: "postgresql",
    dbCredentials: {
        host: process.env.POSTGRESQL_URL || "localhost",
        port: Number(process.env.POSTGRESQL_PORT || "5432"),
        user: process.env.POSTGRESQL_USERNAME || "postgres",
        password: process.env.POSTGRESQL_PASSWORD || "",
        database: process.env.POSTGRESQL_DATABASE || "",
        ssl: false,
    },
});
