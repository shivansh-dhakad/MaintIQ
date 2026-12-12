from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

REPO_ROOT = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Configuration read from the process environment, falling back to the repo-level .env."""

    model_config = SettingsConfigDict(
        env_file=REPO_ROOT / ".env", extra="ignore", case_sensitive=False
    )

    app_env: str = "development"
    log_level: str = "info"
    intelligence_host: str = "127.0.0.1"
    intelligence_port: int = Field(default=8000, ge=1, le=65535)
    redis_url: str
    qdrant_url: str
    qdrant_api_key: str | None = None
    health_probe_timeout_seconds: float = Field(default=2.0, gt=0)
    rag_embedding_model: str = "BAAI/bge-small-en-v1.5"
    rag_embedding_dimensions: int = Field(default=384, ge=1)
    rag_reranker_model: str = "cross-encoder/ms-marco-MiniLM-L-6-v2"
    rag_collection_name: str = "feron_document_chunks"
    rag_max_file_size_bytes: int = Field(default=20_000_000, ge=1)
    rag_min_relevance_score: float = Field(default=0.15, ge=0, le=1)
    llm_provider: str = "ollama"
    llm_model: str | None = None
    llm_timeout_seconds: float = Field(default=240.0, gt=0, le=300)
    openai_api_key: SecretStr | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    gemini_api_key: SecretStr | None = None
    gemini_base_url: str = "https://generativelanguage.googleapis.com/v1beta"
    ollama_base_url: str = "http://127.0.0.1:11434"
    investigation_internal_token: SecretStr | None = None
    investigation_min_evidence_sources: int = Field(default=2, ge=1, le=20)

    @field_validator("llm_provider")
    @classmethod
    def validate_llm_provider(cls, value: str) -> str:
        value = value.strip().lower()
        if value not in {"openai", "gemini", "ollama"}:
            raise ValueError("LLM_PROVIDER must be openai, gemini, or ollama")
        return value

    @field_validator(
        "openai_api_key",
        "gemini_api_key",
        "investigation_internal_token",
        mode="before",
    )
    @classmethod
    def empty_secrets_are_unset(cls, value: object) -> object:
        return None if value == "" else value

    @field_validator("investigation_internal_token")
    @classmethod
    def require_internal_token_entropy(cls, value: SecretStr | None) -> SecretStr | None:
        if value is not None and len(value.get_secret_value()) < 32:
            raise ValueError("INVESTIGATION_INTERNAL_TOKEN must contain at least 32 characters")
        return value

    @model_validator(mode="after")
    def require_internal_token_in_production(self) -> Settings:
        if self.app_env == "production" and self.investigation_internal_token is None:
            raise ValueError("INVESTIGATION_INTERNAL_TOKEN is required in production")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()  # type: ignore[call-arg]
