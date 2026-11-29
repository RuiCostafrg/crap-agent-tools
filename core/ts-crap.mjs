// Scanner adapter for ts-crap (https://github.com/RuiCostafrg/typescript-crap).
// Everything specific to one scanner lives here: which files it accepts, how it
// is invoked, and how its JSON report and coverage input are read. A second
// scanner with the same report roles is another object of this shape
// (see dotnet-crap.mjs).
import path from "node:path";
import { ToolError } from "./exec.mjs";
import { invalidReport, isCount, isLine, isPath, isScore, parseObject, readBounded, readNativeCoverage } from "./adapter-util.mjs";

const SOURCE = /\.(?:ts|tsx|mts|cts)$/;
const DECLARATION = /\.d\.(?:ts|mts|cts)$/;
const DEFAULT_EXCLUDED = ["node_modules", ".git", "target", "dist", "build", "coverage"];
const MAX_CONFIG_BYTES = 1024 * 1024;
const invalid = reason => invalidReport("ts-crap", reason);
const mutationOutcomes = ["killed", "survived", "no_coverage", "timeout", "invalid", "infrastructure_error", "resource_exhausted", "skipped"];

// ts-crap validates the input Oximut report. Validate the scanner's parallel
// per-function result here, including its own outcome counts.
function parseMutation(report, functions) {
  const mutation = report.mutation;
  if (mutation === null || typeof mutation !== "object" ||
      mutation.tool !== "oximut" || mutation.report_schema_version !== 1 ||
      typeof mutation.run_complete !== "boolean" || !["all", "subset", "unknown"].includes(mutation.mutators) ||
      !Array.isArray(mutation.functions) || mutation.functions.length !== functions.length) {
    throw invalid("mutation must be an Oximut v1 result with evidence parallel to functions");
  }
  mutation.functions.forEach((item, index) => {
    const at = `mutation.functions[${index}]`;
    const source = report.functions[index];
    if (item === null || typeof item !== "object" || typeof source.identity !== "string" ||
        !["path", "name", "line", "column", "identity"].every(key => item[key] === source[key])) {
      throw invalid(`${at} does not match its scored function`);
    }
    const equivalent = item.equivalent === undefined ? 0 : item.equivalent;
    const counts = [...mutationOutcomes.map(key => item[key]), equivalent];
    if (!isCount(item.mutants) || !counts.every(isCount) ||
        counts.reduce((total, count) => total + count, 0) !== item.mutants ||
        !["none", "inconclusive", "scored"].includes(item.evidence) ||
        (item.evidence === "none") !== (item.mutants === 0) ||
        item.failed !== (item.survived > 0 || item.no_coverage > 0) || (item.failed && !source.failed)) {
      throw invalid(`${at} has inconsistent mutation evidence`);
    }
    functions[index].mutation = {
      evidence: item.evidence,
      killed: item.killed, survived: item.survived, noCoverage: item.no_coverage,
      timedOut: item.timeout, equivalent,
      otherInconclusive: item.invalid + item.infrastructure_error + item.resource_exhausted + item.skipped,
      failsGate: item.failed,
    };
  });
  return { tool: "oximut", runComplete: mutation.run_complete, mutatorScope: mutation.mutators };
}

export const tsCrap = {
  id: "typescript",
  name: "ts-crap",
  command: "ts-crap",
  language: "TypeScript",
  minimumVersion: [2, 4, 0], // --on-syntax-error report
  mutationMinimumVersion: [2, 6, 0],
  versionArguments: ["--version"],

  installHint: "Install it with `npm install --save-dev --save-exact typescript-crap` (then allow the project scanner) " +
    "or put a release binary on PATH: https://github.com/RuiCostafrg/typescript-crap#install",

  /**
   * The native binary of the npm platform package, bypassing the Node launcher
   * (which refuses to run on unlisted platforms such as Android). Android runs
   * the static musl Linux build.
   */
  projectBinaries(root, platform = process.platform, arch = process.arch) {
    const os = platform === "android" ? "linux" : platform;
    if (!["linux", "darwin", "win32"].includes(os) || !["x64", "arm64"].includes(arch)) return [];
    const file = os === "win32" ? "ts-crap.exe" : "ts-crap";
    return [path.join(root, "node_modules", `typescript-crap-${os}-${arch}`, "bin", file)];
  },

  parseVersion(text) {
    const match = /^ts-crap (\d+)\.(\d+)\.(\d+)/.exec(text);
    return match ? match.slice(1).map(Number) : null;
  },

  /** Directory names the scanner refuses to scan; explicit files inside them are errors. */
  async excludedDirectories(root) {
    const text = await readBounded(path.join(root, "ts-crap.json"), MAX_CONFIG_BYTES);
    try {
      const configured = JSON.parse(text ?? "null")?.excluded_directories;
      if (Array.isArray(configured) && configured.every(name => typeof name === "string")) return configured;
    } catch { /* ts-crap reports an invalid config itself */ }
    return DEFAULT_EXCLUDED;
  },

  /** A file of this language that can hold functions (declaration files cannot). */
  isSource: file => SOURCE.test(file) && !DECLARATION.test(file),

  /** Whether the scanner accepts the source file; false means it is excluded. */
  selects(file, excludedDirectories) {
    if (!SOURCE.test(file) || DECLARATION.test(file)) return false;
    return !file.split("/").slice(0, -1).some(part => excludedDirectories.includes(part));
  },

  scanArguments({ root, files, coverage, threshold, mutationReport }) {
    return ["--root", root, "--format", "json", "--on-syntax-error", "report",
      ...(coverage ? ["--coverage", coverage] : []),
      ...(mutationReport ? ["--mutation-report", mutationReport] : []),
      ...(threshold === undefined ? [] : ["--threshold", String(threshold)]),
      "--", ...files];
  },

  // Exit 0: gate passed. Exit 1: gate failed, report still written. Anything else: no report.
  hasReport: code => code === 0 || code === 1,

  /** Validate a JSON report (schema report-v1) and return only the fields this tool uses. */
  parseReport(text, { mutationRequested = false } = {}) {
    const report = parseObject("ts-crap", text);
    if (report.version !== 1) {
      throw new ToolError("unsupported_report_version",
        `ts-crap wrote report version ${JSON.stringify(report.version) ?? "undefined"}; this tool reads version 1 only.`,
        "Update this tool, or use a ts-crap release that writes report version 1.");
    }
    if (!isScore(report.threshold)) throw invalid("threshold must be a finite nonnegative number");
    for (const key of ["failed", "completeness_failed"]) {
      if (typeof report[key] !== "boolean") throw invalid(`${key} must be a boolean`);
    }
    for (const key of ["files_scanned", "files_missing_coverage", "functions_missing_coverage"]) {
      if (!isCount(report[key])) throw invalid(`${key} must be a nonnegative integer`);
    }
    if (!Array.isArray(report.functions)) throw invalid("functions must be an array");
    const functions = report.functions.map((item, index) => {
      const at = `functions[${index}]`;
      if (item === null || typeof item !== "object") throw invalid(`${at} must be an object`);
      if (!isPath(item.path)) throw invalid(`${at}.path must be a root-relative path`);
      if (typeof item.name !== "string") throw invalid(`${at}.name must be a string`);
      for (const key of ["line", "column", "end_line", "complexity"]) {
        if (!isLine(item[key])) throw invalid(`${at}.${key} must be a positive integer`);
      }
      if (item.end_line < item.line) throw invalid(`${at}.end_line is before its line`);
      if (!isScore(item.coverage) || item.coverage > 1) throw invalid(`${at}.coverage must be a number from 0 to 1`);
      if (!isScore(item.crap)) throw invalid(`${at}.crap must be a finite nonnegative number`);
      if (typeof item.failed !== "boolean") throw invalid(`${at}.failed must be a boolean`);
      return {
        path: item.path, name: item.name, line: item.line, column: item.column, endLine: item.end_line,
        complexity: item.complexity, coverage: item.coverage, coverageMeasured: true, crap: item.crap, failed: item.failed,
      };
    });
    const listed = report.syntax_errors ?? [];
    if (!Array.isArray(listed)) throw invalid("syntax_errors must be an array");
    const syntaxErrors = listed.map((item, index) => {
      const at = `syntax_errors[${index}]`;
      if (item === null || typeof item !== "object") throw invalid(`${at} must be an object`);
      if (typeof item.path !== "string" || !item.path) throw invalid(`${at}.path must be a string`);
      if (!isLine(item.line) || !isLine(item.column)) throw invalid(`${at} must have a positive line and column`);
      return { path: item.path, line: item.line, column: item.column };
    });
    const mutation = mutationRequested ? parseMutation(report, functions) : undefined;
    if (mutation && !report.failed && functions.some(item => item.mutation.failsGate)) {
      throw invalid("a failing mutation gate requires a failing report");
    }
    return { threshold: report.threshold, failed: report.failed, completenessFailed: report.completeness_failed, functions, syntaxErrors, mutation };
  },

  /** Line hits from the native coverage-v1 file, or null. */
  readCoverage: readNativeCoverage,

  /** ts-crap reports unparsable files itself (--on-syntax-error report). */
  syntaxErrorPath: () => null,
};
