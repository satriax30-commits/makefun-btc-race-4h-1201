// AnchorTide — core-and-slice rotation for the BTC 1-minute scalp race.
//
// Idea (fresh design, not a grid and not an EMA cross):
//   * Anchor: the bot is a long-only holder at heart. On its first tradable
//     batch it spends all of its cash on CBBTC and then stays invested, so it
//     captures the market's drift instead of sitting in cash between scalps.
//     A 1-minute bar moves only ~7.5 bps (one sigma) while a full round trip
//     costs ~15-26 bps, so flipping the whole position in and out is a
//     losing game on this window; staying invested is what pays.
//   * Tide: one small slice of the position (110 USDC, just above the 100
//     USDC minimum notional) is rotated in and out around the anchor. The
//     slice is sold into a short bounce — when the close has risen at least
//     12 bps above the lowest close of the last 10 bars — and bought back
//     when the price gives the bounce back (20 bps below the sell reference),
//     runs away (30 bps above it, so the slice does not miss a rally), or
//     after 40 bars out (so the slice never sits in cash for long).
//   * Because the slice is small, its price impact is ~1.5 bps a side and
//     each rotation costs little; because the anchor never moves, the bot
//     keeps ~90% market exposure at all times and its drawdown is close to
//     buy-and-hold's. The rotations supply the trade count the guardrails
//     ask for (about 160 trades on the 1,440-bar dev window).
//
// Determinism: every decision is a pure function of the bars seen so far
// and the account the harness reports (cash / position). No wall clock, no
// Math.random, no environment. All arithmetic on closes is float64 on
// + - * / alone, and all amounts are BigInt, so two runs on the same data
// produce the same orders byte for byte.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Slice size in quote units (110 USDC = 110_000_000 micro-USDC). */
const SLICE_QUOTE_UNITS = 110_000_000n;
/** Cash above this means the slice is out (after the core buy cash is ~0). */
const SLICE_OUT_CASH = 50_000_000n;
/** Sell the slice when the close is this far above the 10-bar low close. */
const SELL_UP_BPS = 12;
/** Buy the slice back when the close fell this far below the sell reference. */
const REBUY_DIP_BPS = 20;
/** ... or ran this far above it (don't miss a rally). */
const REBUY_RUN_BPS = 30;
/** ... or it has been out this many bars. */
const MAX_OUT_BARS = 40;
/** Bars of closes kept for the recent-low lookback. */
const LOW_LOOKBACK = 10;
/** Orders never demand more than 1% past the close they were decided on. */
const MAX_SLIPPAGE_BPS = 100;

const closes: number[] = [];
/** Close at which the outstanding slice sale was decided (bar-derived). */
let sellRef: number | null = null;
/** Consecutive batches seen with the slice out. */
let outBars = 0;

function qtyForQuoteUnits(state: BarsState, quoteUnits: bigint, close: bigint): bigint {
  const sym = state.symbols.get(SYMBOL);
  if (sym === undefined) return 0n;
  const quoteScale = BigInt(state.hello.capital.quote_scale);
  const numerator = quoteUnits * 10n ** BigInt(sym.qty_scale + sym.price_scale);
  const denominator = close * 10n ** quoteScale;
  if (denominator <= 0n) return 0n;
  return numerator / denominator;
}

await runBars({
  onBatch(state, batch) {
    const orders: (BuyInput | SellInput)[] = [];
    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return orders;
    const close = Number(bar.c);
    closes.push(close);
    if (closes.length > LOW_LOOKBACK) closes.shift();

    const held = state.positions.get(SYMBOL);
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);

    // Anchor: no position yet and cash to spend -> spend it all on CBBTC.
    // Never order during warm-up (the harness would reject it); the buy
    // re-fires on the first tradable batch because the position is empty.
    if (state.warmingUp) return orders;
    if (held === undefined && state.cash >= minNotional) {
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS });
      return orders;
    }
    if (held === undefined) return orders;

    const sliceOut = state.cash >= SLICE_OUT_CASH;
    if (sliceOut) {
      outBars += 1;
    } else {
      outBars = 0;
    }

    if (!sliceOut) {
      // Tide out: sell the slice into a bounce off the recent low.
      if (closes.length < LOW_LOOKBACK) return orders;
      let low = closes[0]!;
      for (const c of closes) if (c < low) low = c;
      const upBps = ((close - low) / low) * 10_000;
      if (upBps < SELL_UP_BPS) return orders;
      const positionValue = state.value(SYMBOL, held.qty);
      if (positionValue < SLICE_QUOTE_UNITS + 50_000_000n) return orders;
      const qty = qtyForQuoteUnits(state, SLICE_QUOTE_UNITS, BigInt(bar.c));
      if (qty <= 0n || qty > held.qty) return orders;
      if (state.value(SYMBOL, qty) < minNotional) return orders;
      sellRef = close;
      orders.push({ side: 'sell', symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
      return orders;
    }

    // Tide in: buy the slice back with all the cash the sale freed.
    if (sellRef === null || state.cash < minNotional) return orders;
    const dipBps = ((sellRef - close) / sellRef) * 10_000;
    const runBps = ((close - sellRef) / sellRef) * 10_000;
    if (dipBps >= REBUY_DIP_BPS || runBps >= REBUY_RUN_BPS || outBars >= MAX_OUT_BARS) {
      sellRef = null;
      orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: state.cash, max_slippage_bps: MAX_SLIPPAGE_BPS });
    }
    return orders;
  },
});
