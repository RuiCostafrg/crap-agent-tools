#!/usr/bin/env python3
"""Check that the proved forward loop still matches the JS source."""
import argparse
from pathlib import Path
import re
import subprocess

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("--lean", default="lean")
parser.add_argument("--module", type=Path)
args = parser.parse_args()
here = Path(__file__).resolve().parent
script = args.module or here.parent / "core/analyze.mjs"
text = script.read_text()
functions = re.findall(
    r"(?ms)^export function coverageToPass\(complexity, threshold\) \{\n(.*?)^\}",
    text,
)
if len(functions) != 1:
    raise SystemExit("Cannot identify a unique coverageToPass body; review proof binding.")
body = re.sub(r"(?m)^\s*//[^\n]*", "", functions[0])
body = re.sub(r"\s+", "", body)
expected = (
    "for(letpercent=0;percent<=100;percent++){"
    "constmissed=1-percent/100;"
    "constscore=complexity*complexity*(missed*missed*missed)+complexity;"
    "if(score<=threshold)returnpercent;"
    "}returnnull;"
)
if body != expected:
    raise SystemExit("coverageToPass differs from the proved forward loop; re-audit the model.")
subprocess.run([args.lean, str(here / "CoverageLoop.lean")], check=True)
print("Lean checked universal minimality, soundness, and completeness of the source-bound scan.")
