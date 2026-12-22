import { localToolPathHost, type ToolPathHost } from "./path-resolution.js";

const GREP_EXECUTABLES = new Set(["grep", "egrep", "fgrep"]);
const SHORT_VALUE_FLAGS = new Set(["e", "f", "m", "A", "B", "C", "D", "d"]);
const LONG_VALUE_FLAGS = new Set([
	"--regexp",
	"--file",
	"--max-count",
	"--after-context",
	"--before-context",
	"--context",
	"--devices",
	"--directories",
	"--binary-files",
	"--color",
	"--colour",
	"--label",
	"--include",
	"--exclude",
	"--exclude-from",
	"--exclude-dir",
]);

const BROAD_HOME_SUBDIRS = [
	"Library",
	"Library/Application Support",
	"Library/Caches",
	"Library/Containers",
	"Library/Group Containers",
	"Library/Developer",
] as const;

export interface BroadRecursiveSearchViolation {
	readonly executable: string;
	readonly target: string;
}

/**
 * Blocks recursive system `grep` invocations targeting broad filesystem/user roots
 * (such as `/`, `~`, `~/Library`, `~/Library/Application Support`), where BSD `grep`
 * reads multi-gigabyte binary or sparse image files line-by-line into memory.
 */
export function assertSafeCommandSearch(command: string, cwd: string, host: ToolPathHost = localToolPathHost): void {
	const violation = detectBroadRecursiveGrep(command, cwd, host);
	if (!violation) return;
	throw new Error(
		`Blocked recursive "${violation.executable}" targeting broad directory "${violation.target}". ` +
			"Recursive system grep on broad system/home directories scans caches and multi-GB binary/sparse files " +
			"(BSD grep buffers entire binary runs without newlines and can consume gigabytes of RAM). " +
			"Use the built-in `grep` tool (ripgrep) or `rg`, or narrow the path to a specific subdirectory with `-I` (skip binary files) and an explicit `timeout`.",
	);
}

export function detectBroadRecursiveGrep(
	command: string,
	cwd: string,
	host: ToolPathHost = localToolPathHost,
): BroadRecursiveSearchViolation | undefined {
	const home = normalizePosixPath(host.homeDirectory());
	for (const segment of splitShellCommands(command)) {
		const violation = inspectCommandSegment(segment, cwd, home, host);
		if (violation) return violation;
	}
	return undefined;
}

function inspectCommandSegment(
	tokens: readonly string[],
	cwd: string,
	home: string | undefined,
	host: ToolPathHost,
): BroadRecursiveSearchViolation | undefined {
	let index = 0;
	while (index < tokens.length && isEnvAssignment(tokens[index])) {
		index += 1;
	}
	if (index >= tokens.length) return undefined;

	const rawExecutable = tokens[index];
	const executable = basename(rawExecutable);
	if (!GREP_EXECUTABLES.has(executable)) return undefined;

	let recursive = false;
	let hasExplicitPattern = false;
	let endOfOptions = false;
	const positionals: string[] = [];

	for (let i = index + 1; i < tokens.length; i += 1) {
		const token = tokens[i];
		if (!endOfOptions && token === "--") {
			endOfOptions = true;
			continue;
		}
		if (!endOfOptions && token.startsWith("--")) {
			const eqIndex = token.indexOf("=");
			const flagName = eqIndex >= 0 ? token.slice(0, eqIndex) : token;
			if (flagName === "--recursive" || flagName === "--dereference-recursive") {
				recursive = true;
			}
			if (flagName === "--regexp" || flagName === "--file") {
				hasExplicitPattern = true;
			}
			if (eqIndex < 0 && LONG_VALUE_FLAGS.has(flagName)) {
				i += 1;
			}
			continue;
		}
		if (!endOfOptions && token.startsWith("-") && token.length > 1) {
			let consumedRest = false;
			for (let c = 1; c < token.length; c += 1) {
				const ch = token[c];
				if (ch === "r" || ch === "R") {
					recursive = true;
				}
				if (ch === "e" || ch === "f") {
					hasExplicitPattern = true;
				}
				if (SHORT_VALUE_FLAGS.has(ch)) {
					if (c === token.length - 1) {
						i += 1;
					}
					consumedRest = true;
					break;
				}
			}
			if (consumedRest) continue;
			continue;
		}
		positionals.push(token);
	}

	if (!recursive) return undefined;
	const targetPaths = hasExplicitPattern ? positionals : positionals.slice(1);
	for (const rawTarget of targetPaths) {
		if (isBroadRootTarget(rawTarget, cwd, home, host)) {
			return { executable, target: rawTarget };
		}
	}
	return undefined;
}

function isBroadRootTarget(rawTarget: string, cwd: string, home: string | undefined, host: ToolPathHost): boolean {
	const cleaned = stripTrailingSlashes(rawTarget.trim());
	if (!cleaned) return false;

	if (cleaned === "/" || /^[A-Za-z]:[\\/]?$/.test(cleaned)) {
		return true;
	}

	const normalized = normalizeTargetWithHome(cleaned, home);
	if (normalized === "~") return true;
	if (normalized.startsWith("~/")) {
		const rel = normalized.slice(2);
		for (const subdir of BROAD_HOME_SUBDIRS) {
			if (rel === subdir) return true;
		}
	}

	if (home) {
		const resolved = normalizePosixPath(resolveAbsoluteTarget(cleaned, cwd, home, host));
		if (resolved === "/" || resolved === home) return true;
		for (const subdir of BROAD_HOME_SUBDIRS) {
			if (resolved === `${home}/${subdir}`) return true;
		}
	}

	return false;
}

const HOME_VAR = "$HOME";
const BRACED_HOME_VAR = `$\{HOME}`;

function normalizeTargetWithHome(target: string, home: string | undefined): string {
	let value = target.replace(/\\/g, "/");
	value = stripTrailingSlashes(value);
	if (value === HOME_VAR || value === BRACED_HOME_VAR) return "~";
	if (value.startsWith(`${HOME_VAR}/`)) return `~/${value.slice(HOME_VAR.length + 1)}`;
	if (value.startsWith(`${BRACED_HOME_VAR}/`)) return `~/${value.slice(BRACED_HOME_VAR.length + 1)}`;
	if (home) {
		if (value === home) return "~";
		if (value.startsWith(`${home}/`)) return `~/${value.slice(home.length + 1)}`;
	}
	return value;
}

function resolveAbsoluteTarget(target: string, cwd: string, home: string, host: ToolPathHost): string {
	const normalized = target.replace(/\\/g, "/");
	if (normalized === "~" || normalized === HOME_VAR || normalized === BRACED_HOME_VAR) return home;
	if (normalized.startsWith("~/")) return `${home}/${normalized.slice(2)}`;
	if (normalized.startsWith(`${HOME_VAR}/`)) return `${home}/${normalized.slice(HOME_VAR.length + 1)}`;
	if (normalized.startsWith(`${BRACED_HOME_VAR}/`)) return `${home}/${normalized.slice(BRACED_HOME_VAR.length + 1)}`;
	if (normalized.startsWith("/")) return host.path.resolve(normalized);
	if (normalized.includes("$") || normalized.includes("`")) return normalized;
	return host.path.resolve(cwd, normalized);
}

function normalizePosixPath(value: string | undefined): string | undefined {
	if (!value) return undefined;
	return stripTrailingSlashes(value.replace(/\\/g, "/"));
}

function stripTrailingSlashes(value: string): string {
	if (value === "/") return "/";
	let end = value.length;
	while (end > 1 && (value[end - 1] === "/" || value[end - 1] === "\\")) {
		end -= 1;
	}
	return value.slice(0, end);
}

function basename(executable: string): string {
	const normalized = executable.replace(/\\/g, "/");
	const slash = normalized.lastIndexOf("/");
	return slash >= 0 ? normalized.slice(slash + 1) : normalized;
}

function isEnvAssignment(token: string): boolean {
	return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

/**
 * Splits a shell command line into simple-command token arrays on control operators
 * (`;`, `|`, `&&`, `||`, `&`, `\n`), stripping redirection tokens and respecting quotes/escapes.
 */
function splitShellCommands(command: string): string[][] {
	const segments: string[][] = [];
	let current: string[] = [];
	let token = "";
	let hasToken = false;
	let quote: "'" | '"' | undefined;
	let skipNextAsRedirectTarget = false;

	const flushToken = (): void => {
		if (!hasToken) return;
		if (skipNextAsRedirectTarget) {
			skipNextAsRedirectTarget = false;
		} else if (!isStandaloneRedirect(token)) {
			current.push(token);
		}
		token = "";
		hasToken = false;
	};

	const flushSegment = (): void => {
		flushToken();
		skipNextAsRedirectTarget = false;
		if (current.length > 0) {
			segments.push(current);
			current = [];
		}
	};

	for (let i = 0; i < command.length; i += 1) {
		const ch = command[i];

		if (quote === "'") {
			if (ch === "'") {
				quote = undefined;
			} else {
				token += ch;
				hasToken = true;
			}
			continue;
		}

		if (quote === '"') {
			if (ch === "\\" && i + 1 < command.length) {
				const next = command[i + 1];
				if (next === '"' || next === "\\" || next === "`" || next === "\n") {
					token += next;
					hasToken = true;
					i += 1;
					continue;
				}
			}
			if (ch === '"') {
				quote = undefined;
			} else {
				token += ch;
				hasToken = true;
			}
			continue;
		}

		if (ch === "\\" && i + 1 < command.length) {
			token += command[i + 1];
			hasToken = true;
			i += 1;
			continue;
		}

		if (ch === "'" || ch === '"') {
			quote = ch;
			hasToken = true;
			continue;
		}

		if (ch === "#" && !hasToken) {
			while (i < command.length && command[i] !== "\n") i += 1;
			flushSegment();
			continue;
		}

		if (ch === "\n" || ch === ";") {
			flushSegment();
			continue;
		}

		if (ch === "|" || ch === "&") {
			if (command[i + 1] === ch) i += 1;
			flushSegment();
			continue;
		}

		if (ch === ">" || ch === "<") {
			// Handle fd-prefixed redirects like `2>/dev/null` or `2>&1`
			if (hasToken && /^\d+$/.test(token)) {
				token = "";
				hasToken = false;
			} else {
				flushToken();
			}
			if (command[i + 1] === ch || command[i + 1] === "&") {
				i += 1;
				if (command[i] === "&") {
					// e.g. 2>&1 — consume target fd
					while (i + 1 < command.length && !/[\s;|&<>()]/.test(command[i + 1])) i += 1;
					continue;
				}
			}
			skipNextAsRedirectTarget = true;
			continue;
		}

		if (ch === " " || ch === "\t" || ch === "\r") {
			flushToken();
			continue;
		}

		token += ch;
		hasToken = true;
	}

	flushSegment();
	return segments;
}

function isStandaloneRedirect(token: string): boolean {
	return /^\d*(?:>>?|<<?|[<>]&)/.test(token);
}
