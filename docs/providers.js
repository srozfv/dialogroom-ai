export const providers = {
  openrouter: { label: "OpenRouter", url: "https://openrouter.ai/api/v1/chat/completions", model: "openrouter/free", keys: "https://openrouter.ai/keys" },
  groq: { label: "Groq", url: "https://api.groq.com/openai/v1/chat/completions", model: "openai/gpt-oss-20b", keys: "https://console.groq.com/keys", maxField: "max_completion_tokens" },
  gemini: { label: "Google Gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", model: "gemini-3.1-flash-lite", keys: "https://aistudio.google.com/apikey" },
  cerebras: { label: "Cerebras", url: "https://api.cerebras.ai/v1/chat/completions", model: "gpt-oss-120b", keys: "https://cloud.cerebras.ai/", maxField: "max_completion_tokens" },
  sambanova: { label: "SambaNova", url: "https://api.sambanova.ai/v1/chat/completions", model: "Meta-Llama-3.3-70B-Instruct", keys: "https://cloud.sambanova.ai/" },
  nvidia: { label: "NVIDIA NIM", url: "https://integrate.api.nvidia.com/v1/chat/completions", model: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning", keys: "https://build.nvidia.com/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning" },
  huggingface: { label: "Hugging Face", url: "https://router.huggingface.co/v1/chat/completions", model: "deepseek-ai/DeepSeek-V4.1-Flash", keys: "https://huggingface.co/settings/tokens" },
  cloudflare: { label: "Cloudflare Workers AI", url: "https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1/chat/completions", model: "@cf/meta/llama-3.1-8b-instruct", keys: "https://dash.cloudflare.com/profile/api-tokens", account: true }
};

function providerList() {
  return Object.entries(providers).map(([id, { label, model, keys, account }]) => ({ id, label, model, keys, account: Boolean(account) }));
}
