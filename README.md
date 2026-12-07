# Rubik's Cube solver

A from-scratch implementation of Kociemba's two-phase algorithm that solves
10 scrambled 3x3x3 cubes in a single run, as short as it can within a fixed
search budget.

## How it works

For each cube, the solver runs the two-phase search (phase 1: reach the
oriented, slice-solved subgroup; phase 2: finish inside it, with pruning
tables built at startup) in four deterministic variants — the cube as given,
its inverse, and two whole-cube relabellings that put a different axis on
U/D — each with a fixed node budget, and keeps the shortest solution found.
The search keeps going after its first solution instead of stopping there,
which is what makes its answers shorter than a plain first-solution
two-phase solver. The search is bounded by node counts only, never the
clock, so two runs write identical bytes.

## Run

```sh
node main.ts
```

It reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`), one move string per
cube in the half-turn metric. Node 22, standard library only, nothing to
install. On the kit's practice set it scores 707,227 against the house
two-phase baseline's 585,405, in about 21 seconds for all 10 cubes.
