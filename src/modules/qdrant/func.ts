import {
    ATTRIBUTE_VECTOR_NAME,
    COLLECTION_NAME,
    DENSE_VECTOR_NAME,
    SIGLIP2_VECTOR_NAME,
    VECTOR_DIMENSION,
    qdrant,
} from "./client";

export interface QdrantPointPayload {
    report_id: string;
    image_id: string | null;
    report_type: "LOST" | "FOUND";
    is_eligible_for_wide_hit: boolean;
    is_text_only: boolean;
    category: string | null;
    reported_at_ts: number;
    location?: { lat: number; lon: number } | null;
    role?: "OVERVIEW" | "DETAIL" | "AUTO";
}

export interface ChainedImageQueryInput {
    imageId: string;
    dinov2Vector: number[];
    siglip2Vector: number[];
}

export interface ChainedCandidateMatch {
    candidateReportId: string;
    combinedScore: number;
    maxPairScore: number;
    bestPairs: Array<{
        queryImageId: string | null;
        candidateImageId: string | null;
        dinov2Sim: number | null;
        siglip2Sim: number | null;
        attrSim: number | null;
        combinedSim: number;
    }>;
}

// tis basically cosine similarity
export function dotProduct(a?: number[] | null, b?: number[] | null): number | null {
    if (!a || !b || a.length !== b.length || a.length === 0) {
        return null;
    }
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
        sum += a[i]! * b[i]!;
    }
    return sum;
}

/**
 * for reading dense vector size
 * @param collectionInfo -- collection info
 * @returns -- dense vector size if exists
 */
export function readDenseVectorSize(collectionInfo: any): number | undefined {
    const vectorsConfig = collectionInfo?.config?.params?.vectors;
    if (!vectorsConfig) return undefined;

    if (typeof vectorsConfig.size === "number") {
        return vectorsConfig.size;
    }

    const namedVectorSize = vectorsConfig?.[DENSE_VECTOR_NAME]?.size;
    if (typeof namedVectorSize === "number") {
        return namedVectorSize;
    }

    return undefined;
}

const REQUIRED_VECTOR_NAMES = [DENSE_VECTOR_NAME, SIGLIP2_VECTOR_NAME, ATTRIBUTE_VECTOR_NAME] as const;

const PAYLOAD_INDEXES: Array<{ field_name: string; field_schema: "keyword" | "bool" | "integer" | "geo" }> = [
    { field_name: "report_id", field_schema: "keyword" },
    { field_name: "report_type", field_schema: "keyword" },
    { field_name: "is_eligible_for_wide_hit", field_schema: "bool" },
    { field_name: "category", field_schema: "keyword" },
    { field_name: "reported_at_ts", field_schema: "integer" },
    { field_name: "location", field_schema: "geo" },
];

export async function ensureQdrantCollection(): Promise<void> {
    console.log(`module/qdrant| Checking Qdrant collection "${COLLECTION_NAME}"...`);
    const existsRes = await qdrant.collectionExists(COLLECTION_NAME);

    const expectedVectors = {
        [DENSE_VECTOR_NAME]: { size: VECTOR_DIMENSION, distance: "Cosine" as const },
        [SIGLIP2_VECTOR_NAME]: { size: VECTOR_DIMENSION, distance: "Cosine" as const },
        [ATTRIBUTE_VECTOR_NAME]: { size: VECTOR_DIMENSION, distance: "Cosine" as const },
    };

    if (!existsRes.exists) {
        await qdrant.createCollection(COLLECTION_NAME, {
            vectors: expectedVectors,
        });
        console.log(`module/qdrant | Created Qdrant collection "${COLLECTION_NAME}" with 3 named vectors >>.<<`);
    } else {
        const info = await qdrant.getCollection(COLLECTION_NAME);
        const currentVectors = (info?.config?.params?.vectors ?? {}) as Record<string, { size?: number }>;
        const missingOrWrong = REQUIRED_VECTOR_NAMES.some((name) => {
            const cfg = currentVectors[name];
            return !cfg || cfg.size !== VECTOR_DIMENSION;
        });

        if (missingOrWrong) {
            const pointsCount = info?.points_count ?? 0;
            if (pointsCount === 0) {
                console.warn(`module/qdrant | Qdrant collection "${COLLECTION_NAME}" schema mismatch with 0 points; (will recreate gimme some time)`);
                await qdrant.recreateCollection(COLLECTION_NAME, {
                    vectors: expectedVectors,
                });
                console.log(`module/qdrant | Recreated Qdrant collection "${COLLECTION_NAME}" >>.<<`);
            } else {
                throw new Error(
                    `module/qdrant | Qdrant collection "${COLLECTION_NAME}" has incompatible vector config with ${pointsCount} existing points`
                );
            }
        } else {
            console.log(`module/qdrant | Qdrant collection "${COLLECTION_NAME}" schema verified (${info.points_count ?? 0} points) >>.<<`);
        }
    }

    for (const idx of PAYLOAD_INDEXES) {
        try {
            await qdrant.createPayloadIndex(COLLECTION_NAME, {
                field_name: idx.field_name,
                field_schema: idx.field_schema,
                wait: true,
            });
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            if (!msg.toLowerCase().includes("already exists")) {
                console.warn(`module/qdrant WARN | Payload index "${idx.field_name}" note:`, msg);
            }
        }
    }
}

export async function pingQdrantKeepAlive(): Promise<{
    ok: boolean;
    pointsCount: number;
    status: string;
    error?: string;
}> {
    try {
        const info = await qdrant.getCollection(COLLECTION_NAME);
        return {
            ok: true,
            pointsCount: info.points_count ?? 0,
            status: String(info.status),
        };
    } catch (err) {
        return {
            ok: false,
            pointsCount: 0,
            status: "unreachable",
            error: err instanceof Error ? err.message : String(err),
        };
    }
}

export async function upsertImagePoints(
    points: Array<{
        id: string;
        dinov2Vector: number[];
        siglip2Vector: number[];
        attributeVector?: number[];
        payload: QdrantPointPayload;
    }>
): Promise<void> {
    if (points.length === 0) return;

    await qdrant.upsert(COLLECTION_NAME, {
        wait: true,
        points: points.map((p) => {
            const vector: Record<string, number[]> = {
                [DENSE_VECTOR_NAME]: p.dinov2Vector,
                [SIGLIP2_VECTOR_NAME]: p.siglip2Vector,
            };
            if (p.attributeVector) {
                vector[ATTRIBUTE_VECTOR_NAME] = p.attributeVector;
            }
            return {
                id: p.id,
                vector,
                payload: { ...p.payload },
            };
        }),
    });
}

export async function upsertTextOnlyReportPoint(input: {
    reportId: string;
    siglip2TextVector: number[];
    attributeVector?: number[];
    payload: QdrantPointPayload;
}): Promise<void> {
    const vector: Record<string, number[]> = {
        [SIGLIP2_VECTOR_NAME]: input.siglip2TextVector,
    };
    if (input.attributeVector) {
        vector[ATTRIBUTE_VECTOR_NAME] = input.attributeVector;
    }

    await qdrant.upsert(COLLECTION_NAME, {
        wait: true,
        points: [
            {
                id: input.reportId,
                vector,
                payload: { ...input.payload },
            },
        ],
    });
}

export async function updateReportEnrichmentInQdrant(input: {
    pointIds: string[];
    attributeVector: number[];
    category?: string | null;
}): Promise<void> {
    if (input.pointIds.length === 0) return;

    await qdrant.updateVectors(COLLECTION_NAME, {
        wait: true,
        points: input.pointIds.map((id) => ({
            id,
            vector: {
                [ATTRIBUTE_VECTOR_NAME]: input.attributeVector,
            },
        })),
    });

    if (input.category) {
        await qdrant.setPayload(COLLECTION_NAME, {
            wait: true,
            points: input.pointIds,
            payload: { category: input.category },
        });
    }
}

export async function deleteReportsFromQdrant(reportIds: string[]): Promise<void> {
    const unique = Array.from(new Set(reportIds.filter(Boolean)));
    if (unique.length === 0) return;

    await qdrant.delete(COLLECTION_NAME, {
        wait: true,
        filter: {
            must: [
                {
                    key: "report_id",
                    match: { any: unique },
                },
            ],
        },
    });
}

export async function countReportPointsInQdrant(reportId: string): Promise<number> {
    const res = await qdrant.count(COLLECTION_NAME, {
        exact: true,
        filter: {
            must: [
                {
                    key: "report_id",
                    match: { value: reportId },
                },
            ],
        },
    });
    return res.count;
}

/**
 * multi-image chained hybrid search which is grouped by the report id
 * it uses dinov2, siglip2, optional text and combines them via RRF where each score is normalized between [0, 1]
 * then it computes exact cosine similarity to rank candidate reports accurately
 */
export async function queryChainedMultiImage(params: {
    reportId: string;
    oppositeType: "LOST" | "FOUND";
    queryImages: ChainedImageQueryInput[];
    textSiglipVector?: number[] | null;
    attributeVector?: number[] | null;
    latitude?: number | null;
    longitude?: number | null;
    maxRadiusMeters?: number;
    groupLimit?: number;
}): Promise<ChainedCandidateMatch[]> {
    const mustFilters: Array<Record<string, unknown>> = [
        { key: "report_type", match: { value: params.oppositeType } },
        { key: "is_eligible_for_wide_hit", match: { value: true } },
    ];

    if (
        typeof params.latitude === "number" &&
        typeof params.longitude === "number" &&
        typeof params.maxRadiusMeters === "number"
    ) {
        mustFilters.push({
            key: "location",
            geo_radius: {
                center: { lat: params.latitude, lon: params.longitude },
                radius: params.maxRadiusMeters,
            },
        });
    }

    const baseFilter = {
        must: mustFilters,
        must_not: [{ key: "report_id", match: { value: params.reportId } }],
    };

    const groupLimit = params.groupLimit ?? 15;

    interface QueryBranch {
        queryImageId: string | null;
        dinov2Vector?: number[];
        siglip2Vector?: number[];
        attributeVector?: number[];
    }

    const branches: QueryBranch[] = params.queryImages.map((img) => ({
        queryImageId: img.imageId,
        dinov2Vector: img.dinov2Vector,
        siglip2Vector: img.siglip2Vector,
        attributeVector: params.attributeVector ?? undefined,
    }));

    // for text only reports
    if (branches.length === 0 && (params.textSiglipVector || params.attributeVector)) {
        branches.push({
            queryImageId: null,
            siglip2Vector: params.textSiglipVector ?? undefined,
            attributeVector: params.attributeVector ?? undefined,
        });
    }

    if (branches.length === 0) {
        return [];
    }

    const branchResults = await Promise.all(
        branches.map(async (branch) => {
            const prefetch: Array<Record<string, unknown>> = [];

            if (branch.dinov2Vector) {
                prefetch.push({
                    query: branch.dinov2Vector,
                    using: DENSE_VECTOR_NAME,
                    filter: baseFilter,
                    limit: 30,
                });
            }
            if (branch.siglip2Vector) {
                prefetch.push({
                    query: branch.siglip2Vector,
                    using: SIGLIP2_VECTOR_NAME,
                    filter: baseFilter,
                    limit: 30,
                });
            }
            if (branch.attributeVector) {
                prefetch.push({
                    query: branch.attributeVector,
                    using: ATTRIBUTE_VECTOR_NAME,
                    filter: baseFilter,
                    limit: 25,
                });
            }

            if (prefetch.length === 0) {
                return { branch, groups: [] as any[] };
            }

            const res = await qdrant.queryGroups(COLLECTION_NAME, {
                group_by: "report_id",
                limit: groupLimit,
                group_size: 2,
                prefetch: prefetch as any,
                query: { rrf: { k: 60 } },
                with_payload: true,
                with_vector: [DENSE_VECTOR_NAME, SIGLIP2_VECTOR_NAME, ATTRIBUTE_VECTOR_NAME],
            });

            return { branch, groups: res.groups ?? [] };
        })
    );

    const candidateMap = new Map<
        string,
        {
            pairs: ChainedCandidateMatch["bestPairs"];
        }
    >();

    for (const { branch, groups } of branchResults) {
        for (const group of groups) {
            const candidateReportId = String(group.id);
            const entry = candidateMap.get(candidateReportId) ?? { pairs: [] };

            for (const hit of group.hits ?? []) {
                const payload = (hit.payload ?? {}) as Partial<QdrantPointPayload>;
                const vecs = (hit.vector ?? {}) as Record<string, number[]>;

                const dinov2Sim = dotProduct(branch.dinov2Vector, vecs[DENSE_VECTOR_NAME]);
                const siglip2Sim = dotProduct(branch.siglip2Vector, vecs[SIGLIP2_VECTOR_NAME]);
                const attrSim = dotProduct(branch.attributeVector, vecs[ATTRIBUTE_VECTOR_NAME]);

                // combine available similarities cleanly across photo-to-photo and text-to-photo modes
                let combinedSim = 0;
                if (dinov2Sim !== null && siglip2Sim !== null) {
                    combinedSim = 0.60 * dinov2Sim + 0.40 * siglip2Sim;
                    if (attrSim !== null) {
                        combinedSim = 0.85 * combinedSim + 0.15 * attrSim;
                    }
                } else if (siglip2Sim !== null && attrSim !== null) {
                    // cross-modal siglip2 text-image scores naturally sit lower scale
                    const scaledSiglip = Math.min(1, Math.max(0, siglip2Sim * 2.2));
                    combinedSim = 0.55 * scaledSiglip + 0.45 * attrSim;
                } else if (siglip2Sim !== null) {
                    combinedSim = branch.queryImageId === null || payload.is_text_only
                        ? Math.min(1, Math.max(0, siglip2Sim * 2.2))
                        : siglip2Sim;
                } else if (attrSim !== null) {
                    combinedSim = attrSim;
                }

                entry.pairs.push({
                    queryImageId: branch.queryImageId,
                    candidateImageId: payload.image_id ?? null,
                    dinov2Sim,
                    siglip2Sim,
                    attrSim,
                    combinedSim,
                });
            }

            candidateMap.set(candidateReportId, entry);
        }
    }

    const candidates: ChainedCandidateMatch[] = [];
    for (const [candidateReportId, data] of candidateMap.entries()) {
        // dedupe identical (queryImageId, candidateImageId) keeping highest score
        const pairBest = new Map<string, ChainedCandidateMatch["bestPairs"][number]>();
        for (const p of data.pairs) {
            const key = `${p.queryImageId ?? "text"}::${p.candidateImageId ?? "text"}`;
            const prev = pairBest.get(key);
            if (!prev || p.combinedSim > prev.combinedSim) {
                pairBest.set(key, p);
            }
        }

        const sortedPairs = Array.from(pairBest.values()).sort(
            (a, b) => b.combinedSim - a.combinedSim
        );
        if (sortedPairs.length === 0) continue;

        const maxPairScore = sortedPairs[0]!.combinedSim;
        const top2 = sortedPairs.slice(0, 2);
        const meanTop2 = top2.reduce((acc, p) => acc + p.combinedSim, 0) / top2.length;

        const combinedScore = sortedPairs.length >= 2
            ? 0.70 * maxPairScore + 0.30 * meanTop2
            : maxPairScore;

        candidates.push({
            candidateReportId,
            combinedScore,
            maxPairScore,
            bestPairs: sortedPairs.slice(0, 6),
        });
    }

    return candidates.sort((a, b) => b.combinedScore - a.combinedScore);
}
