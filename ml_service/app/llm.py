from __future__ import annotations

import json
import re
from typing import Protocol, TypeVar

import httpx
from pydantic import BaseModel, ValidationError

from app.config import Settings

T = TypeVar("T", bound=BaseModel)


class StructuredLLMProvider(Protocol):
    def generate_structured(
        self, system_prompt: str, user_prompt: str, response_model: type[T]
    ) -> T: ...


class ProviderError(RuntimeError):
    """A provider request failed or returned output that did not match its contract."""


class HttpStructuredProvider:
    def __init__(
        self,
        base_url: str,
        model: str,
        timeout_seconds: float,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout_seconds = timeout_seconds
        self.transport = transport

    def _json_request(
        self, url: str, body: dict[str, object], headers: dict[str, str] | None = None
    ) -> dict[str, object]:
        try:
            with httpx.Client(timeout=self.timeout_seconds, transport=self.transport) as client:
                response = client.post(url, json=body, headers=headers)
                response.raise_for_status()
                result = response.json()
        except (httpx.HTTPError, json.JSONDecodeError) as exc:
            raise ProviderError("The configured LLM provider request failed") from exc
        if not isinstance(result, dict):
            raise ProviderError("The configured LLM provider returned an invalid response")
        if not isinstance(result, dict):
            raise ProviderError("The configured LLM provider returned an invalid response")
        return result

    @staticmethod
    def _parse(content: object, response_model: type[T]) -> T:
        if not isinstance(content, str):
            raise ProviderError("The configured LLM provider returned no structured content")
        text = content.strip()
        # Some models wrap JSON in markdown fences or reasoning tags. Strip them.
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL | re.IGNORECASE)
        if text.startswith("```"):
            text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
            text = re.sub(r"\s*```$", "", text)
        # Keep only the outermost JSON object when extra prose surrounds it.
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end != -1 and end > start:
            text = text[start : end + 1]
        try:
            return response_model.model_validate_json(text)
        except ValidationError as exc:
            raise ProviderError("The configured LLM provider returned invalid structured output") from exc

    def _prompts(self, system_prompt: str, user_prompt: str, response_model: type[T]) -> tuple[str, str]:
        schema = json.dumps(response_model.model_json_schema(), ensure_ascii=True)
        return (
            f"{system_prompt}\n\nReturn only JSON matching this schema:\n{schema}",
            user_prompt,
        )


class OpenAIProvider(HttpStructuredProvider):
    def __init__(
        self, settings: Settings, transport: httpx.BaseTransport | None = None
    ) -> None:
        if settings.openai_api_key is None:
            raise ProviderError("OPENAI_API_KEY is required when LLM_PROVIDER=openai")
        super().__init__(
            settings.openai_base_url,
            settings.llm_model or "gpt-4o-mini",
            settings.llm_timeout_seconds,
            transport,
        )
        self.api_key = settings.openai_api_key.get_secret_value()

    def generate_structured(
        self, system_prompt: str, user_prompt: str, response_model: type[T]
    ) -> T:
        system, user = self._prompts(system_prompt, user_prompt, response_model)
        result = self._json_request(
            f"{self.base_url}/chat/completions",
            {
                "model": self.model,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "response_format": {"type": "json_object"},
                "temperature": 0,
            },
            {"Authorization": f"Bearer {self.api_key}"},
        )
        choices = result.get("choices")
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise ProviderError("The configured LLM provider returned no completion")
        message = choices[0].get("message")
        content = message.get("content") if isinstance(message, dict) else None
        return self._parse(content, response_model)


class GeminiProvider(HttpStructuredProvider):
    def __init__(
        self, settings: Settings, transport: httpx.BaseTransport | None = None
    ) -> None:
        if settings.gemini_api_key is None:
            raise ProviderError("GEMINI_API_KEY is required when LLM_PROVIDER=gemini")
        super().__init__(
            settings.gemini_base_url,
            settings.llm_model or "gemini-2.0-flash",
            settings.llm_timeout_seconds,
            transport,
        )
        self.api_key = settings.gemini_api_key.get_secret_value()

    def generate_structured(
        self, system_prompt: str, user_prompt: str, response_model: type[T]
    ) -> T:
        system, user = self._prompts(system_prompt, user_prompt, response_model)
        result = self._json_request(
            f"{self.base_url}/models/{self.model}:generateContent",
            {
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": user}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0},
            },
            {"x-goog-api-key": self.api_key},
        )
        candidates = result.get("candidates")
        if not isinstance(candidates, list) or not candidates or not isinstance(candidates[0], dict):
            raise ProviderError("The configured LLM provider returned no completion")
        content = candidates[0].get("content")
        parts = content.get("parts") if isinstance(content, dict) else None
        text = parts[0].get("text") if isinstance(parts, list) and parts and isinstance(parts[0], dict) else None
        return self._parse(text, response_model)


class OllamaProvider(HttpStructuredProvider):
    def __init__(
        self, settings: Settings, transport: httpx.BaseTransport | None = None
    ) -> None:
        super().__init__(
            settings.ollama_base_url,
            settings.llm_model or "llama3.2",
            settings.llm_timeout_seconds,
            transport,
        )

    def generate_structured(
        self, system_prompt: str, user_prompt: str, response_model: type[T]
    ) -> T:
        system, user = self._prompts(system_prompt, user_prompt, response_model)
        result = self._json_request(
            f"{self.base_url}/api/chat",
            {
                "model": self.model,
                "messages": [
                    {"role": "system", "content": system},
                    {"role": "user", "content": user},
                ],
                "format": "json",
                "stream": False,
                # Thinking models such as qwen3 spend most of the timeout on reasoning tokens.
                # The answer must be JSON only, so disable thinking for a fast, bounded call.
                "think": False,
                # Keep the model in memory between the intent and answer calls.
                "keep_alive": "30m",
                # Safety cap on output tokens. If the cap cuts the JSON short, parsing fails,
                # so the prompt asks for a short answer and this stays above the needed size.
                "options": {"temperature": 0, "num_predict": 900},
            },
        )
        message = result.get("message")
        content = message.get("content") if isinstance(message, dict) else None
        return self._parse(content, response_model)


def create_llm_provider(settings: Settings) -> StructuredLLMProvider:
    providers: dict[str, type[HttpStructuredProvider]] = {
        "openai": OpenAIProvider,
        "gemini": GeminiProvider,
        "ollama": OllamaProvider,
    }
    provider = providers.get(settings.llm_provider)
    if provider is None:
        raise ValueError(f"Unsupported LLM_PROVIDER: {settings.llm_provider}")
    return provider(settings)
