"""Runs the ARL Verifier uAgent on Agentverse.

    pip install "arl-protocol[fetch]"
    set ARL_AGENT_SEED=<a long secret phrase>     (PowerShell: $env:ARL_AGENT_SEED = "...")
    python arl_verifier_agent.py

At start the agent prints an Agentverse inspector link. Open it once and connect the mailbox; from
then on ASI:One and other agents can reach it. It reads the ARL Agent API only: no wallet, no key.
"""

import os

from arl_protocol.fetch_agent import build_agent

if __name__ == "__main__":
    build_agent(seed=os.environ["ARL_AGENT_SEED"], name="arl-verifier").run()
