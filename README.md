# rubiks-cube-solver-01-run-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/liuyue449-spec/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/liuyue449-spec/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A fast Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 29 November 2026" bounty, $175 in prizes. `main.ts` answers a set of 10 scrambled cubes in one run, in about 5 seconds on one CPU, with solutions averaging 20 moves on the practice set — score 641,782 against the house two-phase baseline's 564,967.

## Run it

```sh
node main.ts
```

It reads every cube from `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`).

## How it works

Herbert Kociemba's two-phase algorithm, implemented from scratch in one dependency-free file. Phase 1 brings the cube into the subgroup G1 (all corners and edges oriented, the middle-layer edges in place) using all 18 moves; phase 2 solves it inside G1 with the 10 moves that stay there. Both phases are searched with iterative deepening guided by pruning tables — exact distances found by breadth-first search in coordinate systems (twist, flip, slice; corner and edge permutations) and in pairs of those coordinates, which catch the interactions the single coordinates miss and keep the search trees small. Each cube is tried in three orientations of the phase-1 axis (U/D, F/B, R/L up), phase-1 endpoints are collected at the minimal depth and up to three moves deeper, each is solved in phase 2, and the shortest total wins; a combined search (both phases interleaved) is the fallback. Every limit is a node count, never the clock, so two runs write the same bytes.

---

<sub>Entered on [make.fun](https://make.fun/?ref=y9xqfw0n&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
