import type { ExtractedAttributes, Stage3DecisionScores } from "../db/schema";
import { env } from "../env";
import { logTokenUsage } from "../logger";
import { aiBeta, withFlexRetry } from "./client";
import type { ImageInputItem } from "./client";

export interface DecisionScreenerInput {
    matchId?: string;
    lostReport: {
        id: string;
        title: string;
        userDescription?: string | null;
        extractedAttributes?: ExtractedAttributes | null;
        images: ImageInputItem[];
    };
    foundReport: {
        id: string;
        title: string;
        userDescription?: string | null;
        extractedAttributes?: ExtractedAttributes | null;
        images: ImageInputItem[];
    };
}

export interface DecisionScreenerResult {
    scores: Stage3DecisionScores;
    shouldEscalateToJudge: boolean;
}

function summarizeReportForDecision(
    label: string,
    report: DecisionScreenerInput["lostReport"]
): string {
    const parts = [
        `[${label}] Title: ${report.title}`,
        `Description: ${report.userDescription?.trim() || "(none)"}`,
    ];
    if (report.extractedAttributes) {
        parts.push(`Attributes: ${report.extractedAttributes.canonical_search_text}`);
    }
    return parts.join("\n");
}

export async function screenCandidatePair(
    input: DecisionScreenerInput
): Promise<DecisionScreenerResult> {
    const blocks: Array<Record<string, unknown>> = [
        { type: "text", text: summarizeReportForDecision("LOST REPORT", input.lostReport) },
    ];

    for (const img of input.lostReport.images.slice(0, 3)) {
        blocks.push({
            type: "image",
            data: img.buffer.toString("base64"),
            mime_type: img.mimeType,
            resolution: "low",
        });
    }

    blocks.push({
        type: "text",
        text: `\n${summarizeReportForDecision("FOUND REPORT", input.foundReport)}`,
    });

    for (const img of input.foundReport.images.slice(0, 3)) {
        blocks.push({
            type: "image",
            data: img.buffer.toString("base64"),
            mime_type: img.mimeType,
            resolution: "low",
        });
    }

    const result = await withFlexRetry(
        () =>
            aiBeta.decisions.create({
                model: env.GOOGLE_DECISION_MODEL,
                input: blocks as any,
                questions: {
                    same_item_type: {
                        type: "noul",
                        instructions:
                            "Do the LOST REPORT and FOUND REPORT refer to the same general item category, brand, and form factor?",
                    },
                    same_physical_instance: {
                        type: "noul",
                        instructions:
                            "Allowing for different ambient lighting, exposure, camera rotation/angles, backgrounds, or removed/swapped removable accessories (phone cases, keychains, charms, straps), could these two reports be the exact same physical object? Pay special attention to auth-gated/permanent traits like phone Lock Screen wallpaper, widgets, hardware finish, engravings, or scratches.",
                    },
                    hard_contradiction: {
                        type: "noul",
                        instructions:
                            "Is there an irreconcilable physical or auth-gated contradiction between the two items (e.g., clearly different device models/watch types, incompatible permanent chassis color beyond lighting shift, conflicting permanent engravings/scratches, OR visibly different Lock Screen wallpapers on locked phones where changing wallpaper requires owner authentication)?",
                    },
                    match_rubric: {
                        type: "score",
                        instructions:
                            "Rate the likelihood that LOST REPORT and FOUND REPORT describe/show the exact same physical item.",
                        criteria: [
                            "Clearly different items or strong permanent contradiction",
                            "Same general category, unlikely the same physical instance",
                            "Plausible match; core features align though lighting/angle/text leaves ambiguity",
                            "Strong match; specific markings, accessories, or user details align well",
                            "Near-certain match; multiple distinctive physical details match directly",
                        ],
                    },
                },
            }),
        { label: `stage3_decision:${input.lostReport.id}:${input.foundReport.id}` }
    );

    const usage = result.usage;
    await logTokenUsage({
        stage: "stage3_decision",
        model: env.GOOGLE_DECISION_MODEL,
        serviceTier: "standard",
        inputTokens: usage?.total_input_tokens ?? 0,
        outputTokens: 0,
        thoughtTokens: 0,
        matchId: input.matchId,
        note: `lost=${input.lostReport.id} found=${input.foundReport.id}`,
    });

    const aType = result.answers?.same_item_type;
    const aInstance = result.answers?.same_physical_instance;
    const aContra = result.answers?.hard_contradiction;
    const aRubric = result.answers?.match_rubric;

    const scores: Stage3DecisionScores = {
        same_item_type: {
            noul: aType?.type === "noul" ? aType.noul : 0,
            confidence: aType?.confidence ?? 0,
        },
        same_physical_instance: {
            noul: aInstance?.type === "noul" ? aInstance.noul : 0,
            confidence: aInstance?.confidence ?? 0,
        },
        hard_contradiction: {
            noul: aContra?.type === "noul" ? aContra.noul : 1,
            confidence: aContra?.confidence ?? 0,
        },
        match_rubric: {
            score: aRubric?.type === "score" ? aRubric.score : 0,
            confidence: aRubric?.confidence ?? 0,
            probabilities: aRubric?.type === "score" ? aRubric.probabilities : {},
        },
    };

    const shouldEscalateToJudge =
        scores.hard_contradiction.noul < 0.80 &&
        scores.same_item_type.noul >= 0.45 &&
        (scores.same_physical_instance.noul >= 0.50 || scores.match_rubric.score >= 2.0);

    return { scores, shouldEscalateToJudge };
}
