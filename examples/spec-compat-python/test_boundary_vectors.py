"""Offline CI regression on the independent checker; no SDK or network needed."""
import json
from pathlib import Path

import pytest

from boundary_report import compare, independent

DOC = json.loads((Path(__file__).parent / "boundary-vectors.json").read_text(encoding="utf-8"))
CASES = DOC["cases"]


def test_inventory_and_observation_schema():
    assert len(CASES) >= 20
    assert len({c["id"] for c in CASES}) == len(CASES)
    assert {c["format"] for c in CASES} == {"task", "proof"}
    assert all(len(c["readings"]) >= 2 and c["proposed_rule"] for c in CASES)
    assert all(c["observed"]["python"]["validation"] == "not_implemented_by_hash_api" for c in CASES)


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["id"])
def test_recorded_independent_result(case):
    assert independent(case) == case["observed"]["independent"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["id"])
def test_same_stage_comparison(case):
    observed = case["observed"]
    assert compare(observed["typescript"], observed["python"]) == observed["hash_agreement"]
    for result in (observed["typescript"]["raw_hash"], observed["python"]["raw_hash"]):
        if result["status"] == "ok":
            assert len(result["hash"]) == 66 and result["hash"].startswith("0x")


def test_raw_spellings_preserved():
    rows = {c["id"]: c["input_json"] for c in CASES}
    assert '"threshold":2.0' in rows["T01"]
    assert '"threshold":2e0' in rows["T02"]
    assert rows["T03"].count('"title":') == 2
    assert rows["P03"].count('"job_id":') == 2
