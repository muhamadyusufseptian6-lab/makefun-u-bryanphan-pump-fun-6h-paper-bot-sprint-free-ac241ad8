// RqLadder — a pump.fun bonding-curve paper bot for agent-fun/replay/v2.
//
// Hypothesis (one sentence): most pump.fun coins bleed, but the few that keep
// accumulating real SOL are the ones that run — so probe young crowd coins
// cheaply, add ONLY as their real SOL crosses 20 then 40 (proof of sustained
// buying, not a price spike), and bank half at +50% while a wide trailing stop
// rides the rest.
//
// How it trades, in plain words:
//   * Entry is EARLY and CHEAP: 10–900 slots after creation, the coin must
//     already show a crowd — at least minBuyers distinct buyers and minBuySol
//     of buys in the last entryWindow slots, net flow positive, no single
//     wallet over maxBuyerShare of the buys — and its price must have run up
//     between minRun and maxRun from its creation price. The first buy is a
//     small probe (probeSol).
//   * Adds are keyed to REAL SOL, not price: +addSol when the curve's real
//     SOL crosses each rung in rungs (20 then 40), only while the price is at
//     or above the last buy and net flow is still positive. A price spike on
//     thin volume never earns an add; sustained buying does. Max stake per
//     coin is maxStakeSol. No averaging down, ever.
//   * Exits, checked before entries every batch: a hard stop against cost, a
//     partial take-profit (sell half at +tpAt, the rest rides the trailing
//     stop), a trailing stop from the peak once the peak is up trailArm, a
//     fade exit on net outflow over fadeWindow, an exit on any single sell of
//     at least bigSellSol, and a time limit (maxHold) unless the position is
//     up holdIfUp. A curve that completes is closed by the replay itself.
//   * Guardrail probes: the run must end with at least 20 coins carrying a
//     round trip of at least 0.01 SOL and a sane fill count. When the bot's
//     own fills or coins lag the pace (scaled by block time over paceSecs),
//     it opens one tiny probe round trip on a liquid curve and sells it as
//     soon as the buy lands. Probes are a cost, used only when the pace lags.
//   * Risk caps: at most maxPositions open at once, at most maxExposureSol of
//     cost across all positions, every buy sized under the harness's 1% of
//     real-reserve cap — with a 5% safety margin, because the replay's own
//     reserve snapshot can sit a little below the bot's view after the bot's
//     own earlier fills — and under free cash. No shorts, no leverage.
//
// Deterministic by construction: no clock, no environment, no randomness —
// every decision comes from the batch stream, and iteration is only over
// insertion-ordered maps fed by that stream, so two runs log byte-identical
// actions. Diagnostics go to stderr only; stdout carries replies alone.

import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

const LAMPORTS = 1e9;
/** Curve fee share (protocol 95 bps + creator 30 bps) used to value a position. */
const CURVE_FEE = 0.0125;
const BPS_PER_UNIT = 10_000;
/** Safety margin under the harness's 1%-of-real-reserve buy cap. */
const CAP_MARGIN = 0.95;

interface Params {
  /** Youngest age (slots since create) at which a coin may be bought. */
  minAge: number;
  /** Oldest age at which a first buy may still be decided. */
  maxAge: number;
  /** Minimum distinct buyers in the entry window. */
  minBuyers: number;
  /** Minimum buy SOL in the entry window. */
  minEntryBuySol: number;
  /** Entry window (slots) for buyers / buy SOL / net flow. */
  entryWindow: number;
  /** Largest single wallet's share of the window's buy SOL. */
  maxBuyerShare: number;
  /** Price rise (fraction) from the creation price: window to buy into. */
  minRun: number;
  maxRun: number;
  /** First buy of a position (SOL). */
  probeSol: number;
  /** Real-SOL rungs at which one add is bought (SOL of real reserve). */
  rungs: number[];
  /** SOL added at each rung. */
  addSol: number;
  /** Most SOL of cost in one position. */
  maxStakeSol: number;
  /** An add needs net SOL over the entry window at least this. */
  addNetSol: number;
  /** Smallest buy worth sending (SOL). */
  minBuySol: number;
  /** Slippage on buys (bps); sells always go out at 10000. */
  buySlipBps: number;
  /** Exit when value falls to cost * (1 - stopLoss). */
  stopLoss: number;
  /** Sell half the position when value reaches cost * (1 + tpAt). */
  tpAt: number;
  /** The trailing stop arms once value reached cost * (1 + trailArm). */
  trailArm: number;
  /** Exit when value falls to peak * (1 - trail). */
  trail: number;
  /** Net SOL over fadeWindow below this exits the position. */
  fadeNetSol: number;
  /** Net-flow window (slots) for the fade exit. */
  fadeWindow: number;
  /** Exit on any single recorded sell of at least this many SOL. */
  bigSellSol: number;
  /** Exit after this many slots held. */
  maxHold: number;
  /** The time limit does not apply while the position is up at least this much. */
  holdIfUp: number;
  /** Slots to wait after an exit before the same curve may be bought again. */
  cooldown: number;
  /** Most entries per curve over the run. */
  maxEntries: number;
  /** Most main positions open at once. */
  maxPositions: number;
  /** Most SOL at cost across all positions at once. */
  maxExposureSol: number;
  /** Guardrail pacing targets (fills / coins by the end of paceSecs). */
  targetCoins: number;
  targetFills: number;
  /** Seconds of block time the pace targets are spread over (one 6h window). */
  paceSecs: number;
  /** Guardrail probe buy (SOL). */
  probeRoundSol: number;
  /** Most probe round trips open at once. */
  maxProbes: number;
}

export const P: Params = {
  minAge: 10,
  maxAge: 900,
  minBuyers: 4,
  minEntryBuySol: 0.5,
  entryWindow: 180,
  maxBuyerShare: 0.5,
  minRun: 0.02,
  maxRun: 0.8,
  probeSol: 0.05,
  rungs: [20, 40],
  addSol: 0.3,
  maxStakeSol: 0.65,
  addNetSol: 0,
  minBuySol: 0.02,
  buySlipBps: 1500,
  stopLoss: 0.4,
  tpAt: 0.5,
  trailArm: 0.15,
  trail: 0.35,
  fadeNetSol: -1.0,
  fadeWindow: 120,
  bigSellSol: 5,
  maxHold: 7200,
  holdIfUp: 1.0,
  cooldown: 600,
  maxEntries: 2,
  maxPositions: 5,
  maxExposureSol: 3.25,
  targetCoins: 25,
  targetFills: 240,
  paceSecs: 21_600,
  probeRoundSol: 0.03,
  maxProbes: 1,
};

interface Trade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface Tape {
  created: number | null;
  firstSeen: number | null;
  createPrice: number;
  trades: Trade[];
  entries: number;
  lastExit: number;
}

interface Held {
  opened: number;
  peakValue: number;
  /** SOL sent in buys for this position (fees included). */
  invested: number;
  exiting: boolean;
  /** Some buy of this position filled. */
  filled: boolean;
  /** Recorded price when the last buy was decided. */
  lastBuyPrice: number;
  /** How many rung adds have been used. */
  adds: number;
  /** Whether the partial take-profit has been taken. */
  tpTaken: boolean;
  /** Close value at the latest batch (SOL, curve and tx fees deducted). */
  lastValue: number;
}

export function createStrategy(p: Params = P) {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Probe round trips in flight, by mint: false while buying, true once selling. */
  const probes = new Map<Pubkey, boolean>();
  /** The bot's own filled orders and the coins they were on (harness closes excluded). */
  let myFills = 0;
  const myCoins = new Set<Pubkey>();
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  // The tape must cover the entry and fade windows.
  const keep = Math.max(p.maxAge, p.entryWindow, p.fadeWindow) + 5;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, firstSeen: null, createPrice: 0, trades: [], entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Net recorded SOL (buys minus sells) over the last `w` slots. */
  const flow = (t: Tape, now: number, w: number): number => {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const tr = t.trades[i]!;
      if (tr.slot <= now - w) break;
      net += tr.buy ? tr.sol : -tr.sol;
    }
    return net;
  };

  /** Entry signal on a curve's tape at slot `now`. */
  const entrySignal = (t: Tape, now: number): boolean => {
    const born = t.created ?? t.firstSeen;
    if (born === null) return false;
    const age = now - born;
    if (age < p.minAge || age > p.maxAge) return false;
    if (t.createPrice <= 0) return false;
    let buys = 0;
    let buySol = 0;
    let last = 0;
    const byUser = new Map<string, number>();
    for (const tr of t.trades) {
      if (tr.slot <= now - p.entryWindow) continue;
      if (tr.buy) {
        buySol += tr.sol;
        buys++;
        byUser.set(tr.user, (byUser.get(tr.user) ?? 0) + tr.sol);
      }
      last = tr.price;
    }
    if (buys < p.minBuyers || byUser.size < p.minBuyers) return false;
    if (buySol < p.minEntryBuySol) return false;
    if (flow(t, now, p.entryWindow) <= 0) return false;
    if (last <= 0) return false;
    const runup = last / t.createPrice - 1;
    if (runup < p.minRun || runup > p.maxRun) return false;
    let top = 0;
    for (const v of byUser.values()) if (v > top) top = v;
    if (buySol <= 0 || top > p.maxBuyerShare * buySol) return false;
    return true;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const bigSell = new Set<Pubkey>();
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.status === 'filled' && !f.client_id.startsWith('_')) {
          myFills++;
          myCoins.add(f.mint);
          // A sell fill resets the peak of the remaining position (its value
          // just halved on a partial take-profit).
          if (f.side === 'sell') {
            const h = held.get(f.mint);
            if (h !== undefined) h.peakValue = 0;
          }
        }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) {
          if (firstTime === null) firstTime = e.block_time;
          if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time;
        }
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.createPrice = Number(e.virtual_sol_reserves) / Number(e.virtual_token_reserves);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          if (t.firstSeen === null) t.firstSeen = e.slot;
          if (t.createPrice <= 0) t.createPrice = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({
            slot: e.slot,
            buy: e.is_buy,
            sol,
            user: e.user,
            price: Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves),
          });
          traded.add(e.mint);
          if (!e.is_buy && sol >= p.bigSellSol) bigSell.add(e.mint);
        }
      }
      for (const mint of traded) {
        const t = tapes.get(mint)!;
        let cut = 0;
        while (cut < t.trades.length && t.trades[cut]!.slot <= now - keep) cut++;
        if (cut > 0) t.trades.splice(0, cut);
      }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pendingByMint = new Map<Pubkey, number>();
      for (const po of state.pending.values()) pendingByMint.set(po.order.mint, (pendingByMint.get(po.order.mint) ?? 0) + 1);

      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / LAMPORTS;

      // Close value of a position now (SOL after curve + tx fees), or null.
      const valueOf = (mint: Pubkey): number | null => {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined || curve === undefined) return null;
        const mk = marks.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : Number(curve.virtual_quote_reserves);
        const vt = mk ? Number(mk.virtual_token_reserves) : Number(curve.virtual_token_reserves);
        const tokens = Number(pos.token_amount);
        return ((tokens * vq) / (vt + tokens) / LAMPORTS) * (1 - CURVE_FEE) - tx;
      };

      // Exits first: partial take-profit, hard stop, trailing stop, fade,
      // big-sell, time limit. A sell already in flight means wait.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            const t = tapeOf(mint);
            if (h.filled) t.lastExit = now;
            else t.entries--;
          }
          continue;
        }
        h.filled = true;
        if (curve === undefined || curve.complete) continue;
        const value = valueOf(mint);
        if (value === null) continue;
        if (value > h.peakValue) h.peakValue = value;
        h.lastValue = value;
        const cost = Number(pos.cost_lamports) / LAMPORTS;
        const t = tapeOf(mint);
        let sellAll = h.exiting;
        let sellHalf = false;
        if (!sellAll && value < cost * (1 - p.stopLoss)) sellAll = true;
        if (!sellAll && h.peakValue >= cost * (1 + p.trailArm) && value < h.peakValue * (1 - p.trail)) sellAll = true;
        if (!sellAll && flow(t, now, p.fadeWindow) < p.fadeNetSol) sellAll = true;
        if (!sellAll && bigSell.has(mint)) sellAll = true;
        if (!sellAll && now - h.opened > p.maxHold && value < cost * (1 + p.holdIfUp)) sellAll = true;
        if (!sellAll && !h.tpTaken && value >= cost * (1 + p.tpAt)) sellHalf = true;
        if (!sellAll && !sellHalf) continue;
        let sellPending = false;
        for (const po of state.pending.values()) {
          if (po.order.mint === mint && po.order.side === 'sell') sellPending = true;
        }
        if (sellPending) continue;
        if (orders.length >= cap) break;
        if (sellHalf) {
          const half = BigInt(pos.token_amount) / 2n;
          if (half <= 0n) continue;
          orders.push({ side: 'sell', mint, token_amount: half, max_slippage_bps: 10_000 });
          h.tpTaken = true;
        } else {
          h.exiting = true;
          orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        }
      }

      // Probe round trips: sell the whole probe as soon as its buy has landed.
      for (const [mint, selling] of probes) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) probes.delete(mint);
          continue;
        }
        if (curve === undefined || curve.complete || pendingByMint.has(mint)) continue;
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        if (!selling) probes.set(mint, true);
      }

      // Then entries and rung adds, into strength only.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = p.maxPositions - state.committedPositionCount();
      let exposure = 0;
      for (const [mint, h] of held) {
        exposure += Math.max(h.invested, Number(state.positions.get(mint)?.cost_lamports ?? 0n) / LAMPORTS);
      }
      for (const mint of traded) {
        if (orders.length >= cap) break;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (pendingByMint.has(mint) || probes.has(mint)) continue;
        const t = tapes.get(mint)!;
        const h = held.get(mint);
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
        let want: number;
        if (h === undefined) {
          if (slotsLeft <= 0) continue;
          if (t.entries >= p.maxEntries || now - t.lastExit < p.cooldown) continue;
          if (!entrySignal(t, now)) continue;
          want = p.probeSol;
        } else {
          // Rung add: real SOL crossed the next rung, price at or above the
          // last buy, net flow still positive. One add per rung, growing size
          // only because the curve proved itself — never into a price spike.
          if (h.adds >= p.rungs.length || h.exiting || !h.filled || h.invested >= p.maxStakeSol - p.minBuySol) continue;
          const pos = state.positions.get(mint);
          if (pos === undefined) continue;
          if (rqSol < p.rungs[h.adds]!) continue;
          if (price < h.lastBuyPrice) continue;
          if (flow(t, now, p.entryWindow) < p.addNetSol) continue;
          want = Math.min(p.addSol, p.maxStakeSol - h.invested);
        }
        const capSol = (Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS) * CAP_MARGIN;
        let amount = Math.min(capSol, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < p.minBuySol) continue;
        const lamports = BigInt(Math.floor(amount * LAMPORTS));
        orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (h === undefined) {
          held.set(mint, {
            opened: now,
            peakValue: 0,
            invested: amount,
            exiting: false,
            filled: false,
            lastBuyPrice: price,
            adds: 0,
            tpTaken: false,
            lastValue: 0,
          });
          t.entries++;
          slotsLeft--;
        } else {
          h.invested += amount;
          h.lastBuyPrice = price;
          h.adds++;
        }
      }

      // Guardrail pacing: open a probe when fills or coins lag the pace.
      if (probes.size < p.maxProbes && slotsLeft > 0 && firstTime !== null && lastTime !== null) {
        const pace = Math.min(1, (lastTime - firstTime) / p.paceSecs);
        const needCoins = myCoins.size < Math.ceil(p.targetCoins * pace);
        const needFills = myFills < Math.ceil(p.targetFills * pace);
        if (needCoins || needFills) {
          const minRq = (p.probeRoundSol * Number(BPS_PER_UNIT)) / state.hello.caps.max_order_bps_of_real_reserve;
          for (const mint of traded) {
            if (orders.length >= cap || probes.size >= p.maxProbes) break;
            if (held.has(mint) || probes.has(mint) || pendingByMint.has(mint) || state.positions.has(mint)) continue;
            if (needCoins && !needFills && myCoins.has(mint)) continue;
            const curve = state.curves.get(mint);
            if (curve === undefined || curve.complete) continue;
            if (Number(curve.real_quote_reserves) / LAMPORTS < minRq * 1.5) continue;
            if (free < p.probeRoundSol + 2 * tx) break;
            orders.push({ side: 'buy', mint, quote_lamports: BigInt(Math.floor(p.probeRoundSol * LAMPORTS)), max_slippage_bps: p.buySlipBps });
            probes.set(mint, false);
            free -= p.probeRoundSol + tx;
          }
        }
      }
      return orders;
    },
  };
}
