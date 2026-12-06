"use client";

import { useState } from "react";

const SYSTEMS = {
  windows: {
    label: "Windows",
    line: "irm https://arlcoin.io/validator.ps1 | iex",
    open: "Press the Windows key, type PowerShell and press Enter.",
  },
  mac: {
    label: "Mac",
    line: "curl -fsSL https://arlcoin.io/validator.sh | sh",
    open: "Press Command and Space, type Terminal and press Enter.",
  },
  linux: {
    label: "Linux",
    line: "curl -fsSL https://arlcoin.io/validator.sh | sh",
    open: "Open a terminal as the user that will run the validator.",
  },
} as const;

type System = keyof typeof SYSTEMS;

const pill =
  "glass-pill inline-flex h-11 items-center rounded-full px-6 text-[15px] font-semibold text-fg";
const step = "glass flex flex-col gap-4 rounded-[22px] p-6";
const text = "text-[15px] leading-[1.6] text-fg-muted";

/** The three steps of starting a validator: copy one line, paste it, fund the address. */
export function ValidatorSetup() {
  const [system, setSystem] = useState<System>("windows");
  const [copied, setCopied] = useState(false);
  const chosen = SYSTEMS[system];

  function copy() {
    void navigator.clipboard.writeText(chosen.line).then(
      () => {
        setCopied(true);
      },
      () => {
        setCopied(false);
      },
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <section className={step} aria-labelledby="validator-copy">
        <h2 id="validator-copy" className="text-[17px] font-extrabold">
          1. Copy this line
        </h2>
        <div className="flex flex-wrap gap-3" role="group" aria-label="Your computer">
          {(Object.keys(SYSTEMS) as System[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={system === key}
              className={`${pill} ${system === key ? "" : "opacity-50"}`}
              onClick={() => {
                setSystem(key);
                setCopied(false);
              }}
              data-testid={`validator-${key}`}
            >
              {SYSTEMS[key].label}
            </button>
          ))}
        </div>
        <pre
          className="overflow-auto rounded-[12px] border border-line p-4 font-mono text-[14px] text-fg"
          data-testid="validator-line"
        >
          {chosen.line}
        </pre>
        <div>
          <button type="button" className={pill} onClick={copy} data-testid="validator-copy-button">
            {copied ? "Copied" : "Copy the line"}
          </button>
        </div>
      </section>

      <section className={step} aria-labelledby="validator-paste">
        <h2 id="validator-paste" className="text-[17px] font-extrabold">
          2. Paste it and press Enter
        </h2>
        <p className={text}>{chosen.open} Paste the line and press Enter.</p>
        <p className={text}>
          It installs the validator, creates its account on your computer and starts it in the
          background. It asks one question, Safe or Full (both are explained below), and at the end
          it shows your validator address.
        </p>
      </section>

      <section className={step} aria-labelledby="validator-fund">
        <h2 id="validator-fund" className="text-[17px] font-extrabold">
          3. Send ARL to your validator address
        </h2>
        <p className={text}>
          Send 100 ARL or more, and a little ETH for gas (0.001 is plenty), both on Base, to the
          address from step 2. The ARL is staked for you and the validator starts working. There is
          nothing else to do.
        </p>
      </section>
    </div>
  );
}
