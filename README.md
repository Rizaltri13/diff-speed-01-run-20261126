[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/Rizaltri13/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/Rizaltri13/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

# diff-speed-01 — a faster drop-in for makefun-diff 1.0.0

Entry for the [make.fun bounty **diff-speed-01-run-20261126**](https://make.fun/bounty/diff-speed-01-run-20261126) — "Diff two texts faster": write a faster drop-in for make.fun's own `makefun-diff 1.0.0` that answers exactly as it does on every case.

`solve.js` is a dependency-free ES module whose `run(input)` returns makefun-diff
1.0.0's patch of `{ old, new }` as one JSON string — byte for byte, on every input.
`main.ts` is the program the harness runs: it reads every case from
`/input/cases.json`, answers each with `run`, and writes `/output/answers.json`.

## How it is faster

The reference's rule is kept exactly (common prefix, then common suffix, then
Myers's greedy search with the house tie-break — a deletion wins over an
insertion when both reach the same point — and the same hunk layout), but the
machinery around it is rebuilt for speed:

- **Lines are interned to small integer ids** (a line's id packs its bare text
  with whether it ended in `\n`, so `"a\n"` and `"a"` never collide). Every
  comparison in the search is then one integer compare instead of a string
  compare, and the common prefix/suffix scans run on ids.
- **The greedy search keeps only the furthest x per diagonal** in flat
  `Int32Array` rows — no path object, no linked history component per
  diagonal, no per-step allocation at all. The edit script is rebuilt by
  walking those rows backwards, deciding each move exactly as the forward
  search decided it, with each kept run bounded by the previous point.
- **Runs are merged while walking backwards**, so no per-line op list is ever
  built; the patch is rendered straight into one string array and joined once.

Nothing is cached from one case to the next: the intern map and every scratch
array live inside one `run()` call.

## Local check

```sh
# practice set, through the same driver the harness uses:
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
# then score it with the kit's sealed scorer:
MAKEFUN_OUTPUT_DIR=/tmp/out MAKEFUN_REFERENCE_DIR=<kit>/practice/reference \
  MAKEFUN_SCORES_DIR=/tmp/scores node <kit>/program/scorer/main.ts
```

Verified against the reference on the practice set (4/4 identical), 320 cases
drawn from the kit's own generator under fresh seeds (0 mismatches), 44
hand-built edge cases (empty texts, bare final lines, CRLF, identical texts,
moved blocks, repeated lines — 0 mismatches) and 7,000 tiny random texts
(0 mismatches). The final ranking runs on a set drawn from drand round
34376552, which nobody can know while entries are open; the generator-drawn
cases above come from the same generator, so the same tie-breaks and edge
shapes are covered. On the practice set the entry's `run()` is about 3.9×
faster than makefun-diff 1.0.0, and the whole program about 2.2–3.2× faster.

## License

MIT — see [LICENSE](LICENSE).
