"""Optional server transport. Never reads the Mac user's ChatGPT session."""
import json
import os
from pathlib import Path
import re
import sys
import urllib.error
import urllib.request

import review
from workflow import NoRedirect, StorageError

ENDPOINT = "https://api.openai.com/v1/responses"
MAX_RESPONSE = 512 * 1024


def response_text(reply):
    """Read only completed assistant messages, never reasoning or tool calls."""
    if not isinstance(reply, dict) or reply.get("status") != "completed" or reply.get("error"):
        raise ValueError("incomplete response")
    chunks = []
    for item in reply.get("output", []):
        if item.get("type") != "message" or item.get("role") != "assistant":
            continue
        if item.get("status", "completed") != "completed":
            raise ValueError("partial message")
        for part in item["content"]:
            if part.get("type") != "output_text":
                raise ValueError("unsupported content")
            chunks.append(part["text"])
    text = "\n".join(chunks).strip()
    if not text or "\x00" in text:
        raise ValueError("empty or invalid response")
    text.encode("utf-8")
    return text


class OpenAIReview:
    snapshot = staticmethod(review.snapshot)
    attachment = staticmethod(review.attachment)

    def __init__(self, key, model):
        self._key = key
        self.model = model

    @classmethod
    def from_env(cls):
        source = os.getenv("DAB_OPENAI_KEY_FILE", "").strip()
        if source:
            path = Path(source)
            if not path.is_absolute():
                raise StorageError("Для DAB_OPENAI_KEY_FILE нужен абсолютный путь.")
            try:
                key = path.read_text(encoding="ascii").strip()
            except (OSError, UnicodeError):
                raise StorageError("Не удалось прочитать DAB_OPENAI_KEY_FILE.") from None
        else:
            key = os.getenv("OPENAI_API_KEY", "").strip()
        if not re.fullmatch(r"[A-Za-z0-9_.-]{16,1024}", key):
            raise StorageError("Проверьте DAB_OPENAI_KEY_FILE или OPENAI_API_KEY.")
        model = os.getenv("DAB_OPENAI_MODEL", "gpt-5.4-mini").strip()
        if not re.fullmatch(r"[a-zA-Z0-9_.-]{1,96}", model):
            raise StorageError("Проверьте DAB_OPENAI_MODEL.")
        return cls(key, model)

    def enabled(self):
        return True

    def _request(self, packet, follow):
        content = [{"type": "input_text", "text": json.dumps(packet["data"], ensure_ascii=False)}]
        content.extend(packet["files"])
        payload = {
            "model": self.model, "store": False,
            "instructions": packet["instructions"],
            "input": [{"role": "user", "content": content}],
            "max_output_tokens": 512 if follow else 1800,
        }
        request = urllib.request.Request(
            ENDPOINT, data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
            headers={"Authorization": "Bearer " + self._key, "Content-Type": "application/json"},
        )
        # A fresh opener per request, isolated from Telegram. Never follow redirects.
        try:
            with urllib.request.build_opener(NoRedirect()).open(request, timeout=16 if follow else 45) as response:
                raw = response.read(MAX_RESPONSE + 1)
            if len(raw) > MAX_RESPONSE:
                raise ValueError("response too large")
            return {"text": response_text(json.loads(raw))}
        except urllib.error.HTTPError as exc:
            exc.close()
            raise StorageError("OpenAI API · HTTP " + str(exc.code)) from None
        except (OSError, ValueError, TypeError, KeyError, AttributeError, RecursionError):
            raise StorageError("OpenAI API · нет соединения или ответ не завершён.") from None

    def run(self, inputs, load):
        try:
            return review.process(inputs, load, self.enabled, self._request)
        except StorageError as exc:
            # No request, response, candidate identifiers or provider error bodies in logs.
            print(str(exc), file=sys.stderr, flush=True)
            return None

    def check(self):
        # Explicit command only. No Telegram, SQLite, resume or candidate data.
        packet = {"instructions": "Return only the exact text OK.",
                  "data": {"example": "Вымышленный пример для проверки связи"}, "files": []}
        if self._request(packet, True)["text"] != "OK":
            raise StorageError("OpenAI API · неожиданный результат проверки.")
