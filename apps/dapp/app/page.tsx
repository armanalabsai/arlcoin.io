"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import type { ReactNode } from "react";
import { isAddress } from "viem";
import type { Address } from "viem";
import { useAccount } from "wagmi";

import { NavCards } from "~~/components/arl/NavCards";
import { AmountForm, Arl, Facts, RequireWallet, Stat } from "~~/components/arl/ui";
import { useScaffoldReadContract, useScaffoldWriteContract } from "~~/hooks/scaffold-eth";
import { ARL, IS_MAINNET, REFRESH_MS } from "~~/lib/contracts";
import { formatArl } from "~~/lib/format";

export default function HomePage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
          What would you like to <span className="text-dollar">do</span>?
        </h1>
        <p className="mt-1 text-sm text-muted">
          Pick a card. The round button at the top left brings these cards back on every screen.
        </p>
      </div>
      <LiveNumbers />
      <Cards />
      <section className="flex flex-col gap-4" aria-labelledby="wallet-heading">
        <div>
          <h2 id="wallet-heading" className="text-xl font-extrabold tracking-tight">
            Wallet
          </h2>
          <p className="mt-1 text-sm text-muted">Your ARL balance, and sending ARL.</p>
        </div>
        <RequireWallet>
          <Wallet />
        </RequireWallet>
      </section>
    </div>
  );
}

/** Read from the chain (and, on Base Mainnet, from the validators' presence notes). */
function LiveNumbers() {
  const { data: jobs } = useScaffoldReadContract({
    contractName: "ARLJobs",
    functionName: "jobCounter",
  });
  const { data: escrowed } = useScaffoldReadContract({
    contractName: "ARLToken",
    functionName: "balanceOf",
    args: [ARL.ARLJobs.address],
  });
  const { data: online } = useQuery({
    queryKey: ["validators-online"],
    enabled: IS_MAINNET,
    refetchInterval: REFRESH_MS * 4,
    queryFn: async () => {
      const res = await fetch("https://arlcoin.io/api/v1/validators/online", { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { validators?: unknown[] };
      return body.validators?.length ?? 0;
    },
  });
  const tiles: { label: string; value: ReactNode; testId: string }[] = [];
  if (jobs !== undefined)
    tiles.push({ label: "Jobs on the escrow", value: jobs.toString(), testId: "live-jobs" });
  if (escrowed !== undefined)
    tiles.push({
      label: "ARL held in escrow",
      value: formatArl(escrowed, 0),
      testId: "live-escrow",
    });
  if (online !== undefined && online > 0)
    tiles.push({ label: "Validators online", value: String(online), testId: "live-validators" });
  if (tiles.length === 0) return null;
  return (
    <dl className="live-strip" aria-label="Live from the chain">
      {tiles.map((t) => (
        <div key={t.label} className="flex flex-col gap-0.5 px-4 py-3">
          <dt className="text-xs text-muted">{t.label}</dt>
          <dd className="stat-value-arl text-lg font-extrabold text-white" data-testid={t.testId}>
            {t.value}
          </dd>
        </div>
      ))}
      <div className="live-dot" aria-hidden="true" />
    </dl>
  );
}

/** The menu cards; with a wallet connected, the Wallet and Staking cards show its numbers. */
function Cards() {
  const { address } = useAccount();
  const { data: balance } = useScaffoldReadContract({
    contractName: "ARLToken",
    functionName: "balanceOf",
    args: [address],
  });
  const { data: earned } = useScaffoldReadContract({
    contractName: "ARLStakingRewards",
    functionName: "earned",
    args: [address],
  });
  const extra: Record<string, ReactNode> = {};
  if (address && balance !== undefined) extra["/"] = `${formatArl(balance)} ARL`;
  if (address && earned !== undefined && earned > 0n)
    extra["/staking"] = `${formatArl(earned)} ARL earned`;
  return <NavCards extra={extra} />;
}

function Wallet() {
  const { address } = useAccount();
  const { data: balance } = useScaffoldReadContract({
    contractName: "ARLToken",
    functionName: "balanceOf",
    args: [address],
  });
  const { data: supply } = useScaffoldReadContract({
    contractName: "ARLToken",
    functionName: "totalSupply",
  });
  const { data: staked } = useScaffoldReadContract({
    contractName: "ARLStakingRewards",
    functionName: "balanceOf",
    args: [address],
  });
  const { data: earned } = useScaffoldReadContract({
    contractName: "ARLStakingRewards",
    functionName: "earned",
    args: [address],
  });
  const { data: beneficiary } = useScaffoldReadContract({
    contractName: "ARLVestingWallet",
    functionName: "owner",
  });
  const isBeneficiary =
    !!address && !!beneficiary && beneficiary.toLowerCase() === address.toLowerCase();

  const { writeContractAsync, isMining } = useScaffoldWriteContract({ contractName: "ARLToken" });
  const [to, setTo] = useState("");
  const toValid = isAddress(to);

  return (
    <div className="flex flex-col gap-6">
      <Facts>
        <Stat label="Balance" value={<Arl value={balance} />} testId="wallet-balance" />
        <Stat
          label="Staked"
          value={<Arl value={staked} />}
          hint={
            <Link className="link" href="/staking">
              Staking
            </Link>
          }
        />
        <Stat
          label="Staking rewards"
          value={<Arl value={earned} />}
          hint="Earned, not yet claimed"
        />
      </Facts>
      {isBeneficiary ? (
        <div className="glass-chip border-primary/40! px-4 py-3 text-sm">
          You are the beneficiary of a vesting wallet.{" "}
          <Link className="link" href="/vesting">
            View vesting
          </Link>
        </div>
      ) : null}

      <section className="glass-strong flex flex-col gap-3 p-5">
        <h2 className="font-extrabold">Send ARL</h2>
        <label className="text-sm text-muted" htmlFor="send-to">
          Recipient address
        </label>
        <input
          id="send-to"
          data-testid="send-to"
          className="input glass-field w-full font-mono text-sm"
          placeholder="0x…"
          value={to}
          onChange={(e) => setTo(e.target.value.trim())}
          aria-invalid={to !== "" && !toValid}
        />
        {to !== "" && !toValid ? <p className="text-xs text-error">Not a valid address</p> : null}
        <AmountForm
          label="Amount"
          action="Send"
          available={balance}
          busy={isMining}
          testId="send"
          onSubmit={async (amount) => {
            if (!toValid) return;
            await writeContractAsync({ functionName: "transfer", args: [to as Address, amount] });
          }}
        />
      </section>

      <p className="text-xs text-subtle">
        Total supply: <Arl value={supply} decimals={0} /> (fixed; no mint function exists).
      </p>
    </div>
  );
}
