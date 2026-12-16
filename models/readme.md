# Models

Model files are large and are not included in this repository (partly because I'm fed up with the uploading process). Before running the project, create these folders inside `models/`:

- `rmbg-1.4/`
- `dinov2-base-onnx/`
- `siglip2-onnx/`

Then, download the required ONNX model files manually from their Hugging Face model pages. In particular, place `text_model.onnx` and `vision_model.onnx` in `siglip2-onnx/`:

```text
models/
├── rmbg-1.4/
├── dinov2-base-onnx/
└── siglip2-onnx/
	├── text_model.onnx
	└── vision_model.onnx
```

The model weights are quite heavy, so they are intentionally not downloaded automatically or committed to this repository. Make sure each file is saved in the expected folder and uses the exact filename shown above! Enough said, and happy coding~!