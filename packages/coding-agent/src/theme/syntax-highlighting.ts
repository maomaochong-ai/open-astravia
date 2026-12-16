import { createRequire } from "node:module";
import type { Theme } from "./theme.js";
import { theme } from "./theme-state.js";

type CliHighlightTheme = Record<string, (value: string) => string>;

interface CliHighlightModule {
	highlight: (
		code: string,
		options?: {
			language?: string;
			ignoreIllegals?: boolean;
			theme?: CliHighlightTheme;
		},
	) => string;
	supportsLanguage: (name: string) => boolean;
}

const CLI_HIGHLIGHT_SPECIFIER = "cli-highlight";

let cachedTheme: Theme | undefined;
let cachedHighlightTheme: CliHighlightTheme | undefined;
let cachedCliHighlight: CliHighlightModule | null | undefined;

function getCliHighlight(): CliHighlightModule | null {
	if (cachedCliHighlight !== undefined) return cachedCliHighlight;
	try {
		const require = createRequire(import.meta.url);
		const loaded = require(CLI_HIGHLIGHT_SPECIFIER) as Partial<CliHighlightModule>;
		if (typeof loaded.highlight === "function" && typeof loaded.supportsLanguage === "function") {
			cachedCliHighlight = {
				highlight: loaded.highlight,
				supportsLanguage: loaded.supportsLanguage,
			};
			return cachedCliHighlight;
		}
	} catch {
		// Hosts that do not ship cli-highlight (such as packaged desktop main) fall back to plain lines.
	}
	cachedCliHighlight = null;
	return null;
}

function getHighlightTheme(activeTheme: Theme): CliHighlightTheme {
	if (cachedTheme !== activeTheme || !cachedHighlightTheme) {
		cachedTheme = activeTheme;
		cachedHighlightTheme = {
			keyword: (value) => activeTheme.fg("syntaxKeyword", value),
			built_in: (value) => activeTheme.fg("syntaxType", value),
			literal: (value) => activeTheme.fg("syntaxNumber", value),
			number: (value) => activeTheme.fg("syntaxNumber", value),
			string: (value) => activeTheme.fg("syntaxString", value),
			comment: (value) => activeTheme.fg("syntaxComment", value),
			function: (value) => activeTheme.fg("syntaxFunction", value),
			title: (value) => activeTheme.fg("syntaxFunction", value),
			class: (value) => activeTheme.fg("syntaxType", value),
			type: (value) => activeTheme.fg("syntaxType", value),
			attr: (value) => activeTheme.fg("syntaxVariable", value),
			variable: (value) => activeTheme.fg("syntaxVariable", value),
			params: (value) => activeTheme.fg("syntaxVariable", value),
			operator: (value) => activeTheme.fg("syntaxOperator", value),
			punctuation: (value) => activeTheme.fg("syntaxPunctuation", value),
		};
	}
	return cachedHighlightTheme;
}

export function highlightCode(code: string, language?: string): string[] {
	const cliHighlight = getCliHighlight();
	if (!cliHighlight) return code.split("\n");
	const supportedLanguage = language && cliHighlight.supportsLanguage(language) ? language : undefined;
	try {
		return cliHighlight
			.highlight(code, {
				language: supportedLanguage,
				ignoreIllegals: true,
				theme: getHighlightTheme(theme),
			})
			.split("\n");
	} catch {
		return code.split("\n");
	}
}

export function getLanguageFromPath(filePath: string): string | undefined {
	const extension = filePath.split(".").pop()?.toLowerCase();
	if (!extension) return undefined;
	return LANGUAGE_BY_EXTENSION[extension];
}

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
	ts: "typescript",
	tsx: "typescript",
	js: "javascript",
	jsx: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	py: "python",
	rb: "ruby",
	rs: "rust",
	go: "go",
	java: "java",
	kt: "kotlin",
	swift: "swift",
	c: "c",
	h: "c",
	cpp: "cpp",
	cc: "cpp",
	cxx: "cpp",
	hpp: "cpp",
	cs: "csharp",
	php: "php",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	fish: "fish",
	ps1: "powershell",
	sql: "sql",
	html: "html",
	htm: "html",
	css: "css",
	scss: "scss",
	sass: "sass",
	less: "less",
	json: "json",
	yaml: "yaml",
	yml: "yaml",
	toml: "toml",
	xml: "xml",
	md: "markdown",
	markdown: "markdown",
	dockerfile: "dockerfile",
	makefile: "makefile",
	cmake: "cmake",
	lua: "lua",
	perl: "perl",
	r: "r",
	scala: "scala",
	clj: "clojure",
	ex: "elixir",
	exs: "elixir",
	erl: "erlang",
	hs: "haskell",
	ml: "ocaml",
	vim: "vim",
	graphql: "graphql",
	proto: "protobuf",
	tf: "hcl",
	hcl: "hcl",
};
