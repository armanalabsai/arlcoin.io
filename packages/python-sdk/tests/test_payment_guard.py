from arl_protocol import ArlError, check_ap2_cart, check_payee

GOOD = "0x69CF9b31076E6d4F581A79045eBAbc624E3cd4bf"
BAD = "0x1111111111111111111111111111111111111111"
NONE = "0x2222222222222222222222222222222222222222"


def fake_get(calls=None):
    def get(url: str) -> dict:
        if calls is not None:
            calls.append(url)
        if url.endswith(f"/by-wallet/{GOOD}"):
            return {"agents": [{"agentId": "1"}]}
        if url.endswith(f"/by-wallet/{BAD}"):
            return {"agents": [{"agentId": "2"}]}
        if "/by-wallet/" in url:
            return {"agents": []}
        if url.endswith("/agents/1/score"):
            return {"score_bps": 10000}
        if url.endswith("/agents/2/score"):
            return {"score_bps": 4000}
        raise ArlError("not found")

    return get


def test_pays_a_passing_seller_with_proof_link():
    d = check_payee("eip155:8453", GOOD, 5_000_000, get=fake_get())
    assert d.approve and d.score_bps == 10000
    assert d.proof == "https://arlcoin.io/agent/?id=1"


def test_refuses_low_score_and_limits_unknown():
    assert not check_payee("eip155:8453", BAD, 1, get=fake_get()).approve
    assert check_payee("eip155:8453", NONE, 10_000, get=fake_get()).approve
    assert not check_payee("eip155:8453", NONE, 10_001, get=fake_get()).approve


def test_off_base_is_not_looked_up():
    calls: list[str] = []
    d = check_payee("eip155:137", GOOD, 1, get=fake_get(calls))
    assert d.score_bps is None and calls == []


def cart(*reqs):
    return {
        "contents": {
            "merchant_name": "Shop",
            "payment_request": {
                "method_data": [{"supported_methods": "https://www.x402.org/", "data": {"accepts": list(reqs)}}],
            },
        }
    }


def test_ap2_cart_passes_only_when_every_option_passes():
    ok = {"network": "eip155:8453", "payTo": GOOD, "amount": "5000000"}
    bad = {"network": "eip155:8453", "payTo": BAD, "amount": "1"}
    assert check_ap2_cart(cart(ok), get=fake_get()).approve
    d = check_ap2_cart(cart(ok, bad), get=fake_get())
    assert not d.approve and d.pay_to == BAD


def test_ap2_cart_without_crypto_is_refused():
    d = check_ap2_cart({"contents": {"merchant_name": "Shop", "payment_request": {"method_data": []}}})
    assert not d.approve


def test_ap2_cart_in_the_a2a_x402_spec_shape():
    # CartMandate as the a2a-x402 v0.2 spec writes it (network "base", maxAmountRequired).
    spec_cart = {
        "contents": {
            "id": "cart_shoes_123",
            "payment_request": {
                "method_data": [
                    {
                        "supported_methods": "https://www.x402.org/",
                        "data": {
                            "x402Version": 1,
                            "accepts": [
                                {
                                    "scheme": "exact",
                                    "network": "base",
                                    "asset": "0x833589fCD6eDb6E08f4c7C32D4f71b54bda02913",
                                    "payTo": GOOD,
                                    "maxAmountRequired": "120000000",
                                }
                            ],
                        },
                    }
                ],
            },
        }
    }
    d = check_ap2_cart(spec_cart, get=fake_get())
    assert d.approve and d.amount == 120_000_000 and d.network == "base"


def test_ap2_cart_refuses_an_amount_that_is_not_plain_digits():
    # Security report 2026-12-13: hex or padded amounts used to be read as 0.
    for amount in ["0x10000000000000", "20000 ", "-1", "1e9", ""]:
        bad = {"network": "eip155:8453", "payTo": NONE, "amount": amount}
        assert not check_ap2_cart(cart(bad), get=fake_get()).approve, amount
