// Default client. At runtime the adapter swaps in a client built from the app config
// (vlm.baml_provider / vlm.model / vlm.base_url) via a ClientRegistry, so these are only
// used when calling the functions directly (e.g. from the BAML playground).
client<llm> Claude {
  provider anthropic
  options {
    model "claude-opus-5-5"
    api_key env.ANTHROPIC_API_KEY
    max_tokens 16000
  }
}

client<llm> LocalOllama {
  provider "openai-generic"
  options {
    base_url "http://localhost:11434/v1"
    model "qwen2.5vl:7b"
  }
}
