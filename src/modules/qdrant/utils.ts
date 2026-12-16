import { createHash } from "crypto";

function hashVector(vector: number[]) {
    return createHash("sha256")
        .update(JSON.stringify(vector))
        .digest("hex");
}

function hashText(text: string) {
    return createHash("sha256")
        .update(text)
        .digest("hex");
}

export { hashVector, hashText };