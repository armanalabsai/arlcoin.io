import re
from typing import Any

import requests

API = "https://arlcoin.io/api/v1"
TIMEOUT = 20
AGENT_ID = re.compile(r"^[0-9]{1,78}$")
ADDRESS = re.compile(r"^0x[0-9a-fA-F]{40}$")
REQUEST_ID = re.compile(r"^0x[0-9a-fA-F]{64}$")
COMMIT = re.compile(r"^[0-9a-f]{40}$")
REPO = re.compile(r"^https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/?$")
RUNTIMES = {"node", "npm", "python", "pytest"}


def get(path: str) -> dict[str, Any]:
    r = requests.get(f"{API}{path}", timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()


def post(path: str, body: dict[str, Any]) -> dict[str, Any]:
    r = requests.post(f"{API}{path}", json=body, timeout=TIMEOUT)
    r.raise_for_status()
    return r.json()
