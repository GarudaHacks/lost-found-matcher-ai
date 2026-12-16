import { R2_BUCKET_NAME, r2 } from "./client";
import {
    buildReportImageKey,
    checkR2Health,
    deleteReportImage,
    deleteReportImages,
    downloadReportImage,
    reportImageExists,
    uploadReportImage,
} from "./func";

export {
    R2_BUCKET_NAME,
    buildReportImageKey,
    checkR2Health,
    deleteReportImage,
    deleteReportImages,
    downloadReportImage,
    r2,
    reportImageExists,
    uploadReportImage,
};
