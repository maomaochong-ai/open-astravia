import { FILE_ICON_PRESET_IDS, type FileIconPresetId, resolveFileIconPreset } from "./fileIconThemes";

const FOLDER_CLOSED_ICON = "icon-[fluent-emoji-flat--file-folder]";
const FOLDER_OPEN_ICON = "icon-[fluent-emoji-flat--open-file-folder]";
const DEFAULT_FILE_ICON = "icon-[fluent-emoji-flat--page-facing-up]";
const DOTENV_ICON = "icon-[fluent-emoji-flat--key]";
const DOCKER_ICON = "icon-[fluent-emoji-flat--whale]";

const FILE_NAME_ICONS: Record<string, string> = {
	"package.json": "icon-[fluent-emoji-flat--package]",
	"package-lock.json": "icon-[fluent-emoji-flat--locked]",
	"npm-shrinkwrap.json": "icon-[fluent-emoji-flat--locked]",
	"yarn.lock": "icon-[fluent-emoji-flat--yarn]",
	"pnpm-lock.yaml": "icon-[fluent-emoji-flat--locked]",
	"bun.lock": "icon-[fluent-emoji-flat--locked]",
	"bun.lockb": "icon-[fluent-emoji-flat--locked]",
	"deno.json": "icon-[fluent-emoji-flat--t-rex]",
	"deno.jsonc": "icon-[fluent-emoji-flat--t-rex]",
	"tsconfig.json": "icon-[fluent-emoji-flat--gear]",
	"jsconfig.json": "icon-[fluent-emoji-flat--gear]",
	"vite.config.ts": "icon-[fluent-emoji-flat--high-voltage]",
	"vite.config.js": "icon-[fluent-emoji-flat--high-voltage]",
	"vitest.config.ts": "icon-[fluent-emoji-flat--test-tube]",
	"vitest.config.js": "icon-[fluent-emoji-flat--test-tube]",
	"tailwind.config.ts": "icon-[fluent-emoji-flat--thread]",
	"tailwind.config.js": "icon-[fluent-emoji-flat--thread]",
	"eslint.config.ts": "icon-[fluent-emoji-flat--shield]",
	"eslint.config.js": "icon-[fluent-emoji-flat--shield]",
	".eslintrc": "icon-[fluent-emoji-flat--shield]",
	".eslintrc.json": "icon-[fluent-emoji-flat--shield]",
	".prettierrc": "icon-[fluent-emoji-flat--sparkles]",
	".prettierrc.json": "icon-[fluent-emoji-flat--sparkles]",
	"prettier.config.js": "icon-[fluent-emoji-flat--sparkles]",
	"biome.json": "icon-[fluent-emoji-flat--herb]",
	"biome.jsonc": "icon-[fluent-emoji-flat--herb]",
	dockerfile: DOCKER_ICON,
	"docker-compose.yml": DOCKER_ICON,
	"docker-compose.yaml": DOCKER_ICON,
	"compose.yml": DOCKER_ICON,
	"compose.yaml": DOCKER_ICON,
	makefile: "icon-[fluent-emoji-flat--hammer-and-wrench]",
	"cmakelists.txt": "icon-[fluent-emoji-flat--triangular-ruler]",
	"cargo.toml": "icon-[fluent-emoji-flat--crab]",
	"cargo.lock": "icon-[fluent-emoji-flat--crab]",
	"go.mod": "icon-[fluent-emoji-flat--hamster]",
	"go.sum": "icon-[fluent-emoji-flat--hamster]",
	"go.work": "icon-[fluent-emoji-flat--hamster]",
	"pyproject.toml": "icon-[fluent-emoji-flat--snake]",
	"requirements.txt": "icon-[fluent-emoji-flat--snake]",
	"poetry.lock": "icon-[fluent-emoji-flat--locked]",
	gemfile: "icon-[fluent-emoji-flat--gem-stone]",
	"composer.json": "icon-[fluent-emoji-flat--elephant]",
	"pom.xml": "icon-[fluent-emoji-flat--hot-beverage]",
	"build.gradle": "icon-[fluent-emoji-flat--toolbox]",
	"build.gradle.kts": "icon-[fluent-emoji-flat--toolbox]",
	".gitignore": "icon-[fluent-emoji-flat--file-cabinet]",
	".gitattributes": "icon-[fluent-emoji-flat--file-cabinet]",
	".gitmodules": "icon-[fluent-emoji-flat--file-cabinet]",
	"agents.md": "icon-[fluent-emoji-flat--robot]",
	license: "icon-[fluent-emoji-flat--scroll]",
	"license.md": "icon-[fluent-emoji-flat--scroll]",
	"license.txt": "icon-[fluent-emoji-flat--scroll]",
	readme: "icon-[fluent-emoji-flat--open-book]",
	"readme.md": "icon-[fluent-emoji-flat--open-book]",
	changelog: "icon-[fluent-emoji-flat--memo]",
	"changelog.md": "icon-[fluent-emoji-flat--memo]",
};

const COMPOUND_SUFFIX_ICONS: ReadonlyArray<readonly [string, string]> = [
	[".stories.tsx", "icon-[fluent-emoji-flat--performing-arts]"],
	[".stories.jsx", "icon-[fluent-emoji-flat--performing-arts]"],
	[".stories.ts", "icon-[fluent-emoji-flat--performing-arts]"],
	[".stories.js", "icon-[fluent-emoji-flat--performing-arts]"],
	[".test.tsx", "icon-[fluent-emoji-flat--test-tube]"],
	[".spec.tsx", "icon-[fluent-emoji-flat--test-tube]"],
	[".test.ts", "icon-[fluent-emoji-flat--test-tube]"],
	[".spec.ts", "icon-[fluent-emoji-flat--test-tube]"],
	[".test.jsx", "icon-[fluent-emoji-flat--test-tube]"],
	[".spec.jsx", "icon-[fluent-emoji-flat--test-tube]"],
	[".test.js", "icon-[fluent-emoji-flat--test-tube]"],
	[".spec.js", "icon-[fluent-emoji-flat--test-tube]"],
	[".d.ts", "icon-[fluent-emoji-flat--label]"],
	[".config.ts", "icon-[fluent-emoji-flat--gear]"],
	[".config.js", "icon-[fluent-emoji-flat--gear]"],
];

const EXTENSION_ICONS: Record<string, string> = {
	ts: "icon-[fluent-emoji-flat--keyboard]",
	mts: "icon-[fluent-emoji-flat--keyboard]",
	cts: "icon-[fluent-emoji-flat--keyboard]",
	tsx: "icon-[fluent-emoji-flat--atom-symbol]",
	js: "icon-[fluent-emoji-flat--keyboard]",
	mjs: "icon-[fluent-emoji-flat--keyboard]",
	cjs: "icon-[fluent-emoji-flat--keyboard]",
	jsx: "icon-[fluent-emoji-flat--atom-symbol]",
	vue: "icon-[fluent-emoji-flat--sparkles]",
	svelte: "icon-[fluent-emoji-flat--sparkles]",
	astro: "icon-[fluent-emoji-flat--sparkles]",
	html: "icon-[fluent-emoji-flat--globe-with-meridians]",
	htm: "icon-[fluent-emoji-flat--globe-with-meridians]",
	css: "icon-[fluent-emoji-flat--artist-palette]",
	scss: "icon-[fluent-emoji-flat--paintbrush]",
	sass: "icon-[fluent-emoji-flat--paintbrush]",
	less: "icon-[fluent-emoji-flat--paintbrush]",
	styl: "icon-[fluent-emoji-flat--paintbrush]",
	json: "icon-[fluent-emoji-flat--card-index-dividers]",
	jsonc: "icon-[fluent-emoji-flat--card-index-dividers]",
	json5: "icon-[fluent-emoji-flat--card-index-dividers]",
	yaml: "icon-[fluent-emoji-flat--wrench]",
	yml: "icon-[fluent-emoji-flat--wrench]",
	toml: "icon-[fluent-emoji-flat--gear]",
	xml: "icon-[fluent-emoji-flat--gear]",
	ini: "icon-[fluent-emoji-flat--gear]",
	env: DOTENV_ICON,
	py: "icon-[fluent-emoji-flat--snake]",
	pyw: "icon-[fluent-emoji-flat--snake]",
	go: "icon-[fluent-emoji-flat--hamster]",
	rs: "icon-[fluent-emoji-flat--crab]",
	java: "icon-[fluent-emoji-flat--hot-beverage]",
	kt: "icon-[fluent-emoji-flat--toolbox]",
	kts: "icon-[fluent-emoji-flat--toolbox]",
	swift: "icon-[fluent-emoji-flat--bird]",
	rb: "icon-[fluent-emoji-flat--gem-stone]",
	php: "icon-[fluent-emoji-flat--elephant]",
	c: "icon-[fluent-emoji-flat--triangular-ruler]",
	h: "icon-[fluent-emoji-flat--triangular-ruler]",
	cc: "icon-[fluent-emoji-flat--triangular-ruler]",
	cpp: "icon-[fluent-emoji-flat--triangular-ruler]",
	cxx: "icon-[fluent-emoji-flat--triangular-ruler]",
	hpp: "icon-[fluent-emoji-flat--triangular-ruler]",
	cs: "icon-[fluent-emoji-flat--musical-notes]",
	fs: "icon-[fluent-emoji-flat--musical-note]",
	fsx: "icon-[fluent-emoji-flat--musical-note]",
	dart: "icon-[fluent-emoji-flat--puzzle-piece]",
	lua: "icon-[fluent-emoji-flat--crescent-moon]",
	r: "icon-[fluent-emoji-flat--bar-chart]",
	scala: "icon-[fluent-emoji-flat--gear]",
	ex: "icon-[fluent-emoji-flat--droplet]",
	exs: "icon-[fluent-emoji-flat--droplet]",
	erl: "icon-[fluent-emoji-flat--gear]",
	clj: "icon-[fluent-emoji-flat--puzzle-piece]",
	cljs: "icon-[fluent-emoji-flat--puzzle-piece]",
	hs: "icon-[fluent-emoji-flat--gear]",
	sol: "icon-[fluent-emoji-flat--coin]",
	zig: "icon-[fluent-emoji-flat--gear]",
	proto: "icon-[fluent-emoji-flat--identification-card]",
	graphql: "icon-[fluent-emoji-flat--link]",
	gql: "icon-[fluent-emoji-flat--link]",
	sql: "icon-[fluent-emoji-flat--file-cabinet]",
	sqlite: "icon-[fluent-emoji-flat--file-cabinet]",
	db: "icon-[fluent-emoji-flat--file-cabinet]",
	md: "icon-[fluent-emoji-flat--open-book]",
	mdx: "icon-[fluent-emoji-flat--open-book]",
	txt: "icon-[fluent-emoji-flat--memo]",
	log: "icon-[fluent-emoji-flat--scroll]",
	pdf: "icon-[fluent-emoji-flat--page-with-curl]",
	doc: "icon-[fluent-emoji-flat--page-facing-up]",
	docx: "icon-[fluent-emoji-flat--page-facing-up]",
	xls: "icon-[fluent-emoji-flat--bar-chart]",
	xlsx: "icon-[fluent-emoji-flat--bar-chart]",
	csv: "icon-[fluent-emoji-flat--abacus]",
	ppt: "icon-[fluent-emoji-flat--laptop]",
	pptx: "icon-[fluent-emoji-flat--laptop]",
	png: "icon-[fluent-emoji-flat--framed-picture]",
	jpg: "icon-[fluent-emoji-flat--framed-picture]",
	jpeg: "icon-[fluent-emoji-flat--framed-picture]",
	gif: "icon-[fluent-emoji-flat--framed-picture]",
	webp: "icon-[fluent-emoji-flat--framed-picture]",
	avif: "icon-[fluent-emoji-flat--framed-picture]",
	ico: "icon-[fluent-emoji-flat--framed-picture]",
	svg: "icon-[fluent-emoji-flat--straight-ruler]",
	mp3: "icon-[fluent-emoji-flat--headphone]",
	wav: "icon-[fluent-emoji-flat--headphone]",
	m4a: "icon-[fluent-emoji-flat--headphone]",
	flac: "icon-[fluent-emoji-flat--headphone]",
	mp4: "icon-[fluent-emoji-flat--film-frames]",
	mov: "icon-[fluent-emoji-flat--film-frames]",
	webm: "icon-[fluent-emoji-flat--film-frames]",
	zip: "icon-[fluent-emoji-flat--card-file-box]",
	"7z": "icon-[fluent-emoji-flat--card-file-box]",
	gz: "icon-[fluent-emoji-flat--card-file-box]",
	tgz: "icon-[fluent-emoji-flat--card-file-box]",
	tar: "icon-[fluent-emoji-flat--card-file-box]",
	rar: "icon-[fluent-emoji-flat--card-file-box]",
	wasm: "icon-[fluent-emoji-flat--brick]",
	bin: "icon-[fluent-emoji-flat--floppy-disk]",
	sh: "icon-[fluent-emoji-flat--desktop-computer]",
	bash: "icon-[fluent-emoji-flat--desktop-computer]",
	zsh: "icon-[fluent-emoji-flat--desktop-computer]",
	ps1: "icon-[fluent-emoji-flat--desktop-computer]",
	bat: "icon-[fluent-emoji-flat--desktop-computer]",
	cmd: "icon-[fluent-emoji-flat--desktop-computer]",
	lock: "icon-[fluent-emoji-flat--locked]",
};

function resolveFileIcon(name: string): string {
	const normalizedName = name.toLowerCase();
	if (normalizedName === ".env" || normalizedName.startsWith(".env.")) return DOTENV_ICON;
	if (normalizedName.startsWith("dockerfile.")) return DOCKER_ICON;
	const filenameIcon = FILE_NAME_ICONS[normalizedName];
	if (filenameIcon) return filenameIcon;
	for (const [suffix, icon] of COMPOUND_SUFFIX_ICONS) {
		if (normalizedName.endsWith(suffix)) return icon;
	}
	const dotIndex = normalizedName.lastIndexOf(".");
	if (dotIndex >= 0) {
		const extensionIcon = EXTENSION_ICONS[normalizedName.slice(dotIndex + 1)];
		if (extensionIcon) return extensionIcon;
	}
	return DEFAULT_FILE_ICON;
}

export { FILE_ICON_PRESET_IDS, type FileIconPresetId };

export const DEFAULT_FILE_ICON_THEME = "builtin";

export function getFileIcon(
	name: string,
	isDirectory: boolean,
	isExpanded = false,
	themeId: string = DEFAULT_FILE_ICON_THEME,
): string {
	const presetIcon = resolveFileIconPreset(name, isDirectory, isExpanded, themeId);
	if (presetIcon) return presetIcon;
	if (!isDirectory) return resolveFileIcon(name);
	return isExpanded ? FOLDER_OPEN_ICON : FOLDER_CLOSED_ICON;
}
