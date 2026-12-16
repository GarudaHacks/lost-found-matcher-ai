import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const TARGET_DIR = "models/siglip2-onnx/tokenizer";
const BASE_URL = "https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/main";
const FILES = ["tokenizer.json", "tokenizer_config.json", "special_tokens_map.json"];

async function main() {
    await mkdir(TARGET_DIR, { recursive: true });
    for (const file of FILES) {
        const url = `${BASE_URL}/${file}`;
        const res = await fetch(url);
        if (!res.ok) {
            throw new Error(`failed 2 fetch ${file}: ${res.status} ${res.statusText}`);
        }
        const buf = await res.arrayBuffer();
        await writeFile(join(TARGET_DIR, file), Buffer.from(buf));
        console.log(`saved ${join(TARGET_DIR, file)} (${buf.byteLength} bytes)`);
    }
}

main().catch((err) => {
    console.error("failed to download the tokenizer", err);
    process.exit(1);
});
