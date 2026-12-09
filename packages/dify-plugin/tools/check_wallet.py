from collections.abc import Generator
from typing import Any

from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage

try:
    from tools import _api
except ImportError:  # pragma: no cover
    import _api  # type: ignore


class CheckWalletTool(Tool):
    def _invoke(self, tool_parameters: dict[str, Any]) -> Generator[ToolInvokeMessage, None, None]:
        wallet = str(tool_parameters.get("wallet", "")).strip()
        if not _api.ADDRESS.match(wallet):
            yield self.create_text_message("Enter a 0x address of 40 hex characters.")
            return
        data = _api.get(f"/agents/by-wallet/{wallet}")
        data["has_record"] = bool(data.get("agents"))
        yield self.create_json_message(data)
