# crap-agent-tools plan

Drafted 2026-11-13. `crap-agent-tools` is a working name. The implementing
thread should correct this plan wherever real tool behaviour contradicts it.

## Goal

A coding agent can ask "which functions I just changed are riskiest, and what
tests are missing?" and get a short, structured, deterministic answer built on
`ts-crap`.

## Known constraints

- The tool is read-only: no code edits, no writes outside a temp directory, no
  network calls of its own.
- Output goes into a model's context, so it is bounded and stable in order.
- On this Android/Termux host the `typescript-crap` npm launcher does not run
  under Termux's node and skips the Linux platform package. The static
  linux-arm64 release binary (v2.4.0) does run. Locating the scanner must not
  assume the npm launcher works.
- Naming a file inside a directory `ts-crap` excludes (`dist/`,
  `node_modules/`) is a hard error, so diff selection must apply the same
  exclusions before invoking it.

## Milestones

### M1 — Core — done

- Bounded process runner (timeout, output cap, no shell).
- Diff selection: changed files against a merge base, filtered to what
  `ts-crap` accepts.
- Run `ts-crap` with JSON output, validate the report version and shape.
- Return a ranked list of changed functions: path, line, complexity,
  coverage, CRAP score, gate result, and a plain statement of missing
  evidence.

**Acceptance:** tests cover no changed functions, scanner missing, scanner
timeout, malformed JSON, unexpected report version, excluded paths in the
diff, and output over the bound. Results are identical across repeated runs.

**Status (met):** `core/` (`analyze.mjs`, `exec.mjs`, `git.mjs`, `scanner.mjs`,
`ts-crap.mjs`); 21 tests in `test/core.test.mjs`, two of them against the
real ts-crap 2.4.0 binary when `TS_CRAP_TEST_BIN` is set. Beyond the plan:
untracked and renamed files count as changed; a changed line belongs to the
innermost function containing it; coverage is optional (without it every
score is the worst case and the answer says so); stale coverage, oversized
scanner output and rows naming unselected files are refused; names and paths
are stripped of control and bidirectional characters; minimum scanner version
is 2.4.0 (`--on-syntax-error report`).

### M2 — Pi extension — done

- One tool with a small parameter set (base ref, limit, threshold).
- Structured result plus a short text summary.
- Follows the structure and safety notes of `pi-android-screenshots`.

**Acceptance:** loads in a real Pi session on this host with `pi -e`, and
returns a correct answer for a throwaway repository. Nothing is installed
permanently into the live Pi configuration.

**Status (met):** `pi-extension/index.ts` registers `changed_risk` (parameters
base, limit, threshold, coverage, scope; read-only annotations; prompt snippet
and guidelines). Name, description, schemas and argument checks live in
`core/surface.mjs` so M3 can reuse them. The project root is the session's
`cwd`; the scanner comes from `CRAP_AGENT_TS_CRAP` or PATH, never from tool
arguments, which are a closed set. Verified on Pi 1.5.2: `test/pi.test.mjs`
runs a real `pi --mode json -e …` session (no discovered extensions, no
context files, no session file, offline) with a scripted model built on Pi's
own faux provider, and checks the ranked answer, an unknown argument, an
invalid limit and a missing scanner. A follow-up on Pi 1.6.1 passed the full
36-test suite with both real scanners, including the direct and MCP Pi tests.
In a separate live session on a TypeScript fixture, GPT-6.2-Sol chose
`changed_risk` as its first tool call from a plain-language risk question.
It reported the worst-case score and explained the missing coverage evidence.
*Correction:* the test must remove `NODE_TEST_CONTEXT` from Pi's environment,
or Pi, being a Node program, reports to the test runner and the results vanish.

### M3 — MCP server (conditional) — done

- Same core behind an MCP stdio server.
- Build only if it stays a thin adapter. Otherwise record why it was skipped.

**Acceptance:** one tool, same result shape as the Pi extension, covered by a
protocol-level test.

**Status (met):** `mcp-server/server.mjs`, about 110 lines with no dependencies:
newline-delimited JSON-RPC over stdio, protocol versions 2025-11-25 and
2025-06-18 (the first with structured tool output), `initialize`, `ping`,
`tools/list`, `tools/call`, `notifications/cancelled` (aborts the scan and
sends no reply), at most 4 calls in flight, 1 MiB message cap. It reuses
`core/surface.mjs` unchanged, so the tool, schemas and text are identical to
the Pi extension. Project root: `CRAP_AGENT_ROOT` or the directory the client
starts it in. `test/mcp.test.mjs` drives the real process over pipes;
`test/pi.test.mjs` also reaches it through Pi's built-in MCP client
(registered for one session with `pi.registerMcpServer`) and checks the
answer equals the extension's. *Finding:* Pi gives MCP servers `codemode`
exposure by default; a server meant to be called directly needs
`"exposure": "direct"`.

### M4 — Scanner discovery and README — done

- Documented lookup order for the scanner: explicit path, project
  `node_modules`, PATH.
  *Correction:* the project binary is opt-in (`allowProjectScanner`), because
  it comes from the repository under analysis; and it is the platform
  package's native binary, not the npm launcher, which refuses this host. A
  broken candidate is an error, never a silent fall-through to the next one.
  (Implemented in M1, `core/scanner.mjs`.)
- README: what it does, what it does not do, privacy, limits, removal.
- CI workflow file for the tests (not pushed anywhere yet).

**Acceptance:** a stranger can install and remove it from the README alone.

**Status (met):** `README.md` covers what it does and does not do, requirements
and scanner lookup, arguments and operator variables, Pi (one-off `pi -e`,
`pi install`, `pi remove`), MCP client configuration and removal, limits,
privacy and tests. The Pi install and removal steps were run against an
isolated `PI_CODING_AGENT_DIR`, which also confirmed that the installed package form
loads the tool; the live configuration was not touched.
`.github/workflows/test.yml` runs the tests on Node 22 and 24 against the
pinned npm platform binary (not pushed; never run). *Correction:* Node 22 is the
minimum, because `node --test` with a glob needs it; `engines` says so.

### M5 — Extension points (design only) — done

- A scanner interface that `dotnet-crap` could implement.
- A place for mutation evidence once `ts-crap` reports it.

**Acceptance:** a short design section; no second scanner is built.

**Status (met; the scanner half was then built as M6):** README "Extension points" lists the adapter's members, the
function-row roles a `dotnet-crap` adapter maps onto, and where mutation
evidence would enter (`parseReport` rows, a new evidence kind, additive
schema). No second scanner and no mutation parsing were built.

### M6 — C# through dotnet-crap — done

Added 2026-11-15 at the owner's request (M5 had left it as design only).

- `core/dotnet-crap.mjs`: an adapter of the M5 shape for dotnet-crap 0.1.0+.
- The core runs every scanner whose language has changed files and merges
  their functions into one ranking.
- New arguments `language` and per-language `coverage`. Result schema v2:
  `scanners[]` replaces `scanner`, `threshold`, `gate` and `coverageSupplied`.
  Rows gain `language`.

**Acceptance:** fake-scanner tests for report parsing, retry, exclusions and
mixed diffs; real dotnet-crap end to end; a Pi session over MCP that scores a
mixed TypeScript and C# change.

**Status (met):** `test/dotnet.test.mjs` (6 tests, 2 against the real
binaries) and the Pi MCP session test; README and CI updated (CI fetches
dotnet-crap 0.1.0 with a pinned checksum); full suite 36/36 with real ts-crap
2.4.0, dotnet-crap 0.1.0 and Pi 1.5.2. *Findings, checked against dotnet-crap
0.1.0:*

- The report has no version field and no per-function gate result. The
  adapter computes `crap > threshold` and refuses a report whose `failed`
  disagrees.
- Per-function coverage is `null` when no coverage point lies inside the
  function. That surfaces as the new evidence kind `no_function_coverage`.
- Invalid C# stops the whole scan (exit 2), so the core rescans without the
  named file (at most 10 times) and lists it under `syntaxErrors` without a
  line number.
- `bin/`, `obj/`, `.git/` and `*.g.cs`, `*.generated.cs`, `*.designer.cs`
  are skipped silently by the scanner; the tool filters and counts them.
- There is no project configuration file; the threshold defaults to 10.
- Scanners are located lazily: a missing dotnet-crap matters only when C#
  files changed. For a mixed diff, the error's hint suggests `language`.

### M7 — Current stack and mutation evidence — done

- dotnet-crap 0.4.0 and newer report executable lines with missing coverage
  points separately from lines with zero hits. The wrapper exposes both.
- `mutationReport` supports existing Oximut JSON through the TypeScript
  scanner. Mutation gate failures and per-function outcomes appear alongside
  file coverage and CRAP scores in both Pi and MCP.
- The current stack passed all 40 tests locally with Pi 1.7.0, ts-crap 3.0.1,
  and dotnet-crap 1.0.0. The minimum scanner versions passed all 37 applicable
  tests. The CI workflow covers both pairs and runs Pi on the current pair.
- ts-crap 3.0.1 accepts stable Oximut reports that count timeouts as detected.
  The current CI matrix pins that version and includes a timeout fixture that
  checks parity between Pi and MCP.

### M8 — Project evidence defaults — done

Merged in PR #4.

- `crap-agent-tools.json` at the project root can name default coverage files
  per language and an Oximut report. Both Pi and MCP use them.
- Per-call paths override the defaults. Missing defaults are skipped with a
  note, while a missing path passed explicitly is an error.
- `useProjectEvidence: false` turns the defaults off for one call.

### M9 — Undetected mutant locations — done

The follow-up named after M7: say *which* mutants survived or went unreached,
not only how many.

- ts-crap reports per-function counts only, so `readMutants` in the
  TypeScript adapter reads the Oximut report ts-crap has already accepted.
- It assigns each survived or unreached mutant to the innermost function
  whose lines contain the whole edit.
- It leaves out acknowledged equivalents, using ts-crap's matching rule on
  path, function identity, operator, original and replacement.
- It lists up to 5 per function, those on changed lines first.

**Acceptance:**
- Locations appear only when the matched counts equal ts-crap's. Otherwise
  the function is marked `undetectedLocations: "unavailable"`.
- Covered by a fake-scanner test (nesting, equivalents, ordering, the bound,
  a count mismatch) and the real ts-crap test through Pi and MCP.

**Status (met):** full suite 42/42 locally with ts-crap 3.0.1, dotnet-crap
1.0.0 and Pi 1.7.0.

*Limit:* matching is by line, because ts-crap's function spans use UTF-8 byte
columns and Oximut's locations use UTF-16 columns. Two functions on one line
make the match ambiguous. The count check then withholds the locations rather
than guessing.

## Out of scope

- Editing code or writing tests on the agent's behalf.
- Creating a GitHub repository or publishing to npm.
- Depending on unreleased `ts-crap` features.

## Decisions for the owner

Decided 2026-11-15:

1. Name: **crap-agent-tools**, kept.
2. Repository: its own, public at RuiCostafrg/crap-agent-tools. It covers
   both TypeScript (ts-crap) and C# (dotnet-crap), so it does not live inside
   either scanner's repository.
3. MCP surface: **kept**.
4. License: **MIT**.
