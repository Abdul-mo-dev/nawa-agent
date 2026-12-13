# Windows installation and default runtime setup

The Windows installer launches Nawa after installation. After the welcome tour, a new installation offers **Set up Nawa**. The same controls are available under **Settings → AI & Models → Setup tab → Default models and dependencies**. Existing installations with saved local profiles are not prompted to replace them.

Nawa **0.11.4** separates the setup downloads. Select any combination of **Chat model**, **Embedding model**, **Download and use llama.cpp**, and **Office conversion**. The chat model includes its template in the GGUF. Embeddings include their projector. Select **DFlash drafter for faster chat** to download the optional 737 MB BF16 drafter with the chat model. You can download either model without the other or without llama.cpp, and can install llama.cpp without any model weights. Only the selected components are downloaded. Model-only downloads do not install the Microsoft runtime or run CUDA checks.

An existing configured executable leaves llama.cpp unchecked by default. Keep it unchecked to reuse that executable, or check it to download and use the selected CUDA/CPU/Vulkan runtime. Starting models and using them as defaults apply only to the selected roles. If llama.cpp is neither installed nor selected, those actions are disabled; download the models now and configure a runtime later under **Local models**. Installing only embeddings leaves the chat connection unchanged, and vice versa.

Choose **Install and set up** to download your selected components and create commands for the selected model roles. This is an online setup: weights are downloaded separately from the NSIS installer. The chat model is about 3.7 GB. Embeddings and their projector total about 865 MB. Selecting everything can require 12 GiB of disk space; 16 GB RAM is recommended for local chat. The installed local services work offline. **CUDA is the default** runtime choice, using b11541 CUDA 12.4 on Windows x64; ARM64 uses CUDA 13.4. When llama.cpp is selected, setup downloads matching CUDA DLLs beside llama-server, so a separate CUDA toolkit is not needed. A compatible NVIDIA GPU/driver is required for CUDA; setup checks GPU detection before configuring that runtime. CPU and Vulkan remain selectable alternatives. Nawa does not install graphics drivers.

## Installed components

| Component          | Installation and configuration                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Chat               | Unsloth’s NVIDIA Nemotron 3.5 Bolt E4B UD-IQ3_XXS GGUF and a saved `NVIDIA-Nemotron-3.5-Bolt-E4B` chat profile                                                                                                |
| Embeddings         | EmbeddingGemma 2 Q8_0 GGUF and its matching Q8_0 multimodal projector, with a saved `embeddinggemma-2` profile                                                                                                |
| llama.cpp          | Pinned b11541 Windows x64 or ARM64 CUDA/CPU/Vulkan binaries and matching CUDA libraries when selected; the saved executable is reused when llama.cpp is unchecked                                             |
| Microsoft runtime  | Checked for the required Windows runtime DLLs; the official Microsoft redistributable is downloaded when missing. Windows requests administrator permission for this shared system component                  |
| Office conversion  | Existing LibreOffice is reused. Otherwise the verified official MSI is extracted as an administrative image into Nawa's private dependency directory. It does not register another default Office application |
| OCR                | Nawa's Windows OCR helper is already bundled. Windows supplies the recognition languages; **Manage OCR languages** opens Windows Settings to install additional supported language features                   |
| Other native tools | PDFium, image codecs, the spreadsheet sidecar, SQLite and editor runtimes are already included. End users do not need Node.js, npm, Rust, Python, Microsoft Office or the Windows SDK                         |

The Nemotron profile uses the embedded Jinja template, a context of 65,536 tokens in one slot, batch 2,048 / microbatch 512, Q8_0 KV caches (8 GiB RAM cache), all GPU layers, and the recommended sampling values of 1.0 for temperature and 0.95 for top-p (`--top-k 0`, `--min-p 0`). It enables reasoning (auto format) with an 8,192-token budget and caps generation at 16,384 tokens. Nawa binds the server to localhost (`127.0.0.1`) and launches the downloaded GGUF by path, so no `-hf` download shorthand is needed. [Nemotron quick start and model settings](https://huggingface.co/unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF#quick-start-guide)

DFlash adds the matching BF16 drafter path (`Nemotron-3.5-Bolt-E4B-DFlash-BF16.gguf`), the `draft-dflash` mode, a maximum of seven draft tokens and GPU offload for the drafter. Its extra model file is optional and the chat profile works without it. Stop the model in Local Models before changing its drafter configuration. [DFlash command](https://huggingface.co/unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF#with-dflash-drafter)

The embedding command uses context 8,192, batch 2,048, microbatch 512, one parallel slot, automatic GPU layers, F32 KV caches, `--embedding` and its absolute `--mmproj` path. The connection uses the EmbeddingGemma 2 retrieval prefixes. Actual request embeddings are text extracted by Nawa; downloading the projector does not add image/video ingestion to Nawa's RAG pipeline.

Profiles prefer ports 8080 and 8086 on `127.0.0.1`. Occupied or already-assigned ports are skipped. **Start selected models now and when Nawa opens** controls starting and autostart; **Use selected models as Nawa defaults** changes only the selected roles. Installing the new default from Settings adds the Nemotron profile and keeps saved Gemma profiles available in Local Models. A changed embedding connection requires re-indexing affected source files.

## Storage and recovery

Files live under Nawa's per-user data directory:

- `local-models/defaults-v1`: the model weights and embedding projector.
- `local-models/engines/default-b11541-*`: managed llama.cpp executable and libraries.
- `local-models/settings-v1.json`: saved model profiles, including all command arguments.
- `dependencies/libreoffice-26.8.1`: app-managed Office conversion, including its upstream licenses.
- `setup`: download cache, setup state, `third-party-sources.json`, `chat.command.json`, `embedding.command.json`, and `Start-chat.ps1` / `Start-embedding.ps1` launchers. These PowerShell launchers read their argument arrays as data and preserve paths containing spaces.

Use the in-app Start/Stop controls while Nawa is running; the standalone launchers use the same ports and cannot run simultaneously with the corresponding managed servers. Nawa stops only model processes it starts. Closing settings keeps running model servers alive.

Downloads stream to `.part` files, support HTTP Range resumption and check their pinned size and SHA-256 before publication. Canceling preserves resumable bytes. Retrying reuses verified files and preserves customized saved profiles. A connection activation failure can be retried with **Use installed models** without downloading the weights again. Model and converter files are stored outside the application installation directory so an application update does not replace them.

The downloadable assets are pinned in [assets.ts](../apps/shell/src/main/runtime-setup/assets.ts). Update their URL, size and digest together when upgrading. Model downloads use pinned Hugging Face commits and published LFS hashes. LibreOffice uses its archived 26.8.1.1 MSI, with SHA-256 published by The Document Foundation. No third-party installers or model files are embedded in Nawa's executable.

## Sources and licenses

- [NVIDIA Nemotron 3.5 Bolt E4B UD-IQ3_XXS GGUF](https://huggingface.co/unsloth/NVIDIA-Nemotron-3.5-Bolt-E4B-GGUF/blob/main/NVIDIA-Nemotron-3.5-Bolt-E4B-UD-IQ3_XXS.gguf) and its optional [DFlash BF16 drafter](https://huggingface.co/nvidia/NVIDIA-Nemotron-3.5-Bolt-E4B-4GB-DFlash/blob/main/Nemotron-3.5-Bolt-E4B-DFlash-BF16.gguf) use OpenMDW 1.1.
- [EmbeddingGemma 2 GGUF and projector](https://huggingface.co/ggml-org/embeddinggemma-2-GGUF): Apache 2.0.
- [llama.cpp b11541](https://github.com/ggml-org/llama.cpp/releases/tag/b11541): MIT; the downloaded distribution retains its included notices.
- CUDA runtime libraries are downloaded from that same pinned release, retain included notices, and are subject to [NVIDIA's CUDA license](https://docs.nvidia.com/cuda/eula/index.html).
- [LibreOffice licenses](https://www.libreoffice.org/about-us/licenses/): upstream licensing applies to the separately downloaded converter. It is not added to Nawa's shipped npm runtime; the permissive-only npm dependency gate is unchanged.
- [Microsoft Visual C++ Redistributable](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist): distributed and installed under Microsoft's terms.

Automatic dependency installation currently targets Windows x64 and ARM64. macOS and Linux retain their existing model connections and platform installation workflows. MyAgent remains optional and separately managed; this setup does not install or modify MyAgent.Server.
