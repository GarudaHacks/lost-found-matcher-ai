import { env } from "../env";
import { logTokenUsage } from "../logger";
import { l2Normalize } from "../vision/preprocess";
import { aiV1, withFlexRetry } from "./client";

export async function embedAttributeText(input: {
    text: string;
    reportId?: string;
}): Promise<number[]> {
    const cleanText = input.text.trim();
    if (!cleanText) {
        throw new Error("modules/ai | Empty Text, Can't Embed :c");
    }

    const res = await withFlexRetry(
        () =>
            aiV1.models.embedContent({
                model: env.GOOGLE_EMBEDDING_MODEL,
                contents: cleanText,
                config: {
                    outputDimensionality: 768,
                },
            }),
        { label: `stage2_embed:${input.reportId ?? "query"}` }
    );

    const rawValues = res.embeddings?.[0]?.values;
    if (!rawValues || rawValues.length === 0) {
        throw new Error("module/ai | No embedding value returned -_-");
    }

    const approxTokens = Math.max(1, Math.ceil(cleanText.length / 4));
    await logTokenUsage({
        stage: "stage2_embed",
        model: env.GOOGLE_EMBEDDING_MODEL,
        serviceTier: "standard",
        inputTokens: approxTokens,
        outputTokens: 0,
        reportId: input.reportId,
    });

    return l2Normalize(rawValues);
}
