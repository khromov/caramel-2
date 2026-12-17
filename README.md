# Caramel-2 (WebGPU)

![Caramel-2 WebGPU](webgpu/static/og.png)

A browser WebGPU port of [Caramel-2](https://github.com/naklecha/caramel-2), the 1.1B text-to-speech model by [Cloudy](https://cloudy.so).

The model runs locally on your GPU with custom WGSL shaders and a small WebAssembly module for tokenization and RNG. No server required; nothing leaves your device.

**[Try it in your browser](https://khromov.github.io/caramel-2/)** (requires a WebGPU-capable browser such as Chrome or Edge).

## Model weights

Weights are fetched directly from Hugging Face on first run and cached locally in the browser (OPFS). You can pick between two formats in the UI:

- **Reference (bf16):** the official weights from [naklecha/caramel-2](https://huggingface.co/naklecha/caramel-2) (~2.4 GB download, ~2 GB GPU memory). Matches the upstream `caramel.py` output.
- **Fast (int8):** an optional 8-bit quantized version from [skhromov/caramel-2-int8](https://huggingface.co/skhromov/caramel-2-int8) (~1.5 GB download, ~1.1 GB GPU memory). Smaller and slightly faster, with near-identical output.

Both share the config, tokenizer, vocoder, and voice files from the official repo.

## Run locally

```bash
cd webgpu
npm install
npm run dev
```

See [webgpu/README.md](webgpu/README.md) for implementation details, benchmarks, and tests. The original Apple Silicon MLX implementation (`caramel.py`, `web.py`) remains untouched in the repo root.

## License

Apache 2.0. Caramel-2 is © Cloudy Softwares Inc. If you share or build on this, keep [LICENSE](LICENSE) and [NOTICE](NOTICE) and credit [Cloudy](https://cloudy.so).
