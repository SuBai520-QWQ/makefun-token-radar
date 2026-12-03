# Token Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/SuBai520-QWQ/makefun-token-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/SuBai520-QWQ/makefun-token-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

An offline research dashboard for the [make.fun token launch radar competition](https://make.fun/bounty/token-radar-01). It ranks protocols with no token recorded in a sealed DefiLlama snapshot, explains its implied valuation, and supplies conditional farm plans with capital, estimated fees, time, and exit steps.

The snapshot is frozen at **2026-11-14**. A missing token record is not proof that no token exists. Values are this entry's model assumptions, not market prices, airdrop promises, or predictions of a token launch. Tracking age measures time since DefiLlama began recording a protocol, not its launch date.

## Run

Node.js **22.18 or newer**; the submitted program uses only the Node standard library and local files. Dependencies are needed only for browser verification and screenshots.

```sh
npm ci
npm test
node main.ts --input input/snapshot.json --output out
node scripts/serve.mjs
```

Open `http://127.0.0.1:4173/dashboard/`. Search, sort columns, filter by chain/category/TVL, compare the house watchlist with earlier candidates, and open any protocol for its model and farm plan. Token-recorded and excluded protocols have separate views. Model controls recalculate the ranked universe using the same engine as the submitted program.

In the competition sandbox, `node main.ts` reads `/input/snapshot.json` and writes `/output/board.json`, `/output/data.js`, `/output/dashboard/`, `/output/screenshots/`, and `/output/dossier.json`. For local development, `--input`, `--output`, and `MAKEFUN_OUTPUT_DIR` override those locations. The bundled input is an unchanged copy of the kit's sealed snapshot.

## Model

`dashboard/engine.js` runs in both Node and the browser. The valuation uses TVL, bounded seven-day TVL change, tracking age, and robust market-cap/TVL ratios from token-recorded peers in the snapshot. Small peer groups shrink toward the universe median. Detail pages disclose the factors and peer evidence. Low/base/high values are sensitivity scenarios, not confidence intervals. Missing age/growth and weak comparables are exposed rather than presented as measurements.

Farm plans depend on the recorded category and available chains. They distinguish recoverable capital from estimated fees, condition each action on actual product support and eligibility, and include monitoring and an exit. Unknown or restricted workflows direct the reader to research or skip instead of inventing a pool, points program, or guaranteed reward. This program never connects a wallet or executes transactions.

## Browser evidence

```sh
CHROME_PATH=/path/to/chrome npm run screenshots
node main.ts --input input/snapshot.json --output out
node scripts/verify-output.mjs
```

The screenshot script uses Puppeteer with an explicitly selected Chrome executable, blocks external requests, exercises real controls, and saves the board, protocol detail, and filtered views under `screenshots/`. The final program rebuilds the dossier from these actual images and its dashboard source using the kit's unmodified `vendor/makefun-board.ts`.

![Launch board](screenshots/1-board.png)

[Protocol research](screenshots/2-detail.png) · [Filtered early candidates](screenshots/3-filtered.png) · [Model controls](screenshots/4-model.png)

Browser and artifact checks are recorded in [docs/browser-validation.json](docs/browser-validation.json) and [docs/output-validation.json](docs/output-validation.json). Rebuild locally with `npm run build:local`, then run `npm run verify`.

The kit explicitly has **no local scoring grade**. Its pre-submit `check` validates the commit and recorded transcripts; make.fun runs the scoring grade on the server after submission. Submission details and validation results are recorded in [STATUS.md](STATUS.md).

## Provenance

- Competition: [Build the best token launch radar](https://make.fun/bounty/token-radar-01).
- Input: DefiLlama public protocol snapshot distributed by the competition kit; source and fetch time are preserved in the data and dashboard.
- Dossier builder: the make.fun starter's MIT-licensed library, preserved in `vendor/`.
- Implementation: authored and revised in recorded Codex sessions; private transcript bundles are submitted to make.fun and are not committed here.
- License: [MIT](LICENSE).
