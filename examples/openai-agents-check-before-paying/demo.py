"""Run the check-before-paying agent offline: the decision and the reason for each case."""

from __future__ import annotations

from cases import cases
from invoke import run_case


def main() -> None:
    for case in cases():
        answer, runtime = run_case(case.state, case.api)
        decision = answer["decision"]
        print(f"{case.name}")
        print(f"  decision: {'pay' if answer['outcome'] == 'paid' else 'do not pay'}")
        print(f"  reason:   {decision['reason']}")
        if decision["lookup_failed"]:
            print("  lookup_failed: True (refused at any amount)")
        if decision["proof"]:
            print(f"  proof:    {decision['proof']}")
        if answer["payment"]:
            payment = answer["payment"]
            print(f"  pay stub: would pay {payment['amount']} to {payment['pay_to']} on {payment['network']}")
            if payment.get("proof"):
                print(f"  tool:     proof {payment['proof']}")
        elif runtime.pay.payments:
            raise SystemExit("the pay stub ran after a refusal")
    print("Nothing was signed or sent: the pay tool is a stub.")


if __name__ == "__main__":
    main()
