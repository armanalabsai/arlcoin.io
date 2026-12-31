"""Verification without escrow (arl-attestation/1): a platform keeps its own payments and asks
whether enough staked ARL validators approved a deliverable. No key and no RPC needed.

    from arl_protocol import check_verdict

    v = check_verdict(signatures, request_id=rid, spec_hash=spec, deliverable=result)
    if v.outcome == "approved":
        release_your_payment()

`signatures` are the signed verdicts the validators returned (dicts, as JSON gives them). The
Agent API counts one per signer, only those about this request, spec and deliverable, signed for
the ARL verified evaluator, from signers with at least `min_stake` free stake on it at the latest
Base block (docs/verification-service.md).
"""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Callable, Optional

from .client import ArlError
from .score import AGENT_API

Post = Callable[[str, dict], dict]

_BYTES32 = re.compile(r"^0x[0-9a-fA-F]{64}$")


def http_post(url: str, body: dict) -> dict:
    """POST JSON; an API refusal (4xx/5xx) becomes ArlError with its reason."""
    if not url.startswith("https://") and not url.startswith("http://localhost"):
        raise ArlError("the Agent API must be reached over https")
    request = urllib.request.Request(
        url,
        data=json.dumps(body).encode(),
        headers={"user-agent": "arl-protocol-python", "content-type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=60) as response:  # noqa: S310 (checked above)
            return json.loads(response.read())
    except urllib.error.HTTPError as error:
        try:
            reason = json.loads(error.read()).get("error", str(error))
        except Exception:  # pragma: no cover - a non-JSON error body
            reason = str(error)
        raise ArlError(reason) from error


@dataclass(frozen=True)
class Verdict:
    #: "approved" or "rejected" once `threshold` qualified signers agree, else "undecided".
    outcome: str
    approvals: list[str]
    rejections: list[str]
    #: Signatures that did not count, each with its reason.
    ignored: list[dict] = field(default_factory=list)
    evaluator: str = ""
    #: The Base Mainnet block the stakes were read at.
    block: int = 0
    threshold: int = 2
    min_stake: int = 0


def check_verdict(
    signatures: list,
    *,
    request_id: str,
    spec_hash: str,
    deliverable: str,
    threshold: Optional[int] = None,
    min_stake: Optional[int] = None,
    not_before: Optional[int] = None,
    token: str = "ARL",
    api: str = AGENT_API,
    post: Post = http_post,
) -> Verdict:
    """Decides a verdict from the validators' signatures through the Agent API.

    Signatures stay valid, so use a fresh random ``request_id`` for every payment, set
    ``not_before`` to the time (unix seconds) you opened the request, and pay on a verdict once.
    """
    for name, value in (
        ("request_id", request_id),
        ("spec_hash", spec_hash),
        ("deliverable", deliverable),
    ):
        if not isinstance(value, str) or not _BYTES32.match(value):
            raise ArlError(f"{name} must be 32 bytes of hex (0x + 64 characters)")
    if token not in ("ARL", "USDC"):
        raise ArlError("token must be ARL or USDC")
    if not_before is not None and (
        isinstance(not_before, bool) or not isinstance(not_before, int) or not_before < 0
    ):
        raise ArlError("not_before must be unix seconds")
    if len(signatures) > 64:
        raise ArlError("at most 64 signatures")
    body: dict = {
        "signatures": signatures,
        "requestId": request_id,
        "specHash": spec_hash,
        "deliverable": deliverable,
        "token": token,
    }
    if threshold is not None:
        body["threshold"] = threshold
    if min_stake is not None:
        body["minStake"] = str(min_stake)
    if not_before is not None:
        body["notBefore"] = str(not_before)
    r = post(f"{api}/verdicts/check", body)
    return Verdict(
        outcome=r["outcome"],
        approvals=list(r.get("approvals", [])),
        rejections=list(r.get("rejections", [])),
        ignored=list(r.get("ignored", [])),
        evaluator=r.get("evaluator", ""),
        block=int(r.get("block", 0)),
        threshold=int(r.get("threshold", threshold or 2)),
        min_stake=int(r.get("minStake", min_stake or 0)),
    )
