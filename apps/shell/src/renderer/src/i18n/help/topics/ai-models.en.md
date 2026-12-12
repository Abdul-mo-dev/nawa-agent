<!-- Modified for Nawa: remove hosted-service integration guidance. -->

# AI models and settings

## Providers and models

Open Settings from the navigation rail, then choose the **AI & Models** tab in its separate window to configure chat models and keys:

- **Custom endpoints (BYOK)**: Settings ▸ AI & Models takes a base URL and API key per protocol — OpenAI-compatible, Anthropic, Gemini, DeepSeek, DashScope (qwen) and more. Keys are stored in the app's settings file on this machine and sent only in request headers.
- A different model can be picked per capability: chat/generation, image generation, image analysis.
- **Connection test**: verify endpoint reachability and model visibility before saving.
- Base URLs may carry a path and query string (gateway-style); endpoint paths are appended correctly.

## CLI integration (Codex-class)

- Settings accept a local CLI program path (non-ASCII home directories and a ~ prefix work; ~ is expanded automatically); Detect models probes the CLI's available models.
- Validation checks existence only — no charset restrictions.

## When changes apply

- Model and endpoint changes apply immediately; an in-flight conversation keeps the old configuration until its next turn.
