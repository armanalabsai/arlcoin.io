from version_order import newest


def test_orders_by_version_not_by_text():
    assert newest(["1.9.0", "1.10.0", "1.2.0"]) == "1.10.0"
