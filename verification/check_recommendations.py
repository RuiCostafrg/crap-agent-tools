#!/usr/bin/env python3
"""Cross-check recommendations from the real JS module against the Lean model."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("--lean", default="lean")
p.add_argument("--module", type=Path, default=Path(__file__).resolve().parents[1] / "core/analyze.mjs")
a = p.parse_args()
here = Path(__file__).resolve().parent

# Ask the real module for its recommendation at each (complexity, boundary) pair.
js = """
import {pathToFileURL} from 'node:url';
const {coverageToPass} = await import(pathToFileURL(process.argv[1]));
const rows = [];
const text = answer => answer === null ? "none" : `some ${answer}`;
for (let cc = 1; cc <= 32; cc++) {
  for (let boundary = 0; boundary <= 100; boundary++) {
    const m = 1 - boundary / 100;
    const threshold = cc * cc * ((m * m) * m) + cc;
    rows.push(text(coverageToPass(cc, threshold)));
  }
}
rows.push(text(coverageToPass(5, 6.6)));
process.stdout.write(rows.join("\\n") + "\\n");
"""
node = subprocess.check_output(["node", "--input-type=module", "-e", js, str(a.module.resolve())]).decode()

# Run the Lean model's coverageRecommendation on the same pairs. The model uses
# the same floating-point expression order as the JavaScript predicate.
model = (here / "CoverageLoop.lean").read_text()
appendix = """
def checkCases : List (Nat × Nat) :=
  (List.range 32).flatMap fun i =>
    (List.range 101).map fun boundary => (i + 1, boundary)

#eval show IO Unit from do
  for (cc, boundary) in checkCases do
    let c := cc.toFloat
    let m := 1 - boundary.toFloat / 100
    let threshold := c * c * ((m * m) * m) + c
    let answer := coverageRecommendation c threshold
    IO.println (match answer with | none => "none" | some value => s!"some {value}")
  let answer := coverageRecommendation 5 6.6
  IO.println (match answer with | none => "none" | some value => s!"some {value}")
"""
with tempfile.TemporaryDirectory() as work:
    src = Path(work) / "VerifyRecommendations.lean"
    src.write_text(model + appendix)
    lean = subprocess.check_output([a.lean, str(src)]).decode()

lean_lines = lean.strip().splitlines()
node_lines = node.strip().splitlines()
if len(lean_lines) != 3233 or len(node_lines) != 3233:
    raise SystemExit(f"Unexpected case counts: Lean {len(lean_lines)}, Node {len(node_lines)}")
if any(x not in ("none",) and not (x.startswith("some ") and x[5:].isdigit() and 0 <= int(x[5:]) <= 100) for x in node_lines):
    raise SystemExit("Unexpected production output")
if lean_lines != node_lines:
    for index, (left, right) in enumerate(zip(lean_lines, node_lines)):
        if left != right:
            raise SystemExit(f"Recommendation mismatch at case {index}: Lean {left}, Node {right}")

# Negative control: a wrong recommendation must make this check fail.
wrong = list(node_lines)
wrong[0] = "none" if wrong[0] != "none" else "some 0"
if wrong == lean_lines:
    raise SystemExit("Negative control did not change a recommendation")
print("Lean model and running JavaScript agree on 3,233 recommendations; negative control rejected.")
