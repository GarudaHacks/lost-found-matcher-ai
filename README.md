# Lost & Found Matcher

To help match lost and found items so humans can reunite with their items without too much stress. Built with love and experience from organising events of ~600+ people, which makes a lost item a logistical nightmare. 

This lost and found matcher is trusted to be [Garuda Hacks](https://github.com/garudahacks)' matching system for their next hackathon, at Garuda Hacks 8.0. 

## How does it work? 
### Stage 1: Local Pass
Preprocessing on the image will be done in this stage to give it a better chance of being recognised, with auto-rotating based on the EXIF data, computing dHash for comparison, and uploading the picture to S3 storage. 

`RMBG-1.4` is run with a soft mask (so items attached to the main object don’t get cleared off also), places the item on a neutral grey, and normalises the lighting before the embedding process. 

`DINOv2-base` at `768-d` is used to look for scratches and some unique traits; then `SigLIP 2` at `768-d` is used for lighting-invariant matching and for its **text-to-photo** search, so text can also search the photo. 

Every picture uploaded will get its own Qdrant point, which is grouped by its `report_id` via the `queryGroups` + RRF. 

### Stage 2: Data Enrichment
It uses `@elysia/cron` to run every 15 mins, and uses the `Flex` mode on the Google AI Studio to get 50% off at inference. This stage uses `gemini-3.5-flash-lite` to extract identification features from the image and uses `gemini-embedding-2` to put inside Qdrant’s `attribute_text` vector and trigger the wide-hit sweep against eligible opposite-type reports. 

### Stage 3: Pair Screening
This stage uses `gemini-decision-2` to figure out the mismatches between images and whether they’re a good pair candidate or not for the next stage. 

### Stage 4: AI Analysis Judge
It compares up to 3 best-matching high-res photos per side and the user descriptions associated with it. It also generates 1-2 verification questions for the front desk verification in-person to know whether the item belonged to the said owner or not. This runs on `flex` mode on default with (1-15 mins target, 50% off >.<). 

## How do you manage the data?
Once an item marked with `CLAIMED`, they’re automatically hidden and their associated data are deleted. This is WHY that this acts as an internal matching tool **ON TOP of the PREEXISTING IMPLEMENTATION**. 


## How to start?
### 1. What do I need?
| Framework/Tools | Version |
| --- | --- |
| Bun | >= 1.3  | 
| PostgreSQL | >= 18.4 |
| QDrant Cloud | | 
| Cloudflare R2/S3 Compatible Storage ||
| Google AI Studio API Key ||

### 2. Install & Configure env
```bash
bun install
cp secret/.env.example secret/.env
```

Fill the `secret/.env` with your credentials values. 

### 3. Add the local ONNX models
Follow [models/readme.md](models/readme.md) and place your ONNX weights in the `models/` folder!

then run this: 
```bash
bun run scripts/fetch-siglip2-tokenizer.ts
```

### 4. Run the server

When you set the `ENVIRONMENT=development` in the `secret/.env`, interactive scalar openAPI will be live at `http://localhost:<API_PORT>/api/openapi`


Made with love uwu meow ❤️
