import type { ExtractedAttributes } from "../db/schema";
import { env } from "../env";
import { logTokenUsage } from "../logger";
import { aiV1, parseStructuredJson, withFlexRetry } from "./client";
import type { ImageInputItem } from "./client";

const EXTRACTION_JSON_SCHEMA = {
    type: "object",
    properties: {
        category: {
            type: "string",
            description: "Standard lowercase category e.g. phone, wallet, keys, backpack, earbuds, watch, card, bottle, glasses, umbrella, other",
        },
        brand: { type: ["string", "null"] },
        model_guess: { type: ["string", "null"] },
        primary_colors: { type: "array", items: { type: "string" } },
        lighting_adjusted_color_range: {
            type: "array",
            items: { type: "string" },
            description: "Plausible color interpretations under warm, dim, or bright lighting shifts (e.g. black, dark navy, charcoal)",
        },
        material_finish: { type: ["string", "null"] },
        permanent_marks: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    type: { type: "string" },
                    location: { type: "string" },
                    severity: { type: "string" },
                },
                required: ["type", "location", "severity"],
            },
        },
        attached_accessories: {
            type: "array",
            items: {
                type: "object",
                properties: {
                    type: { type: "string" },
                    description: { type: "string" },
                    removable: { type: "boolean" },
                },
                required: ["type", "description", "removable"],
            },
        },
        visible_text_ocr: { type: "array", items: { type: "string" } },
        user_description_extra_claims: { type: "array", items: { type: "string" } },
        canonical_search_text: {
            type: "string",
            description: "Dense single-paragraph canonical description for semantic attribute matching",
        },
    },
    required: [
        "category",
        "brand",
        "model_guess",
        "primary_colors",
        "lighting_adjusted_color_range",
        "material_finish",
        "permanent_marks",
        "attached_accessories",
        "visible_text_ocr",
        "user_description_extra_claims",
        "canonical_search_text",
    ],
};

export async function extractReportAttributes(input: {
    reportId: string;
    reportType: "LOST" | "FOUND";
    title: string;
    userDescription?: string | null;
    images: ImageInputItem[];
}): Promise<ExtractedAttributes> {
    const contentBlocks: Array<Record<string, unknown>> = [];

    for (let i = 0; i < input.images.length; i++) {
        const img = input.images[i]!;
        contentBlocks.push({
            type: "image",
            data: img.buffer.toString("base64"),
            mime_type: img.mimeType,
            resolution: "medium",
        });
    }

    contentBlocks.push({
        type: "text",
        text: [
            `Extract structured physical identification attributes for this ${input.reportType} item report.`,
            `Combine observations across ALL attached photos (if multiple angles/lighting are provided).`,
            `Distinguish permanent structural traits/damage (scratches, cracks, engravings, fixed logos) from removable accessories (keychains, charms, lanyards, removable cases).`,
            `Account for lighting casts by listing plausible true colors in lighting_adjusted_color_range.`,
            `Report Title: ${input.title}`,
            `User Description: ${input.userDescription?.trim() || "(none)"}`,
        ].join("\n"),
    });

    const interaction = await withFlexRetry(
        () =>
            aiV1.interactions.create({
                model: env.GOOGLE_EXTRACTION_MODEL,
                input: contentBlocks as any,
                service_tier: "flex",
                store: false,
                generation_config: {
                    thinking_level: "minimal",
                },
                response_format: {
                    type: "text",
                    mime_type: "application/json",
                    schema: EXTRACTION_JSON_SCHEMA,
                },
            }),
        { label: `stage2_extract:${input.reportId}` }
    );

    const usage = interaction.usage;
    await logTokenUsage({
        stage: "stage2_extract",
        model: env.GOOGLE_EXTRACTION_MODEL,
        serviceTier: "flex",
        inputTokens: usage?.total_input_tokens ?? 0,
        outputTokens: usage?.total_output_tokens ?? 0,
        thoughtTokens: usage?.total_thought_tokens ?? 0,
        reportId: input.reportId,
    });

    return parseStructuredJson<ExtractedAttributes>(
        interaction.output_text,
        `extractReportAttributes(${input.reportId})`
    );
}
