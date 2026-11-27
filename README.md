# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Ahmadi2206/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Ahmadi2206/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A token launch radar for the [token launch radar bounty](https://make.fun/bounty/token-radar-01) on make.fun. It scores a sealed DefiLlama snapshot of 758 protocols with the radar-2 value model — category FDV/TVL multiples shrunk toward the global median, asymmetric growth, an inverted-U age curve and multi-chain breadth — and ranks the 200 most promising pre-token protocols by implied value, each with a concrete farming plan. The board ships with a static, offline, sortable and filterable dashboard.

## Run it

Requires Node.js 22.18 or later.

```sh
node main.ts --input snapshot.json --output out
```

Then open `out/dashboard/index.html` in a browser to explore the board. Running twice produces byte-identical output.
