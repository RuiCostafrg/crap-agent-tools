#!/usr/bin/env python3
"""Check recommendations from an actual JS module, not a Lean port of the helper."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("--lean", default="lean")
p.add_argument("--module", type=Path, default=Path(__file__).resolve().parents[1] / "core/analyze.mjs")
a = p.parse_args()
js = """
import {pathToFileURL} from 'node:url';
const {coverageToPass} = await import(pathToFileURL(process.argv[1]));
const rows = [];
for (let cc = 1; cc <= 32; cc++) {
  for (let boundary = 0; boundary <= 100; boundary++) {
    const m = 1 - boundary / 100;
    const t = cc * cc * ((m * m) * m) + cc;
    rows.push(coverageToPass(cc, t));
  }
}
rows.push(coverageToPass(5, 6.6));
process.stdout.write(JSON.stringify(rows));
"""
raw = subprocess.check_output(["node", "--input-type=module", "-e", js, str(a.module.resolve())])
rows = json.loads(raw)
if len(rows) != 3233 or any(x is not None and (type(x) is not int or not 0 <= x <= 100) for x in rows):
    raise SystemExit("Unexpected production output")
encoded = ", ".join("none" if x is None else f"some {x}" for x in rows)
lean = """
def score (cc p : Nat) : Float :=
  let c := cc.toFloat
  let m := 1 - p.toFloat / 100
  c * c * ((m * m) * m) + c
def acceptable (cc : Nat) (threshold : Float) (answer : Option Nat) : Bool :=
  match answer with
  | none => (List.range 101).all (fun n => decide (score cc n > threshold))
  | some p => decide (score cc p ≤ threshold) &&
      (List.range p).all (fun n => decide (score cc n > threshold))
def observed : Array (Option Nat) := #[""" + encoded + """]
def accepted : Bool :=
  (List.range 3232).all (fun i => acceptable (1 + i / 101) (score (1 + i / 101) (i % 101)) (observed[i]?.join))
set_option maxRecDepth 10000 in
set_option maxHeartbeats 0 in
theorem all_production_recommendations_pass_and_are_minimal : accepted = true := by native_decide
theorem exact_decimal_boundary : acceptable 5 6.6 (observed[3232]?.join) = true := by native_decide
example : acceptable 5 (score 5 61) (some 0) = false := by native_decide
"""
with tempfile.TemporaryDirectory() as work:
    src = Path(work) / "VerifyRecommendations.lean"
    src.write_text(lean)
    subprocess.run([a.lean, str(src)], check=True)
print("Lean checked 3,233 recommendations from the running JavaScript module and one negative control.")
