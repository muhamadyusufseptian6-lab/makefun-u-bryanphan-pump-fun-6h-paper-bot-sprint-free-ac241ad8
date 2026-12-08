// RqLadder — a pump.fun bonding-curve paper bot for agent-fun/replay/v2.
// The grader runs `node /bot/main.ts`; the strategy lives in strategy.ts and the
// SDK shim is the kit's sdk/ts/makefun-bot.ts, vendored byte for byte.
//
// The bot probes young crowd coins cheaply, adds only as the curve's real SOL
// crosses 20 then 40 (sustained buying, not a price spike), banks half at
// +50%, and rides the rest behind a wide trailing stop. Paper only: it reads
// the replay stream on stdin and answers with orders on stdout — it never
// touches a network, a clock, or MAKEFUN_OUTPUT_DIR, because a replay bot
// has no file output to place there.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy } from './strategy.ts';

await runBot(createStrategy());
