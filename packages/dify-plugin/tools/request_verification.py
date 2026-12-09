from collections.abc import Generator
from typing import Any

from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage

try:
    from tools import _api
except ImportError:  # pragma: no cover
    import _api  # type: ignore


class RequestVerificationTool(Tool):
    def _invoke(self, tool_parameters: dict[str, Any]) -> Generator[ToolInvokeMessage, None, None]:
        repository = str(tool_parameters.get("repository", "")).strip()
        commit = str(tool_parameters.get("commit", "")).strip().lower()
        runtime = str(tool_parameters.get("runtime") or "node").strip()
        if not _api.REPO.match(repository):
            yield self.create_text_message("Repository must be a public https://github.com/owner/repo URL.")
            return
        if not _api.COMMIT.match(commit):
            yield self.create_text_message("Commit must be the full 40-character commit id.")
            return
        if runtime not in _api.RUNTIMES:
            yield self.create_text_message("Tests must be one of node, npm, python or pytest.")
            return
        body: dict[str, Any] = {"repository": repository.rstrip("/"), "commit": commit, "runtime": runtime}
        directory = str(tool_parameters.get("directory") or "").strip()
        if directory:
            body["directory"] = directory
        yield self.create_json_message(_api.post("/verifications", body))
