from typing import Any

from dify_plugin import ToolProvider


class ArlProtocolProvider(ToolProvider):
    def _validate_credentials(self, credentials: dict[str, Any]) -> None:
        # The ARL Agent API is public and needs no key.
        return None
