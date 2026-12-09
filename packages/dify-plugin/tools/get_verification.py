from collections.abc import Generator
from typing import Any

from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage

try:
    from tools import _api
except ImportError:  # pragma: no cover
    import _api  # type: ignore


class GetVerificationTool(Tool):
    def _invoke(self, tool_parameters: dict[str, Any]) -> Generator[ToolInvokeMessage, None, None]:
        request_id = str(tool_parameters.get("request_id", "")).strip()
        if not _api.REQUEST_ID.match(request_id):
            yield self.create_text_message("Request ID must be 0x followed by 64 hex characters.")
            return
        yield self.create_json_message(_api.get(f"/verifications/{request_id}"))
