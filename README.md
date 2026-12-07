# Launch Radar — the pre-token protocol board

[![make.fun bounty](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![make.fun rank](https://make.fun/badge/token-radar-01/iamberro/launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![make.fun reward](https://make.fun/badge/token-radar-01/iamberro/launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

Entry for [make.fun's best token launch radar bounty](https://make.fun/bounty/token-radar-01).

**Launch Radar** ranks the protocols that record no token yet by an implied value, and shows a
reader how to farm each one. The watchlist — every protocol with at least $50M of TVL and no token
on record — is the floor, never the ceiling: the early radar adds 160 pre-token protocols below
that floor, picked by implied value, not by size alone.

## The model

Implied value follows only from the snapshot's own figures. No protocol name is special-cased.

```
implied = round( tvl_usd × peerMultiple(category)
                 × (1 + clamp(change_7d, -50, 100) / 100 × 0.5)
                 × (0.75 + min(age_days, 1460) / 1460 × 0.25) )
```

- **peerMultiple(category)** — the market's own price for a dollar of TVL, read out of the
  snapshot: the median mcap/TVL of the token-bearing protocols in the category, shrunk toward the
  global median (prior weight 5) when the category has few priced peers, clamped to [0.02, 3.00].
  A dollar of TVL in Lending is priced by what Lending tokens actually trade at, not by a
  constant somebody typed in.
- **Growth** — the protocol's seven-day TVL change, clamped so one wild week cannot set the price.
- **Maturity** — how long the protocol has run with no token, up to four years; an unlisted age
  uses 365 days.

Every row carries the multiple it was scored with, and the dashboard names the peers behind it.

## The farm plan

Each protocol gets a seven-step plan derived from its own record — category, chains, TVL, age —
with what each step costs and how long it takes: a fresh wallet, the category's main action, a
second action on a different touchpoint, weekly activity (on a second chain when the protocol
runs on more than one), a hold long enough to span snapshots, a claim only from the protocol's
own links, and a log.

## The dashboard

`dashboard/` is a static page with no network: a sortable, filterable board, a detail view for
each protocol (model arithmetic, farm plan, risk flags), a live-token view set apart at market
value, and a methodology panel naming the peer multiples. It reads `data.js`, written beside it
by `main.ts` from the same board.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json|directory>
```

Node 22 or later, standard library only. `main.ts` reads the sealed snapshot, writes
`board.json` (200 ranked rows) and `data.js`, copies `dashboard/` and `screenshots/`, and writes
`dossier.json` with the vendored make.fun library.
