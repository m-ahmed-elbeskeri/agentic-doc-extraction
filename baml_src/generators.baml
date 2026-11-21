// Code generation for the typed BAML client used by `vlm.provider: baml`.
// Regenerate after editing any .baml file:   make baml   (= baml-cli generate)
generator target {
  output_type "python/pydantic"
  output_dir "../src/agentic_extractor/vlm"
  version "0.226.3"
  default_client_mode sync
}
