import {
    ATTRIBUTE_VECTOR_NAME,
    COLLECTION_NAME,
    DENSE_VECTOR_NAME,
    SIGLIP2_VECTOR_NAME,
    VECTOR_DIMENSION,
    qdrant,
} from "./client";
import {
    countReportPointsInQdrant,
    deleteReportsFromQdrant,
    ensureQdrantCollection,
    pingQdrantKeepAlive,
    queryChainedMultiImage,
    readDenseVectorSize,
    updateReportEnrichmentInQdrant,
    upsertImagePoints,
    upsertTextOnlyReportPoint,
} from "./func";
import type {
    ChainedCandidateMatch,
    ChainedImageQueryInput,
    QdrantPointPayload,
} from "./func";
import { hashText, hashVector } from "./utils";

export {
    ATTRIBUTE_VECTOR_NAME,
    COLLECTION_NAME,
    DENSE_VECTOR_NAME,
    SIGLIP2_VECTOR_NAME,
    VECTOR_DIMENSION,
    countReportPointsInQdrant,
    deleteReportsFromQdrant,
    ensureQdrantCollection,
    hashText,
    hashVector,
    pingQdrantKeepAlive,
    qdrant,
    queryChainedMultiImage,
    readDenseVectorSize,
    updateReportEnrichmentInQdrant,
    upsertImagePoints,
    upsertTextOnlyReportPoint,
};

export type { ChainedCandidateMatch, ChainedImageQueryInput, QdrantPointPayload };
