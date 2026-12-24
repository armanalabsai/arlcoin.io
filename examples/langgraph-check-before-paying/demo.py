"""Run the check-before-paying graph offline: the decision and the reason for each case."""

from __future__ import annotations

from cases import cases
from graph import PaymentStub, build_graph


def main() -> None:
    for case in cases():
        stub = PaymentStub()
        result = build_graph(case.api.get, pay=stub).invoke(case.state)
        decision = result["decision"]
        print(f"{case.name}")
        print(f"  decision: {'pay' if result['outcome'] == 'paid' else 'do not pay'}")
        print(f"  reason:   {decision['reason']}")
        if decision["lookup_failed"]:
            print("  lookup_failed: True (refused at any amount)")
        if decision["proof"]:
            print(f"  proof:    {decision['proof']}")
        if result["payment"]:
            payment = result["payment"]
            print(f"  pay stub: would pay {payment['amount']} to {payment['pay_to']} on {payment['network']}")
    print("Nothing was signed or sent: the pay node is a stub.")


if __name__ == "__main__":
    main()
