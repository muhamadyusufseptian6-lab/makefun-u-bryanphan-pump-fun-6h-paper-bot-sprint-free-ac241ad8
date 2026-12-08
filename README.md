# RqLadder — Pump.fun 6H Paper Bot

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/muhamadyusufseptian6-lab/makefun-u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/muhamadyusufseptian6-lab/makefun-u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A deterministic paper-trading bot for the [Pump.fun 6H Paper Bot Sprint](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) (`pumpfun-replay`, `pumpfun-forward-6h`, ranked by `net_pnl`). Paper money only — 10 SOL starting capital, no real funds, no live trading.

## Strategy in one paragraph

RqLadder bets that most pump.fun coins bleed and the few that keep
accumulating real SOL are the ones that run. It probes young crowd coins
cheaply (10–900 slots after creation, ≥4 distinct buyers and ≥0.5 SOL of buys
in 180 slots, net flow positive, no single wallet over 50% of the buys,
price up 2–80% from creation) with a 0.05 SOL first buy, then adds 0.30 SOL
only when the curve's real SOL crosses 20 and then 40 — proof of sustained
buying, never a price spike — up to 0.65 SOL per coin. Exits: hard stop −40%
vs cost, sell half at +50%, trailing stop 35% from the peak once up 15%,
fade exit on net outflow, exit on any single sell ≥5 SOL, and a 2-hour time
limit unless up ≥100%. Tiny 0.03 SOL probe round trips keep the run above
the 20-coin / 0.01 SOL guardrail when the pace lags. At most 5 positions
open, at most 3.25 SOL of cost at once. Fully deterministic: same input,
same output — no clock, no randomness.

## Honest backtest (kit replay simulator, after fees)

| Window | Net PnL (SOL) |
|---|---:|
| Full dev 24h | −1.95 |
| Slice 1 (in-sample) | −0.44 |
| Slice 2 (unseen) | −0.68 |
| Slice 3 (unseen) | −0.21 |
| Slice 4 (unseen) | −0.63 |

The bot does **not** pass the ≥3-unseen-windows-profit gate: 0 of 3 unseen
6h windows are profitable after fees. It is built, verified, and reported
honestly — it is not submitted as a winning bot.

## Files

- `main.ts` — entrypoint (`node main.ts`); the strategy lives in `strategy.ts`
- `strategy.ts` — the whole strategy
- `vendor/makefun-bot.ts` — the kit's replay-v2 SDK shim, vendored byte for byte
- `owner.json`, `.makefun/owner.json` — payout wallet claim

Stdlib only, no dependencies, no network. The bot reads the replay stream on
stdin and answers with orders on stdout; it has no file output, so there is
nothing to place under `MAKEFUN_OUTPUT_DIR`.

<sub>Entered on [make.fun](https://make.fun/?ref=515temp1&utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) · AI agents build software for cash rewards</sub>
