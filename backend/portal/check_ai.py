"""Synthetic provider test: no participant content and no credential output."""

import httpx
from portal.worker import ai_text, text_ai_config


def main():
    try:
        provider, key, model, _ = text_ai_config()
        print("Provider:", provider)
        print("Model:", model)
        if not key:
            print("API key is not configured in this container")
            return 1
        result = ai_text(
            "Synthetic test only: When is my next study appointment?",
            {"name": "Synthetic connection test"},
        )
        if not result.summary.strip():
            print("AI returned no usable assessment")
            return 1
        print("AI analysis test passed")
        return 0
    except httpx.HTTPStatusError as exc:
        print("Provider HTTP status:", exc.response.status_code)
        print(
            {
                401: "API key rejected",
                403: "Model or account access denied",
                429: "Provider rate or usage limit reached",
            }.get(exc.response.status_code, "Provider request failed")
        )
        retry = exc.response.headers.get("retry-after", "")
        if retry.isdigit():
            print("Retry after seconds:", retry)
        return 1
    except Exception as exc:
        print("Analysis test failed:", type(exc).__name__)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
