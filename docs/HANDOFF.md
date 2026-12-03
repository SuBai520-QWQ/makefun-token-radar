# Central submission handoff

Public repository: https://github.com/SuBai520-QWQ/makefun-token-radar

Competition: https://make.fun/bounty/token-radar-01

Deadline: **2026-12-14T10:00:00Z**. Prize: **$1,325**. No entry fee.

This continuation prepares the code, real screenshots, dossier, validation and
GitHub repository. It does **not** bundle transcripts, sign an entry or submit.
No paid service, transaction or model endpoint is used by the entry.

## Reproduce

Use Node 22.18+ and run from the repository root:

```sh
npm ci
npm test
CHROME_PATH=/path/to/chrome npm run screenshots
npm run build:local
node scripts/verify-output.mjs out docs/output-validation.json
node scripts/reproduce.mjs
node scripts/serve.mjs
```

The program itself needs no installed dependencies. `puppeteer-core` is a dev
dependency used only by the screenshot script. The grader executes `node main.ts`
against `/input/snapshot.json` and writes to `/output/` without network access.
`out/` is an ignored, reproducible local artifact; the screenshots are committed.

## Validation limits

Final local results: 9/9 model tests on Node 22.23.4; 11/11 Chrome check groups;
4 real screenshots; all 40 watchlist protocols covered among 196 candidates;
7/7 artifact conditions; two identical isolated builds with no installed runtime
dependencies. Dossier: 1,314,475 bytes, including all 65,217 bytes of source text.

The local artifact verifier checks all seven published output conditions and
requires the dossier to equal the unmodified kit builder's output byte for byte.
Its JSON report is **not a score from make.fun**.

The attempted official local grade returns:

> token-radar-01 is a program/v1 competition: its scorer and reference data are
> not published in the kit

The official pre-submit check passes its local source checks. It fails
`transcripts_present` when no transcript bundle is supplied. Other transcript
checks therefore remain untested, and GitHub ownership and duplicate-entry checks
are adjudicated by the service at submission.

## Remaining central steps

1. Bundle the original recorded sessions that built this repository, including
   the interrupted runs and this continuation. Preserve the harness logs;
   generated browser reports and `run*.log` are not substitutes for native logs.
2. Resolve the final commit with `git rev-parse HEAD` and verify it is on `origin/main`.
3. Run the official check with the central bundle:

   ```sh
   node --use-env-proxy token-radar-01-kit/cli/makefun.mjs check \
     --kit token-radar-01-kit --repo . --commit <full-commit-sha> \
     --transcripts <central-transcripts.tar.gz> --json
   ```

4. Submit centrally before the deadline, then record the receipt and server score.

The repository includes `.makefun/owner.json`, an MIT license, and the three
competition-specific README badges. GitHub About must retain
`https://make.fun/bounty/token-radar-01` as its homepage and the `makefun` topic.
Current metadata and commit verification: [github-readiness.json](github-readiness.json).
The final check without transcripts is recorded in [pre-submit-check.json](pre-submit-check.json);
its sole failure is `transcripts_present`.
