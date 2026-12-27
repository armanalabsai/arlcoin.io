"""Offline checks: amounts, hashes, the ABI and the deployed addresses. No network."""

from decimal import Decimal

import pytest
from web3 import Web3

from arl_protocol import ESCROWS, EVALUATORS, STATUS, Arl, ArlError, Outcomes, outcomes_of
from arl_protocol.client import EVALUATOR_ABI, JOBS_ABI, to_bytes32, to_units

# A throwaway key used only to build the client offline; it holds nothing.
TEST_KEY = "0x" + "11" * 32


def test_amounts_in_token_units():
    assert to_units("10", 18) == 10 * 10**18
    assert to_units("0.5", 6) == 500_000
    assert to_units(Decimal("1.000001"), 6) == 1_000_001
    with pytest.raises(ArlError):
        to_units("0", 18)
    with pytest.raises(ArlError):
        to_units("0.0000001", 6)


def test_deliverables_become_hashes():
    assert to_bytes32("https://example.com/result") == Web3.keccak(text="https://example.com/result")
    digest = "0x" + "ab" * 32
    assert to_bytes32(digest) == bytes.fromhex("ab" * 32)
    assert to_bytes32(b"\x01" * 32) == b"\x01" * 32
    with pytest.raises(ArlError):
        to_bytes32("  ")


def test_abi_matches_the_escrow_selectors():
    w3 = Web3()
    jobs = w3.eth.contract(address=ESCROWS["ARL"], abi=JOBS_ABI)
    selectors = {
        "createJob": "createJob(address,address,uint256,string,address)",
        "setBudget": "setBudget(uint256,uint256,bytes)",
        "fund": "fund(uint256,uint256,bytes)",
        "submit": "submit(uint256,bytes32,bytes)",
        "complete": "complete(uint256,bytes32,bytes)",
        "reject": "reject(uint256,bytes32,bytes)",
        "claimRefund": "claimRefund(uint256)",
        "getJob": "getJob(uint256)",
    }
    for name, signature in selectors.items():
        fn = jobs.get_function_by_name(name)
        assert fn.signature == signature


def test_addresses_and_statuses():
    assert set(ESCROWS) == {"ARL", "USDC"}
    for address in ESCROWS.values():
        assert Web3.is_checksum_address(address)
    assert STATUS[3] == "Completed"


def test_client_rejects_unknown_tokens():
    with pytest.raises(ArlError):
        Arl(private_key=TEST_KEY, token="DAI")
    arl = Arl(private_key=TEST_KEY)
    assert Web3.is_checksum_address(arl.address)


def test_outcomes_of_reads_evaluator_without_private_key():
    w3 = Web3()
    evaluator = w3.eth.contract(address=EVALUATORS["ARL"], abi=EVALUATOR_ABI)
    assert evaluator.get_function_by_name("outcomesOf").signature == "outcomesOf(uint256)"

    called = {}

    class DummyFn:
        def call(self):
            return (14, 2)

    class DummyFunctions:
        def outcomesOf(self, agent_id):
            called["agent_id"] = agent_id
            return DummyFn()

    class DummyContract:
        functions = DummyFunctions()

    class DummyEth:
        chain_id = 8453

        def contract(self, address, abi):
            called["address"] = address
            called["abi"] = abi
            return DummyContract()

    class DummyW3:
        eth = DummyEth()

    out = outcomes_of(42, token="USDC", w3=DummyW3())
    assert out == Outcomes(approved=14, rejected=2)
    assert tuple(out) == (14, 2)
    assert out["approved"] == 14 and out["rejected"] == 2
    assert called["agent_id"] == 42
    assert called["address"] == EVALUATORS["USDC"]

    arl = Arl(token="ARL")
    arl.w3 = DummyW3()
    assert arl.address is None
    assert arl.outcomes_of(7) == Outcomes(approved=14, rejected=2)
    assert called["address"] == EVALUATORS["ARL"]

    for bad_id in (-1, True, "7"):
        with pytest.raises(ArlError):
            outcomes_of(bad_id, w3=DummyW3())
    with pytest.raises(ArlError):
        outcomes_of(1, token="DAI", w3=DummyW3())



def _client_over_budget(budget_units: int):
    """An Arl whose job has `budget_units` on chain; `sent` lists what it would have signed."""
    sent: list[tuple] = []

    class Call:
        def __init__(self, name, args, result=None):
            self.name, self.args, self.result = name, args, result

        def call(self, *_):
            return self.result

    class JobFunctions:
        def getJob(self, job_id):
            return Call("getJob", (job_id,), (job_id, None, None, None, "", budget_units))

        def fund(self, job_id, amount, data):
            return Call("fund", (job_id, amount, data))

    class TokenFunctions:
        def allowance(self, owner, spender):
            return Call("allowance", (owner, spender), 0)

        def approve(self, spender, amount):
            return Call("approve", (spender, amount))

    class Contract:
        def __init__(self, functions, address):
            self.functions, self.address = functions, address

    arl = Arl(private_key=TEST_KEY)
    arl._check_chain = lambda: None
    arl.jobs = Contract(JobFunctions(), "0xJobs")
    arl._token = Contract(TokenFunctions(), "0xToken")
    arl._decimals = 18

    class Receipt:
        class transactionHash:  # noqa: N801
            @staticmethod
            def hex():
                return "0x" + "11" * 32

    def send(call):
        sent.append((call.name, call.args))
        return Receipt()

    arl._send = send
    return arl, sent


def test_fund_escrows_the_agreed_amount_only():
    # Security report 2026-12-27: fund() read the budget on chain and escrowed that, so a
    # provider who raised the budget after the price was agreed got the raised amount.
    arl, sent = _client_over_budget(10 * 10**18)
    arl.fund(7, "10")
    assert [name for name, _ in sent] == ["approve", "fund"]
    assert sent[1][1] == (7, 10 * 10**18, b"")

    arl, sent = _client_over_budget(10_000 * 10**18)
    with pytest.raises(ArlError, match="the budget on chain is 10000, not the agreed 10"):
        arl.fund(7, "10")
    assert sent == []

    with pytest.raises(TypeError):
        arl.fund(7)
