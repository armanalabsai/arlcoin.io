"use client";

// Deploy: signs a prepared ARL deployment from a phone wallet (for example inside the wallet's own
// browser), one transaction at a time. See lib/deploySteps.ts for the checks applied to the file.
// This page never asks for, receives or stores a seed phrase, private key or password.

import { useEffect, useState, useSyncExternalStore } from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  getAddress,
  type Address,
  type Chain,
  type EIP1193Provider,
} from "viem";
import { arbitrum, base, bsc, celo, mainnet, optimism, polygon } from "viem/chains";

import { Facts, PageTitle, Stat } from "~~/components/arl/ui";
import {
  CREATE2_DEPLOYER,
  checkBeforeSend,
  describeStep,
  parseRun,
  publishedPlanPath,
  recordCommand,
  type DeployRun,
  type DeployStep,
} from "~~/lib/deploySteps";
import {
  ARBITRUM_CHAIN_ID,
  BASE_MAINNET_CHAIN_ID,
  BSC_CHAIN_ID,
  CELO_CHAIN_ID,
  OPTIMISM_CHAIN_ID,
  POLYGON_CHAIN_ID,
  ETHEREUM_CHAIN_ID,
  localChain,
} from "~~/lib/network";

type Status =
  { kind: "waiting" } | { kind: "sent"; hash: string } | { kind: "failed"; error: string };

const noSubscription = () => () => undefined;

const DEPLOY_CHAINS: Readonly<Record<number, Chain>> = {
  [BASE_MAINNET_CHAIN_ID]: base,
  [CELO_CHAIN_ID]: celo,
  [BSC_CHAIN_ID]: bsc,
  [ARBITRUM_CHAIN_ID]: arbitrum,
  [OPTIMISM_CHAIN_ID]: optimism,
  [POLYGON_CHAIN_ID]: polygon,
  [ETHEREUM_CHAIN_ID]: mainnet,
};

const chainFor = (id: number): Chain =>
  DEPLOY_CHAINS[id] ?? localChain(process.env.NEXT_PUBLIC_ARL_RPC_URL);

export default function DeployPage() {
  const [run, setRun] = useState<DeployRun>();
  // Where the signed run file lives, for the record command shown when everything is signed.
  const [source, setSource] = useState<string>("<the run file you signed>");
  const [error, setError] = useState<string>();
  // Static hosting cannot send X-Frame-Options, so the screen refuses to run inside a frame,
  // where another site could overlay it.
  const framed = useSyncExternalStore(
    noSubscription,
    () => window.top !== window.self,
    () => false,
  );

  useEffect(() => {
    if (window.top !== window.self) return;
    const name = new URLSearchParams(window.location.search).get("plan");
    if (!name) return;
    void (async () => {
      try {
        const res = await fetch(publishedPlanPath(name, process.env.NEXT_PUBLIC_BASE_PATH ?? ""), {
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`the prepared plan "${name}" was not found`);
        setRun(parseRun((await res.json()) as unknown));
        setSource(`apps/dapp/public/plans/${name}.json`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "unreadable plan");
      }
    })();
  }, []);

  if (framed) {
    return (
      <p className="text-sm text-error" data-testid="deploy-framed">
        This page cannot be used inside a frame. Open it directly in your wallet&apos;s browser.
      </p>
    );
  }

  const load = async (file: File | undefined) => {
    setError(undefined);
    setRun(undefined);
    if (!file) return;
    try {
      setRun(parseRun(JSON.parse(await file.text()) as unknown));
      // Security report 2026-12-13: the file name went into the copy-paste command unquoted, so a
      // crafted name ran shell commands. The command now names a fixed placeholder only.
      setSource("<path to the run file>");
    } catch (e) {
      setError(e instanceof Error ? e.message : "unreadable file");
    }
  };

  return (
    <>
      <PageTitle title="Deploy">
        Signs a prepared ARL deployment on Base Mainnet with your own wallet, one transaction at a
        time. Each transaction is explained before you sign it.
      </PageTitle>
      <div className="flex flex-col gap-6">
        <section
          className="glass-strong flex flex-col gap-2 p-5 text-sm"
          data-testid="deploy-safety"
        >
          <p className="font-semibold">Never type a seed phrase, private key or password here.</p>
          <p className="text-muted">
            This page only asks your wallet to sign the transactions listed below. Your wallet shows
            each one again before you confirm it. Base Mainnet is accepted only from the TGE, 23
            October 2026.
          </p>
        </section>
        <section className="glass-strong flex flex-col gap-3 p-5" aria-labelledby="plan-heading">
          <h2 id="plan-heading" className="text-sm font-extrabold">
            1 · Prepared transactions
          </h2>
          <input
            type="file"
            accept="application/json,.json"
            className="file-input glass-field w-full"
            onChange={(e) => void load(e.target.files?.[0])}
            data-testid="deploy-file"
          />
          {error ? (
            <p className="text-xs text-error" data-testid="deploy-error">
              Refused: {error}
            </p>
          ) : null}
        </section>
        {run ? <Signer run={run} source={source} /> : null}
      </div>
    </>
  );
}

function Signer({ run, source }: { run: DeployRun; source: string }) {
  const [account, setAccount] = useState<Address>();
  const [chainId, setChainId] = useState<number>();
  const [status, setStatus] = useState<Record<number, Status>>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const provider =
    typeof window === "undefined" ? undefined : (window as { ethereum?: EIP1193Provider }).ethereum;
  const chain = chainFor(run.chainId);

  const connect = async () => {
    setMessage(undefined);
    if (!provider) return setMessage("No wallet found. Open this page in your wallet's browser.");
    const [first] = await provider.request({ method: "eth_requestAccounts" });
    setAccount(first ? getAddress(first) : undefined);
    setChainId(Number(await provider.request({ method: "eth_chainId" })));
  };

  const switchChain = async () => {
    if (!provider) return;
    const id = `0x${run.chainId.toString(16)}` as const;
    try {
      await provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: id }] });
    } catch {
      await provider.request({
        method: "wallet_addEthereumChain",
        params: [
          {
            chainId: id,
            chainName: chain.name,
            nativeCurrency: chain.nativeCurrency,
            rpcUrls: [...chain.rpcUrls.default.http],
            blockExplorerUrls: chain.blockExplorers
              ? [chain.blockExplorers.default.url]
              : undefined,
          },
        ],
      });
    }
    setChainId(Number(await provider.request({ method: "eth_chainId" })));
  };

  const sign = async (step: DeployStep) => {
    if (!provider || !account || chainId === undefined) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const reader = createPublicClient({ chain, transport: custom(provider) });
      const nonce = await reader.getTransactionCount({ address: account, blockTag: "pending" });
      const problem = checkBeforeSend(step, { account, chainId, nonce }, run.chainId);
      if (problem) return setMessage(problem);
      const wallet = createWalletClient({ account, chain, transport: custom(provider) });
      const hash = await wallet.sendTransaction({
        to:
          step.kind === "safe"
            ? step.factory
            : step.kind === "library"
              ? CREATE2_DEPLOYER
              : undefined,
        data: step.data,
        gas: step.gas,
      });
      const receipt = await reader.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("the transaction reverted");
      if (
        (step.kind === "create" || step.kind === "verifier") &&
        receipt.contractAddress?.toLowerCase() !== step.address.toLowerCase()
      ) {
        throw new Error(`created ${String(receipt.contractAddress)}, expected ${step.address}`);
      }
      setStatus((s) => ({ ...s, [step.index]: { kind: "sent", hash } }));
    } catch (e) {
      const error = e instanceof Error ? (e.message.split("\n")[0] ?? "failed") : "failed";
      setStatus((s) => ({ ...s, [step.index]: { kind: "failed", error } }));
    } finally {
      setBusy(false);
    }
  };

  const next = run.steps.find((s) => status[s.index]?.kind !== "sent");
  const wrongChain = chainId !== undefined && chainId !== run.chainId;

  return (
    <section className="glass-strong flex flex-col gap-4 p-5" aria-labelledby="sign-heading">
      <h2 id="sign-heading" className="text-sm font-extrabold">
        2 · Sign
      </h2>
      <Facts inset>
        <Stat label="Network" value={<span className="text-sm font-normal">{chain.name}</span>} />
        <Stat
          label="Prepared for"
          value={<span className="font-mono text-xs break-all">{run.from}</span>}
        />
        <Stat label="Transactions" value={String(run.steps.length)} />
      </Facts>
      <div className="flex flex-wrap gap-2">
        {!account ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void connect()}
            data-testid="deploy-connect"
          >
            Connect wallet
          </button>
        ) : (
          <span className="font-mono text-xs break-all" data-testid="deploy-account">
            {account}
          </span>
        )}
        {wrongChain ? (
          <button
            type="button"
            className="btn btn-glass btn-sm"
            onClick={() => void switchChain()}
            data-testid="deploy-switch"
          >
            Switch to {chain.name}
          </button>
        ) : null}
      </div>
      {message ? (
        <p className="text-xs text-error" data-testid="deploy-message">
          {message}
        </p>
      ) : null}
      <ol className="flex flex-col gap-3" data-testid="deploy-steps">
        {run.steps.map((step) => {
          const { title, detail } = describeStep(step);
          const s = status[step.index];
          const current = next?.index === step.index;
          return (
            <li
              key={step.index}
              className="rounded-xl border border-white/10 p-3"
              data-testid={`deploy-step-${String(step.index + 1)}`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">
                  {String(step.index + 1)}. {title}
                </span>
                <span
                  className="text-xs text-subtle"
                  data-testid={`deploy-status-${String(step.index + 1)}`}
                >
                  {s?.kind === "sent"
                    ? "Done"
                    : s?.kind === "failed"
                      ? `Failed: ${s.error}`
                      : current
                        ? "Next"
                        : "Waiting"}
                </span>
              </div>
              <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{detail}</p>
              {s?.kind === "sent" ? (
                <p className="mt-1 font-mono text-xs break-all">{s.hash}</p>
              ) : null}
              {current && account && !wrongChain ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm mt-2"
                  disabled={busy}
                  onClick={() => void sign(step)}
                  data-testid="deploy-sign"
                >
                  {busy ? (
                    <span className="loading loading-spinner loading-sm" />
                  ) : (
                    "Sign this transaction"
                  )}
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
      {!next ? (
        <div className="flex flex-col gap-2 text-sm" data-testid="deploy-done">
          <p>
            All transactions are sent. Nothing counts as deployed yet: on a computer, write the
            verified record from this run file. It checks every contract{" "}
            {recordCommand(run, source).kind === "safes" ||
            recordCommand(run, source).kind === "arbiter"
              ? "and every Safe's owners and threshold "
              : ""}
            on chain and writes nothing unless all checks pass:
          </p>
          <code
            className="break-all rounded bg-base-200 p-2 text-xs"
            data-testid="deploy-record-command"
          >
            {recordCommand(run, source).command}
          </code>
          <p className="text-muted">
            {
              {
                safes: "The next plan takes the Safe addresses only from that record.",
                arl: "Then run VerifyARL and the deployment proof on that record.",
                jobs: "The record lists the escrow and the evaluator with their checked parameters.",
                services:
                  "The record lists the compute payment and staking contracts with their checked parameters.",
                arbiter: "Check that the owners are the three arbiters and the threshold is 2.",
                signal:
                  "The record lists the verifier, its libraries and the anonymous signals contract, checked with a real proof.",
                certificate:
                  "Check that it lists the escrow paid in ARL and the escrow paid in USDC, each with its verified evaluator.",
              }[recordCommand(run, source).kind]
            }
          </p>
        </div>
      ) : null}
    </section>
  );
}
