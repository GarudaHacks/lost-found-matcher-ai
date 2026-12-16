import type { ExtractedAttributes, ForensicJudgeAnalysis } from "../db/schema";
import { env } from "../env";
import { logTokenUsage } from "../logger";
import { aiV1, parseStructuredJson, withFlexRetry } from "./client";
import type { ImageInputItem } from "./client";

export interface ForensicJudgeInput {
    matchId: string;
    serviceTier?: "flex" | "standard";
    lostReport: {
        id: string;
        title: string;
        userDescription?: string | null;
        locationText?: string | null;
        extractedAttributes?: ExtractedAttributes | null;
        images: ImageInputItem[];
    };
    foundReport: {
        id: string;
        title: string;
        userDescription?: string | null;
        locationText?: string | null;
        extractedAttributes?: ExtractedAttributes | null;
        images: ImageInputItem[];
    };
}

const JUDGE_JSON_SCHEMA = {
    type: "object",
    properties: {
        verdict: {
            type: "string",
            enum: ["CONFIRMED_HIGH", "LIKELY_MATCH", "NEEDS_HUMAN_REVIEW", "REJECTED"],
        },
        confidence: {
            type: "number",
            description: "Calibrated confidence score from 0.0 to 1.0",
        },
        matching_features: {
            type: "array",
            items: { type: "string" },
        },
        conflicting_features: {
            type: "array",
            items: { type: "string" },
        },
        removable_accessory_notes: {
            type: ["string", "null"],
        },
        lighting_shift_assessment: {
            type: "string",
        },
        user_description_alignment: {
            type: "string",
            enum: ["STRONG", "PARTIAL", "NEUTRAL", "CONTRADICTS"],
        },
        reasoning_summary: {
            type: "string",
        },
        verification_questions_for_claimant: {
            type: "array",
            items: { type: "string" },
            description: "1-2 short anti-fraud questions referencing details visible in FOUND photos not yet disclosed by the LOST reporter",
        },
    },
    required: [
        "verdict",
        "confidence",
        "matching_features",
        "conflicting_features",
        "removable_accessory_notes",
        "lighting_shift_assessment",
        "user_description_alignment",
        "reasoning_summary",
        "verification_questions_for_claimant",
    ],
};

function formatReportMetadata(
    role: string,
    report: ForensicJudgeInput["lostReport"]
): string {
    const lines = [
        `=== ${role} (${report.id}) ===`,
        `Title: ${report.title}`,
        `User Description: ${report.userDescription?.trim() || "(none)"}`,
        `Location: ${report.locationText?.trim() || "(unknown)"}`,
        `Photos attached: ${report.images.length}`,
    ];
    if (report.extractedAttributes) {
        lines.push(`Extracted Summary: ${report.extractedAttributes.canonical_search_text}`);
        if (report.extractedAttributes.permanent_marks.length > 0) {
            lines.push(`Permanent Marks: ${JSON.stringify(report.extractedAttributes.permanent_marks)}`);
        }
        if (report.extractedAttributes.attached_accessories.length > 0) {
            lines.push(`Accessories: ${JSON.stringify(report.extractedAttributes.attached_accessories)}`);
        }
    }
    return lines.join("\n");
}

/**
 * so this is the judging, it's based on the gemini-4-hydrogen (medium thinking, flex service tier)
 * the way that it works; it compares high-res photos + descriptions to verify the details of the items. 
 * such that when there's a scratch, stickers, keychain, or stuff, it would be able to be detected by this
 */
export async function runForensicJudge(
    input: ForensicJudgeInput
): Promise<ForensicJudgeAnalysis> {
    const blocks: Array<Record<string, unknown>> = [
        {
            type: "text",
            text: [
                "You are a forensic Lost & Found physical item verification judge.",
                "Compare the LOST REPORT against the FOUND REPORT carefully.",
                "Rules:",
                "1. Account for ambient lighting differences (warm indoor vs cool daylight, flash glare, shadows) and 90-degree photo rotation before treating visual shifts as contradictions.",
                "2. Inspect fine instance details: scratches, cracks, dents, stickers, engravings, serial/model markings, watch dial/caseback details, Lock Screen wallpaper/widgets/Focus modes, and attached accessories (phone cases, keychains, charms, lanyards, straps).",
                "3. Auth-gated vs removable traits: On phones/smartwatches, changing the Lock Screen wallpaper or Focus mode requires owner authentication. Therefore, an identical Lock Screen wallpaper + hardware match is VERY strong evidence of the exact same phone even if a removable phone case or keychain/charm was removed; conversely, two phones with CLEARLY DIFFERENT Lock Screen wallpapers (plus different cases/charms) are almost certainly DIFFERENT devices unless explicitly explained -> REJECTED or NEEDS_HUMAN_REVIEW.",
                "4. Distinguish permanent conflicts (different device/watch model, incompatible permanent shape/damage, conflicting engravings -> REJECTED) from removable accessory changes (e.g., case/keychain present in LOST photo but missing in FOUND photo -> do not auto-reject if permanent body/Lock Screen traits match; note it in removable_accessory_notes).",
                "5. Cross-check written user_description claims against visible evidence in the opposite report.",
                "6. Generate 1-2 practical verification_questions_for_claimant based on details visible in FOUND photos that the LOST user has not mentioned yet (ONLY if FOUND has photos >.<).",
            ].join("\n"),
        },
        { type: "text", text: formatReportMetadata("LOST REPORT", input.lostReport) },
    ];

    for (let i = 0; i < input.lostReport.images.slice(0, 3).length; i++) {
        const img = input.lostReport.images[i]!;
        blocks.push({
            type: "text",
            text: `[LOST Image ${i + 1}${img.label ? ` - ${img.label}` : ""}]`,
        });
        blocks.push({
            type: "image",
            data: img.buffer.toString("base64"),
            mime_type: img.mimeType,
            resolution: img.role === "DETAIL" ? "ultra_high" : "high",
        });
    }

    blocks.push({ type: "text", text: formatReportMetadata("FOUND REPORT", input.foundReport) });

    for (let i = 0; i < input.foundReport.images.slice(0, 3).length; i++) {
        const img = input.foundReport.images[i]!;
        blocks.push({
            type: "text",
            text: `[FOUND Image ${i + 1}${img.label ? ` - ${img.label}` : ""}]`,
        });
        blocks.push({
            type: "image",
            data: img.buffer.toString("base64"),
            mime_type: img.mimeType,
            resolution: img.role === "DETAIL" ? "ultra_high" : "high",
        });
    }

    const tier = input.serviceTier ?? env.GOOGLE_AI_SERVICE_TIER;
    const interaction = await withFlexRetry(
        () =>
            aiV1.interactions.create({
                model: env.GOOGLE_AI_MODEL,
                input: blocks as any,
                service_tier: tier,
                store: false,
                generation_config: {
                    thinking_level: "medium",
                },
                response_format: {
                    type: "text",
                    mime_type: "application/json",
                    schema: JUDGE_JSON_SCHEMA,
                },
            }),
        { label: `stage4_judge:${input.matchId}`, maxRetries: tier === "flex" ? 0 : 2 }
    );

    const usage = interaction.usage;
    await logTokenUsage({
        stage: "stage4_judge",
        model: env.GOOGLE_AI_MODEL,
        serviceTier: tier,
        inputTokens: usage?.total_input_tokens ?? 0,
        outputTokens: usage?.total_output_tokens ?? 0,
        thoughtTokens: usage?.total_thought_tokens ?? 0,
        reportId: input.lostReport.id,
        matchId: input.matchId,
        note: `found=${input.foundReport.id}`,
    });

    return parseStructuredJson<ForensicJudgeAnalysis>(
        interaction.output_text,
        `runForensicJudge(${input.matchId})`
    );
}
