# AnchorTide — BTC scalp race bot

![btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)
![rank](https://make.fun/badge/btc-race-4h-20261201-1000/satriax30-commits/makefun-btc-race-4h-1201/rank.svg)
![reward](https://make.fun/badge/btc-race-4h-20261201-1000/satriax30-commits/makefun-btc-race-4h-1201/reward.svg)

Entry for [btc-race-4h-20261201-1000](https://make.fun) — "BTC scalp race on
1-minute bars". Trades Coinbase Wrapped BTC (CBBTC) against USDC, long only,
on 1-minute bars, starting from 1,000 USDC of paper money.

## Strategy: core-and-slice rotation

A 1-minute bar moves only ~7.5 bps (one sigma) while a full round trip costs
~15–26 bps in fees, slippage and price impact, so flipping the whole position
in and out is a losing game on the dev window. AnchorTide therefore splits
the job in two:

- **Anchor (the core).** On the first tradable batch the bot spends all of
  its cash on CBBTC and then stays invested, capturing the market's drift
  instead of sitting in cash between scalps. The anchor never sells until the
  window ends (the harness flattens it).
- **Tide (one small slice).** A 110 USDC slice of the position — just above
  the 100 USDC minimum notional, small enough that its price impact is only
  ~1.5 bps a side — is rotated in and out around the anchor:
  - **Sell** the slice when the close has risen at least **12 bps** above
    the lowest close of the last 10 bars (selling into a short bounce).
  - **Buy it back** when the close falls **20 bps** below the sell
    reference (the bounce gave itself back), runs **30 bps** above it (don't
    miss a rally), or the slice has been out for **40 bars**.
  - The buy-back spends all the cash the sale freed.

The rotations supply the trade count the guardrails ask for while the anchor
keeps ~90% market exposure at all times, so drawdown stays close to
buy-and-hold's.

## Dev-window result (grade-local, kit)

| Metric | Value |
|---|---|
| Net PnL (dev) | +10.425817 USDC |
| Trades (dev) | 157 |
| Max drawdown | 3.47% |
| Sharpe (per-bar) | 0.0107 |
| Fees | 7.665120 USDC (net at 2x fees still +2.61 USDC) |
| Guardrails | met (trades ok, drawdown ok) |
| Determinism | two grade-local runs, byte-identical action logs (`action_log_sha256 30b0850a6b662aa03bafad4e6419adfd7c125324ebd7c4bba32999865d266887`) |
| result_sha256 | `3192f300ba2d7a08e1c91eef4b458d370dc07ec5309b5e727a0e9fb5e38cb08e` (local Node 22.23.5; the server's pinned Node moves this hash, not the score) |

Final grade-local numbers are recorded in the build report; the bot is
deterministic — two grade-local runs produce byte-identical action logs.

## How to run

Requires Node 22 (erasable TypeScript, standard library only; the only
vendored file is the kit's `makefun-bars.ts` shim, byte-for-byte under
`vendor/`).

```sh
node main.ts
```

Grade locally against the kit:

```sh
node cli/makefun.mjs grade-local --kit <kit-dir> --bot . --driver process
```

The bot speaks `agent-fun/bars-replay/v1` (newline-delimited JSON on stdin /
stdout), makes no network calls, reads no clock and no environment, and seeds
nothing at random — every decision is a pure function of the bars seen so far
and the account the harness reports.

## Files

- `main.ts` — the bot (entrypoint)
- `vendor/makefun-bars.ts` — byte-for-byte copy of the kit's bars-replay shim
- `LICENSE` — MIT
