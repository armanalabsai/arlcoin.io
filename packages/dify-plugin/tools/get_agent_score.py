from collections.abc import Generator
from typing import Any

from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage

try:
    from tools import _api
except ImportError:  # pragma: no cover
    import _api  # type: ignore


class GetAgentScoreTool(Tool):
    def _invoke(self, tool_parameters: dict[str, Any]) -> Generator[ToolInvokeMessage, None, None]:
        agent_id = str(tool_parameters.get("agent_id", "")).strip()
        if not _api.AGENT_ID.match(agent_id):
            yield self.create_text_message("Agent ID must be a whole number.")
            return
        yield self.create_json_message(_api.get(f"/agents/{agent_id}/score"))
