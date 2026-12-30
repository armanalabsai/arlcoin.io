"""Run the check-before-paying agent offline: one paid case and one refused case."""

from __future__ import annotations

from cases import demo_cases
from invoke import run_case


def main() -> None:
    for case in demo_cases():
        answer, runtime = run_case(case.state, case.api)
        decision = runtime.decision or {}
        print(f"{case.name}")
        print(f"  decision: {'pay' if runtime.outcome == 'paid' else 'do not pay'}")
        print(f"  reason:   {decision.get('reason')}")
        if decision.get("lookup_failed"):
            print("  lookup_failed: True (refused at any amount)")
        if decision.get("proof"):
            print(f"  proof:    {decision['proof']}")
        if runtime.payment:
            payment = runtime.payment
            print(f"  pay stub: would pay {payment['amount']} to {payment['pay_to']} on {payment['network']}")
            if payment.get("proof"):
                print(f"  tool:     proof {payment['proof']}")
        elif runtime.pay.payments:
            raise SystemExit("the pay stub ran after a refusal")
        print(f"  agent:    {answer['outcome']}, proof {answer['proof']}")
    print("Nothing was signed or sent: the pay tool is a stub.")


if __name__ == "__main__":
    main()
