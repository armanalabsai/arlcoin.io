"""check_verdict: the request sent to the Agent API and the answer handed back. No network."""

import pytest

from arl_protocol import ArlError, Verdict, check_verdict

H = lambda n: "0x" + format(n, "064x")  # noqa: E731

ANSWER = {
    "chainId": 8453,
    "block": "63303353",
    "evaluator": "0xb4e5957Db8A5718c5ed30249570dB11CD7A3d6b0",
    "threshold": 2,
    "minStake": "100000000000000000000",
    "outcome": "approved",
    "approvals": ["0x1111111111111111111111111111111111111111", "0x2222222222222222222222222222222222222222"],
    "rejections": [],
    "ignored": [{"signer": "0x3333333333333333333333333333333333333333", "reason": "stake below minimum"}],
}


def test_sends_the_request_and_reads_the_answer():
    sent = []
    v = check_verdict(
        [{"version": "arl-attestation/1"}],
        request_id=H(1),
        spec_hash=H(2),
        deliverable=H(3),
        min_stake=10**20,
        not_before=1_800_000_000,
        post=lambda url, body: sent.append((url, body)) or ANSWER,
    )
    url, body = sent[0]
    assert url == "https://arlcoin.io/api/v1/verdicts/check"
    assert body["requestId"] == H(1) and body["specHash"] == H(2) and body["deliverable"] == H(3)
    assert body["minStake"] == "100000000000000000000" and body["token"] == "ARL"
    assert "threshold" not in body
    assert body["notBefore"] == "1800000000"
    assert isinstance(v, Verdict)
    assert v.outcome == "approved" and len(v.approvals) == 2
    assert v.block == 63_303_353 and v.min_stake == 10**20
    assert v.ignored[0]["reason"] == "stake below minimum"


@pytest.mark.parametrize(
    "kwargs",
    [
        {"request_id": "0x12"},
        {"spec_hash": "not hex"},
        {"token": "ETH"},
        {"not_before": -1},
        {"not_before": True},
    ],
)
def test_refuses_bad_input_before_any_request(kwargs):
    args = {"request_id": H(1), "spec_hash": H(2), "deliverable": H(3)} | kwargs
    with pytest.raises(ArlError):
        check_verdict([], post=lambda *_: pytest.fail("no request expected"), **args)


def test_refuses_more_than_64_signatures():
    with pytest.raises(ArlError):
        check_verdict([{}] * 65, request_id=H(1), spec_hash=H(2), deliverable=H(3), post=lambda *_: ANSWER)
