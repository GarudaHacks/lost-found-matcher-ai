import { t } from "elysia";

export const AuthHeaderSchema = t.Object({
    api_key: t.String()
})