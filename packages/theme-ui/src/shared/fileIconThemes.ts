type FileIconToken =
	| "package"
	| "npmLock"
	| "yarnLock"
	| "pnpmLock"
	| "bunLock"
	| "deno"
	| "tsconfig"
	| "vite"
	| "vitest"
	| "tailwind"
	| "eslint"
	| "prettier"
	| "biome"
	| "docker"
	| "makefile"
	| "cmake"
	| "cargo"
	| "goMod"
	| "pythonConfig"
	| "poetry"
	| "composer"
	| "maven"
	| "gradle"
	| "git"
	| "agents"
	| "license"
	| "readme"
	| "changelog"
	| "typescript"
	| "tsx"
	| "javascript"
	| "jsx"
	| "vue"
	| "svelte"
	| "astro"
	| "html"
	| "css"
	| "sass"
	| "json"
	| "yaml"
	| "toml"
	| "xml"
	| "config"
	| "env"
	| "python"
	| "go"
	| "rust"
	| "java"
	| "kotlin"
	| "swift"
	| "ruby"
	| "php"
	| "c"
	| "cpp"
	| "csharp"
	| "fsharp"
	| "dart"
	| "lua"
	| "r"
	| "scala"
	| "elixir"
	| "erlang"
	| "clojure"
	| "haskell"
	| "solidity"
	| "zig"
	| "proto"
	| "graphql"
	| "sql"
	| "markdown"
	| "text"
	| "log"
	| "pdf"
	| "word"
	| "excel"
	| "csv"
	| "powerpoint"
	| "image"
	| "svg"
	| "audio"
	| "video"
	| "archive"
	| "wasm"
	| "binary"
	| "shell"
	| "powershell"
	| "bat"
	| "test"
	| "stories"
	| "dts"
	| "lock"
	| "key"
	| "code"
	| "file";

interface FileIconPreset {
	readonly folderClosed: string;
	readonly folderOpen: string;
	readonly icons: Partial<Record<FileIconToken, string>> & { file: string };
}

const FILE_NAME_TOKENS: Record<string, FileIconToken> = {
	"package.json": "package",
	"package-lock.json": "npmLock",
	"npm-shrinkwrap.json": "npmLock",
	"yarn.lock": "yarnLock",
	"pnpm-lock.yaml": "pnpmLock",
	"bun.lock": "bunLock",
	"bun.lockb": "bunLock",
	"deno.json": "deno",
	"deno.jsonc": "deno",
	"tsconfig.json": "tsconfig",
	"jsconfig.json": "tsconfig",
	"vite.config.ts": "vite",
	"vite.config.js": "vite",
	"vitest.config.ts": "vitest",
	"vitest.config.js": "vitest",
	"tailwind.config.ts": "tailwind",
	"tailwind.config.js": "tailwind",
	"eslint.config.ts": "eslint",
	"eslint.config.js": "eslint",
	".eslintrc": "eslint",
	".eslintrc.json": "eslint",
	".prettierrc": "prettier",
	".prettierrc.json": "prettier",
	"prettier.config.js": "prettier",
	"biome.json": "biome",
	"biome.jsonc": "biome",
	dockerfile: "docker",
	"docker-compose.yml": "docker",
	"docker-compose.yaml": "docker",
	"compose.yml": "docker",
	"compose.yaml": "docker",
	makefile: "makefile",
	"cmakelists.txt": "cmake",
	"cargo.toml": "cargo",
	"cargo.lock": "cargo",
	"go.mod": "goMod",
	"go.sum": "goMod",
	"go.work": "goMod",
	"pyproject.toml": "pythonConfig",
	"requirements.txt": "pythonConfig",
	"poetry.lock": "poetry",
	gemfile: "ruby",
	"composer.json": "composer",
	"pom.xml": "maven",
	"build.gradle": "gradle",
	"build.gradle.kts": "gradle",
	".gitignore": "git",
	".gitattributes": "git",
	".gitmodules": "git",
	"agents.md": "agents",
	license: "license",
	"license.md": "license",
	"license.txt": "license",
	readme: "readme",
	"readme.md": "readme",
	changelog: "changelog",
	"changelog.md": "changelog",
};

const COMPOUND_SUFFIX_TOKENS: ReadonlyArray<readonly [string, FileIconToken]> = [
	[".stories.tsx", "stories"],
	[".stories.jsx", "stories"],
	[".stories.ts", "stories"],
	[".stories.js", "stories"],
	[".test.tsx", "test"],
	[".spec.tsx", "test"],
	[".test.ts", "test"],
	[".spec.ts", "test"],
	[".test.jsx", "test"],
	[".spec.jsx", "test"],
	[".test.js", "test"],
	[".spec.js", "test"],
	[".d.ts", "dts"],
	[".config.ts", "config"],
	[".config.js", "config"],
];

const EXTENSION_TOKENS: Record<string, FileIconToken> = {
	ts: "typescript",
	mts: "typescript",
	cts: "typescript",
	tsx: "tsx",
	js: "javascript",
	mjs: "javascript",
	cjs: "javascript",
	jsx: "jsx",
	vue: "vue",
	svelte: "svelte",
	astro: "astro",
	html: "html",
	htm: "html",
	css: "css",
	scss: "sass",
	sass: "sass",
	less: "sass",
	styl: "sass",
	json: "json",
	jsonc: "json",
	json5: "json",
	yaml: "yaml",
	yml: "yaml",
	toml: "toml",
	xml: "xml",
	ini: "config",
	env: "env",
	py: "python",
	pyw: "python",
	go: "go",
	rs: "rust",
	java: "java",
	kt: "kotlin",
	kts: "kotlin",
	swift: "swift",
	rb: "ruby",
	php: "php",
	c: "c",
	h: "c",
	cc: "cpp",
	cpp: "cpp",
	cxx: "cpp",
	hpp: "cpp",
	cs: "csharp",
	fs: "fsharp",
	fsx: "fsharp",
	dart: "dart",
	lua: "lua",
	r: "r",
	scala: "scala",
	ex: "elixir",
	exs: "elixir",
	erl: "erlang",
	clj: "clojure",
	cljs: "clojure",
	hs: "haskell",
	sol: "solidity",
	zig: "zig",
	proto: "proto",
	graphql: "graphql",
	gql: "graphql",
	sql: "sql",
	sqlite: "sql",
	db: "sql",
	md: "markdown",
	mdx: "markdown",
	txt: "text",
	log: "log",
	pdf: "pdf",
	doc: "word",
	docx: "word",
	xls: "excel",
	xlsx: "excel",
	csv: "csv",
	ppt: "powerpoint",
	pptx: "powerpoint",
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	avif: "image",
	ico: "image",
	svg: "svg",
	mp3: "audio",
	wav: "audio",
	m4a: "audio",
	flac: "audio",
	mp4: "video",
	mov: "video",
	webm: "video",
	zip: "archive",
	"7z": "archive",
	gz: "archive",
	tgz: "archive",
	tar: "archive",
	rar: "archive",
	wasm: "wasm",
	bin: "binary",
	sh: "shell",
	bash: "shell",
	zsh: "shell",
	ps1: "powershell",
	bat: "bat",
	cmd: "bat",
	lock: "lock",
};

const TOKEN_FALLBACK: Partial<Record<FileIconToken, FileIconToken>> = {
	npmLock: "lock",
	yarnLock: "lock",
	pnpmLock: "lock",
	bunLock: "lock",
	deno: "config",
	tsconfig: "config",
	vite: "config",
	vitest: "config",
	tailwind: "config",
	eslint: "config",
	prettier: "config",
	biome: "config",
	docker: "config",
	makefile: "config",
	cmake: "config",
	cargo: "config",
	goMod: "config",
	pythonConfig: "config",
	poetry: "config",
	composer: "config",
	maven: "config",
	gradle: "config",
	git: "config",
	agents: "text",
	license: "text",
	readme: "text",
	changelog: "text",
	typescript: "code",
	tsx: "code",
	javascript: "code",
	jsx: "code",
	vue: "code",
	svelte: "code",
	astro: "code",
	html: "code",
	css: "code",
	sass: "code",
	yaml: "config",
	toml: "config",
	xml: "config",
	env: "config",
	python: "code",
	go: "code",
	rust: "code",
	java: "code",
	kotlin: "code",
	swift: "code",
	ruby: "code",
	php: "code",
	c: "code",
	cpp: "code",
	csharp: "code",
	fsharp: "code",
	dart: "code",
	lua: "code",
	r: "code",
	scala: "code",
	elixir: "code",
	erlang: "code",
	clojure: "code",
	haskell: "code",
	solidity: "code",
	zig: "code",
	proto: "code",
	graphql: "code",
	sql: "code",
	markdown: "text",
	log: "text",
	pdf: "text",
	word: "text",
	excel: "file",
	csv: "excel",
	powerpoint: "file",
	svg: "image",
	audio: "file",
	video: "file",
	archive: "file",
	wasm: "binary",
	binary: "file",
	shell: "code",
	powershell: "code",
	bat: "code",
	test: "code",
	stories: "code",
	dts: "typescript",
	key: "env",
	package: "file",
	json: "text",
	lock: "file",
};

function resolvePresetToken(preset: FileIconPreset, token: FileIconToken): string {
	const direct = preset.icons[token];
	if (direct) return direct;
	const fallback = TOKEN_FALLBACK[token];
	if (fallback) return preset.icons[fallback] ?? preset.icons.file;
	return preset.icons.file;
}

// [0] VS Code Icons（单色蒙版）：沿用切换 Fluent Emoji 之前的完整文件名 / 扩展名映射。
interface FolderIconPair {
	closed: string;
	opened: string;
}

const VSCODE_FILE_NAME_ICONS: Record<string, string> = {
	"package.json": "icon-[vscode-icons--file-type-node]",
	"package-lock.json": "icon-[vscode-icons--file-type-npm]",
	"npm-shrinkwrap.json": "icon-[vscode-icons--file-type-npm]",
	"yarn.lock": "icon-[vscode-icons--file-type-yarn]",
	"pnpm-lock.yaml": "icon-[vscode-icons--file-type-pnpm]",
	"bun.lock": "icon-[vscode-icons--file-type-bun]",
	"bun.lockb": "icon-[vscode-icons--file-type-bun]",
	"deno.json": "icon-[vscode-icons--file-type-deno]",
	"deno.jsonc": "icon-[vscode-icons--file-type-deno]",
	"tsconfig.json": "icon-[vscode-icons--file-type-typescript]",
	"jsconfig.json": "icon-[vscode-icons--file-type-jsconfig]",
	"vite.config.ts": "icon-[vscode-icons--file-type-vite]",
	"vite.config.js": "icon-[vscode-icons--file-type-vite]",
	"vitest.config.ts": "icon-[vscode-icons--file-type-vitest]",
	"vitest.config.js": "icon-[vscode-icons--file-type-vitest]",
	"tailwind.config.ts": "icon-[vscode-icons--file-type-tailwind]",
	"tailwind.config.js": "icon-[vscode-icons--file-type-tailwind]",
	"eslint.config.ts": "icon-[vscode-icons--file-type-eslint]",
	"eslint.config.js": "icon-[vscode-icons--file-type-eslint]",
	".eslintrc": "icon-[vscode-icons--file-type-eslint]",
	".eslintrc.json": "icon-[vscode-icons--file-type-eslint]",
	".prettierrc": "icon-[vscode-icons--file-type-prettier]",
	".prettierrc.json": "icon-[vscode-icons--file-type-prettier]",
	"prettier.config.js": "icon-[vscode-icons--file-type-prettier]",
	"biome.json": "icon-[vscode-icons--file-type-biome]",
	"biome.jsonc": "icon-[vscode-icons--file-type-biome]",
	dockerfile: "icon-[vscode-icons--file-type-docker]",
	"docker-compose.yml": "icon-[vscode-icons--file-type-docker]",
	"docker-compose.yaml": "icon-[vscode-icons--file-type-docker]",
	"compose.yml": "icon-[vscode-icons--file-type-docker]",
	"compose.yaml": "icon-[vscode-icons--file-type-docker]",
	makefile: "icon-[vscode-icons--file-type-config]",
	"cmakelists.txt": "icon-[vscode-icons--file-type-cmake]",
	"cargo.toml": "icon-[vscode-icons--file-type-cargo]",
	"cargo.lock": "icon-[vscode-icons--file-type-cargo]",
	"go.mod": "icon-[vscode-icons--file-type-go]",
	"go.sum": "icon-[vscode-icons--file-type-go]",
	"go.work": "icon-[vscode-icons--file-type-go-work]",
	"pyproject.toml": "icon-[vscode-icons--file-type-python]",
	"requirements.txt": "icon-[vscode-icons--file-type-python]",
	"poetry.lock": "icon-[vscode-icons--file-type-poetry]",
	gemfile: "icon-[vscode-icons--file-type-ruby]",
	"composer.json": "icon-[vscode-icons--file-type-php]",
	"pom.xml": "icon-[vscode-icons--file-type-java]",
	"build.gradle": "icon-[vscode-icons--file-type-gradle]",
	"build.gradle.kts": "icon-[vscode-icons--file-type-gradle]",
	".gitignore": "icon-[vscode-icons--file-type-git]",
	".gitattributes": "icon-[vscode-icons--file-type-git]",
	".gitmodules": "icon-[vscode-icons--file-type-git]",
	"agents.md": "icon-[vscode-icons--file-type-agents]",
	license: "icon-[vscode-icons--file-type-license]",
	"license.md": "icon-[vscode-icons--file-type-license]",
	"license.txt": "icon-[vscode-icons--file-type-license]",
	readme: "icon-[vscode-icons--file-type-markdown]",
	"readme.md": "icon-[vscode-icons--file-type-markdown]",
	changelog: "icon-[vscode-icons--file-type-markdown]",
	"changelog.md": "icon-[vscode-icons--file-type-markdown]",
};

const VSCODE_COMPOUND_SUFFIX_ICONS: ReadonlyArray<readonly [string, string]> = [
	[".stories.tsx", "icon-[vscode-icons--file-type-storybook]"],
	[".stories.jsx", "icon-[vscode-icons--file-type-storybook]"],
	[".stories.ts", "icon-[vscode-icons--file-type-storybook]"],
	[".stories.js", "icon-[vscode-icons--file-type-storybook]"],
	[".test.tsx", "icon-[vscode-icons--file-type-testts]"],
	[".spec.tsx", "icon-[vscode-icons--file-type-testts]"],
	[".test.ts", "icon-[vscode-icons--file-type-testts]"],
	[".spec.ts", "icon-[vscode-icons--file-type-testts]"],
	[".test.jsx", "icon-[vscode-icons--file-type-testjs]"],
	[".spec.jsx", "icon-[vscode-icons--file-type-testjs]"],
	[".test.js", "icon-[vscode-icons--file-type-testjs]"],
	[".spec.js", "icon-[vscode-icons--file-type-testjs]"],
	[".d.ts", "icon-[vscode-icons--file-type-typescriptdef]"],
	[".config.ts", "icon-[vscode-icons--file-type-config]"],
	[".config.js", "icon-[vscode-icons--file-type-config]"],
];

const VSCODE_EXTENSION_ICONS: Record<string, string> = {
	ts: "icon-[vscode-icons--file-type-typescript]",
	mts: "icon-[vscode-icons--file-type-typescript]",
	cts: "icon-[vscode-icons--file-type-typescript]",
	tsx: "icon-[vscode-icons--file-type-reactts]",
	js: "icon-[vscode-icons--file-type-js-official]",
	mjs: "icon-[vscode-icons--file-type-js-official]",
	cjs: "icon-[vscode-icons--file-type-js-official]",
	jsx: "icon-[vscode-icons--file-type-reactjs]",
	vue: "icon-[vscode-icons--file-type-vue]",
	svelte: "icon-[vscode-icons--file-type-svelte]",
	astro: "icon-[vscode-icons--file-type-astro]",
	html: "icon-[vscode-icons--file-type-html]",
	htm: "icon-[vscode-icons--file-type-html]",
	css: "icon-[vscode-icons--file-type-css]",
	scss: "icon-[vscode-icons--file-type-scss2]",
	sass: "icon-[vscode-icons--file-type-sass]",
	less: "icon-[vscode-icons--file-type-less]",
	styl: "icon-[vscode-icons--file-type-stylus]",
	json: "icon-[vscode-icons--file-type-json]",
	jsonc: "icon-[vscode-icons--file-type-json]",
	json5: "icon-[vscode-icons--file-type-json5]",
	yaml: "icon-[vscode-icons--file-type-yaml]",
	yml: "icon-[vscode-icons--file-type-yaml]",
	toml: "icon-[vscode-icons--file-type-toml]",
	xml: "icon-[vscode-icons--file-type-xml]",
	ini: "icon-[vscode-icons--file-type-ini]",
	env: "icon-[vscode-icons--file-type-dotenv]",
	py: "icon-[vscode-icons--file-type-python]",
	pyw: "icon-[vscode-icons--file-type-python]",
	go: "icon-[vscode-icons--file-type-go]",
	rs: "icon-[vscode-icons--file-type-rust]",
	java: "icon-[vscode-icons--file-type-java]",
	kt: "icon-[vscode-icons--file-type-kotlin]",
	kts: "icon-[vscode-icons--file-type-kotlin]",
	swift: "icon-[vscode-icons--file-type-swift]",
	rb: "icon-[vscode-icons--file-type-ruby]",
	php: "icon-[vscode-icons--file-type-php]",
	c: "icon-[vscode-icons--file-type-c]",
	h: "icon-[vscode-icons--file-type-cppheader]",
	cc: "icon-[vscode-icons--file-type-cpp]",
	cpp: "icon-[vscode-icons--file-type-cpp]",
	cxx: "icon-[vscode-icons--file-type-cpp]",
	hpp: "icon-[vscode-icons--file-type-cppheader]",
	cs: "icon-[vscode-icons--file-type-csharp]",
	fs: "icon-[vscode-icons--file-type-fsharp]",
	fsx: "icon-[vscode-icons--file-type-fsharp]",
	dart: "icon-[vscode-icons--file-type-dartlang]",
	lua: "icon-[vscode-icons--file-type-lua]",
	r: "icon-[vscode-icons--file-type-r]",
	scala: "icon-[vscode-icons--file-type-scala]",
	ex: "icon-[vscode-icons--file-type-elixir]",
	exs: "icon-[vscode-icons--file-type-elixir]",
	erl: "icon-[vscode-icons--file-type-erlang]",
	clj: "icon-[vscode-icons--file-type-clojure]",
	cljs: "icon-[vscode-icons--file-type-clojurescript]",
	hs: "icon-[vscode-icons--file-type-haskell]",
	sol: "icon-[vscode-icons--file-type-solidity]",
	zig: "icon-[vscode-icons--file-type-zig]",
	proto: "icon-[vscode-icons--file-type-protobuf]",
	graphql: "icon-[vscode-icons--file-type-graphql]",
	gql: "icon-[vscode-icons--file-type-graphql]",
	sql: "icon-[vscode-icons--file-type-sql]",
	sqlite: "icon-[vscode-icons--file-type-sqlite]",
	db: "icon-[vscode-icons--file-type-sqlite]",
	md: "icon-[vscode-icons--file-type-markdown]",
	mdx: "icon-[vscode-icons--file-type-markdown]",
	txt: "icon-[vscode-icons--file-type-text]",
	log: "icon-[vscode-icons--file-type-log]",
	pdf: "icon-[vscode-icons--file-type-pdf2]",
	doc: "icon-[vscode-icons--file-type-word]",
	docx: "icon-[vscode-icons--file-type-word]",
	xls: "icon-[vscode-icons--file-type-excel]",
	xlsx: "icon-[vscode-icons--file-type-excel]",
	csv: "icon-[vscode-icons--file-type-excel]",
	ppt: "icon-[vscode-icons--file-type-powerpoint]",
	pptx: "icon-[vscode-icons--file-type-powerpoint]",
	png: "icon-[vscode-icons--file-type-image]",
	jpg: "icon-[vscode-icons--file-type-image]",
	jpeg: "icon-[vscode-icons--file-type-image]",
	gif: "icon-[vscode-icons--file-type-image]",
	webp: "icon-[vscode-icons--file-type-image]",
	avif: "icon-[vscode-icons--file-type-avif]",
	ico: "icon-[vscode-icons--file-type-image]",
	svg: "icon-[vscode-icons--file-type-svg]",
	mp3: "icon-[vscode-icons--file-type-audio]",
	wav: "icon-[vscode-icons--file-type-audio]",
	m4a: "icon-[vscode-icons--file-type-audio]",
	flac: "icon-[vscode-icons--file-type-audio]",
	mp4: "icon-[vscode-icons--file-type-video]",
	mov: "icon-[vscode-icons--file-type-video]",
	webm: "icon-[vscode-icons--file-type-video]",
	zip: "icon-[vscode-icons--file-type-zip]",
	"7z": "icon-[vscode-icons--file-type-zip]",
	gz: "icon-[vscode-icons--file-type-zip]",
	tgz: "icon-[vscode-icons--file-type-zip]",
	tar: "icon-[vscode-icons--file-type-zip]",
	rar: "icon-[vscode-icons--file-type-zip]",
	wasm: "icon-[vscode-icons--file-type-wasm]",
	bin: "icon-[vscode-icons--file-type-binary]",
	sh: "icon-[vscode-icons--file-type-shell]",
	bash: "icon-[vscode-icons--file-type-shell]",
	zsh: "icon-[vscode-icons--file-type-shell]",
	ps1: "icon-[vscode-icons--file-type-powershell]",
	bat: "icon-[vscode-icons--file-type-bat]",
	cmd: "icon-[vscode-icons--file-type-bat]",
	lock: "icon-[vscode-icons--file-type-config]",
};

const VSCODE_FOLDER_ICONS: Record<string, FolderIconPair> = {
	src: { closed: "icon-[vscode-icons--folder-type-src]", opened: "icon-[vscode-icons--folder-type-src-opened]" },
	source: { closed: "icon-[vscode-icons--folder-type-src]", opened: "icon-[vscode-icons--folder-type-src-opened]" },
	components: {
		closed: "icon-[vscode-icons--folder-type-component]",
		opened: "icon-[vscode-icons--folder-type-component-opened]",
	},
	hooks: { closed: "icon-[vscode-icons--folder-type-hook]", opened: "icon-[vscode-icons--folder-type-hook-opened]" },
	test: { closed: "icon-[vscode-icons--folder-type-test]", opened: "icon-[vscode-icons--folder-type-test-opened]" },
	tests: { closed: "icon-[vscode-icons--folder-type-test]", opened: "icon-[vscode-icons--folder-type-test-opened]" },
	__tests__: {
		closed: "icon-[vscode-icons--folder-type-test]",
		opened: "icon-[vscode-icons--folder-type-test-opened]",
	},
	assets: {
		closed: "icon-[vscode-icons--folder-type-asset]",
		opened: "icon-[vscode-icons--folder-type-asset-opened]",
	},
	images: {
		closed: "icon-[vscode-icons--folder-type-images]",
		opened: "icon-[vscode-icons--folder-type-images-opened]",
	},
	icons: {
		closed: "icon-[vscode-icons--folder-type-images]",
		opened: "icon-[vscode-icons--folder-type-images-opened]",
	},
	docs: { closed: "icon-[vscode-icons--folder-type-docs]", opened: "icon-[vscode-icons--folder-type-docs-opened]" },
	documentation: {
		closed: "icon-[vscode-icons--folder-type-docs]",
		opened: "icon-[vscode-icons--folder-type-docs-opened]",
	},
	node_modules: {
		closed: "icon-[vscode-icons--folder-type-node]",
		opened: "icon-[vscode-icons--folder-type-node-opened]",
	},
	packages: {
		closed: "icon-[vscode-icons--folder-type-package]",
		opened: "icon-[vscode-icons--folder-type-package-opened]",
	},
	lib: {
		closed: "icon-[vscode-icons--folder-type-library]",
		opened: "icon-[vscode-icons--folder-type-library-opened]",
	},
	config: {
		closed: "icon-[vscode-icons--folder-type-config]",
		opened: "icon-[vscode-icons--folder-type-config-opened]",
	},
	api: { closed: "icon-[vscode-icons--folder-type-api]", opened: "icon-[vscode-icons--folder-type-api-opened]" },
	server: {
		closed: "icon-[vscode-icons--folder-type-server]",
		opened: "icon-[vscode-icons--folder-type-server-opened]",
	},
	backend: {
		closed: "icon-[vscode-icons--folder-type-server]",
		opened: "icon-[vscode-icons--folder-type-server-opened]",
	},
	client: {
		closed: "icon-[vscode-icons--folder-type-client]",
		opened: "icon-[vscode-icons--folder-type-client-opened]",
	},
	frontend: {
		closed: "icon-[vscode-icons--folder-type-client]",
		opened: "icon-[vscode-icons--folder-type-client-opened]",
	},
	db: { closed: "icon-[vscode-icons--folder-type-db]", opened: "icon-[vscode-icons--folder-type-db-opened]" },
	database: { closed: "icon-[vscode-icons--folder-type-db]", opened: "icon-[vscode-icons--folder-type-db-opened]" },
	scripts: {
		closed: "icon-[vscode-icons--folder-type-script]",
		opened: "icon-[vscode-icons--folder-type-script-opened]",
	},
	styles: {
		closed: "icon-[vscode-icons--folder-type-style]",
		opened: "icon-[vscode-icons--folder-type-style-opened]",
	},
	templates: {
		closed: "icon-[vscode-icons--folder-type-template]",
		opened: "icon-[vscode-icons--folder-type-template-opened]",
	},
	public: {
		closed: "icon-[vscode-icons--folder-type-public]",
		opened: "icon-[vscode-icons--folder-type-public-opened]",
	},
	dist: { closed: "icon-[vscode-icons--folder-type-dist]", opened: "icon-[vscode-icons--folder-type-dist-opened]" },
	build: { closed: "icon-[vscode-icons--folder-type-dist]", opened: "icon-[vscode-icons--folder-type-dist-opened]" },
	coverage: {
		closed: "icon-[vscode-icons--folder-type-coverage]",
		opened: "icon-[vscode-icons--folder-type-coverage-opened]",
	},
	".github": {
		closed: "icon-[vscode-icons--folder-type-github]",
		opened: "icon-[vscode-icons--folder-type-github-opened]",
	},
	".git": { closed: "icon-[vscode-icons--folder-type-git]", opened: "icon-[vscode-icons--folder-type-git-opened]" },
	".vscode": {
		closed: "icon-[vscode-icons--folder-type-vscode]",
		opened: "icon-[vscode-icons--folder-type-vscode-opened]",
	},
	docker: {
		closed: "icon-[vscode-icons--folder-type-docker]",
		opened: "icon-[vscode-icons--folder-type-docker-opened]",
	},
	audio: { closed: "icon-[vscode-icons--folder-type-audio]", opened: "icon-[vscode-icons--folder-type-audio-opened]" },
	video: { closed: "icon-[vscode-icons--folder-type-video]", opened: "icon-[vscode-icons--folder-type-video-opened]" },
};

function resolveVscodeFileIcon(name: string, isDirectory: boolean, isExpanded: boolean): string {
	if (isDirectory) {
		const folder = VSCODE_FOLDER_ICONS[name.toLowerCase()];
		if (folder) return isExpanded ? folder.opened : folder.closed;
		return isExpanded ? "icon-[vscode-icons--default-folder-opened]" : "icon-[vscode-icons--default-folder]";
	}
	const normalizedName = name.toLowerCase();
	if (normalizedName === ".env" || normalizedName.startsWith(".env.")) return "icon-[vscode-icons--file-type-dotenv]";
	if (normalizedName.startsWith("dockerfile.")) return "icon-[vscode-icons--file-type-docker]";
	const filenameIcon = VSCODE_FILE_NAME_ICONS[normalizedName];
	if (filenameIcon) return filenameIcon;
	for (const [suffix, icon] of VSCODE_COMPOUND_SUFFIX_ICONS) {
		if (normalizedName.endsWith(suffix)) return icon;
	}
	const dotIndex = normalizedName.lastIndexOf(".");
	if (dotIndex >= 0) {
		const extensionIcon = VSCODE_EXTENSION_ICONS[normalizedName.slice(dotIndex + 1)];
		if (extensionIcon) return extensionIcon;
	}
	return "icon-[vscode-icons--default-file]";
}

// [2] Solar · Bold Duotone。
const SOLAR_DUOTONE: FileIconPreset = {
	folderClosed: "icon-[solar--folder-bold-duotone]",
	folderOpen: "icon-[solar--folder-open-bold-duotone]",
	icons: {
		file: "icon-[solar--file-bold-duotone]",
		code: "icon-[solar--code-file-bold-duotone]",
		config: "icon-[solar--settings-minimalistic-bold-duotone]",
		text: "icon-[solar--document-text-bold-duotone]",
		json: "icon-[solar--code-file-bold-duotone]",
		lock: "icon-[solar--lock-bold-duotone]",
		key: "icon-[solar--key-bold-duotone]",
		image: "icon-[solar--gallery-bold-duotone]",
		video: "icon-[solar--video-frame-bold-duotone]",
		archive: "icon-[solar--archive-bold-duotone]",
		audio: "icon-[solar--music-note-bold-duotone]",
		pdf: "icon-[solar--document-bold-duotone]",
		word: "icon-[solar--document-text-bold-duotone]",
		excel: "icon-[solar--documents-minimalistic-bold-duotone]",
		powerpoint: "icon-[solar--presentation-graph-bold-duotone]",
		markdown: "icon-[solar--notebook-bold-duotone]",
		test: "icon-[solar--test-tube-bold-duotone]",
	},
};

// [4] Tabler Icons。
const TABLER: FileIconPreset = {
	folderClosed: "icon-[tabler--folder]",
	folderOpen: "icon-[tabler--folder-open]",
	icons: {
		file: "icon-[tabler--file]",
		code: "icon-[tabler--file-code]",
		config: "icon-[tabler--file-settings]",
		text: "icon-[tabler--file-text]",
		json: "icon-[tabler--json]",
		lock: "icon-[tabler--lock]",
		key: "icon-[tabler--key]",
		image: "icon-[tabler--file-type-png]",
		svg: "icon-[tabler--file-type-svg]",
		audio: "icon-[tabler--file-music]",
		video: "icon-[tabler--movie]",
		archive: "icon-[tabler--file-type-zip]",
		pdf: "icon-[tabler--file-type-pdf]",
		word: "icon-[tabler--file-type-docx]",
		excel: "icon-[tabler--file-type-xls]",
		csv: "icon-[tabler--file-type-csv]",
		powerpoint: "icon-[tabler--file-type-ppt]",
		typescript: "icon-[tabler--file-type-ts]",
		tsx: "icon-[tabler--file-type-tsx]",
		javascript: "icon-[tabler--file-type-js]",
		jsx: "icon-[tabler--file-type-jsx]",
		vue: "icon-[tabler--file-type-vue]",
		svelte: "icon-[tabler--brand-svelte]",
		astro: "icon-[tabler--brand-astro]",
		html: "icon-[tabler--file-type-html]",
		css: "icon-[tabler--file-type-css]",
		sass: "icon-[tabler--brand-sass]",
		rust: "icon-[tabler--file-type-rs]",
		python: "icon-[tabler--brand-python]",
		go: "icon-[tabler--brand-golang]",
		kotlin: "icon-[tabler--brand-kotlin]",
		swift: "icon-[tabler--brand-swift]",
		php: "icon-[tabler--file-type-php]",
		cpp: "icon-[tabler--brand-cpp]",
		graphql: "icon-[tabler--brand-graphql]",
		toml: "icon-[tabler--toml]",
		xml: "icon-[tabler--file-type-xml]",
		sql: "icon-[tabler--file-type-sql]",
		markdown: "icon-[tabler--markdown]",
		log: "icon-[tabler--file-text]",
		test: "icon-[tabler--test-pipe]",
		stories: "icon-[tabler--brand-storybook]",
		package: "icon-[tabler--package]",
		npmLock: "icon-[tabler--brand-npm]",
		yarnLock: "icon-[tabler--brand-yarn]",
		pnpmLock: "icon-[tabler--brand-pnpm]",
		bunLock: "icon-[tabler--brand-bunpo]",
		deno: "icon-[tabler--brand-deno]",
		tsconfig: "icon-[tabler--file-type-ts]",
		vite: "icon-[tabler--brand-vite]",
		tailwind: "icon-[tabler--brand-tailwind]",
		docker: "icon-[tabler--brand-docker]",
		git: "icon-[tabler--brand-git]",
		license: "icon-[tabler--license]",
		binary: "icon-[tabler--binary]",
		powershell: "icon-[tabler--brand-powershell]",
		shell: "icon-[tabler--brand-powershell]",
	},
};

// [5] Material Design Icons。
const MDI: FileIconPreset = {
	folderClosed: "icon-[mdi--folder-outline]",
	folderOpen: "icon-[mdi--folder-open-outline]",
	icons: {
		file: "icon-[mdi--file-outline]",
		code: "icon-[mdi--file-code-outline]",
		config: "icon-[mdi--file-cog-outline]",
		text: "icon-[mdi--file-document-outline]",
		json: "icon-[mdi--file-code-outline]",
		lock: "icon-[mdi--file-lock-outline]",
		key: "icon-[mdi--file-key-outline]",
		image: "icon-[mdi--file-image-outline]",
		svg: "icon-[mdi--svg]",
		audio: "icon-[mdi--file-music-outline]",
		video: "icon-[mdi--file-video-outline]",
		archive: "icon-[mdi--archive-outline]",
		pdf: "icon-[mdi--file-pdf-outline]",
		word: "icon-[mdi--file-word-outline]",
		excel: "icon-[mdi--file-excel-outline]",
		csv: "icon-[mdi--file-delimited-outline]",
		powerpoint: "icon-[mdi--file-powerpoint-outline]",
		markdown: "icon-[mdi--language-markdown-outline]",
		test: "icon-[mdi--test-tube]",
		package: "icon-[mdi--npm]",
		docker: "icon-[mdi--docker]",
		eslint: "icon-[mdi--eslint]",
		git: "icon-[mdi--git]",
		license: "icon-[mdi--license]",
		powershell: "icon-[mdi--powershell]",
	},
};

// [7] Material Icon Theme。
const MATERIAL: FileIconPreset = {
	folderClosed: "icon-[material-icon-theme--folder-base]",
	folderOpen: "icon-[material-icon-theme--folder-base-open]",
	icons: {
		file: "icon-[material-icon-theme--document]",
		code: "icon-[material-icon-theme--typescript]",
		config: "icon-[material-icon-theme--settings]",
		text: "icon-[material-icon-theme--document]",
		json: "icon-[material-icon-theme--json]",
		lock: "icon-[material-icon-theme--lock]",
		key: "icon-[material-icon-theme--key]",
		image: "icon-[material-icon-theme--image]",
		svg: "icon-[material-icon-theme--svg]",
		audio: "icon-[material-icon-theme--audio]",
		video: "icon-[material-icon-theme--video]",
		archive: "icon-[material-icon-theme--zip]",
		pdf: "icon-[material-icon-theme--pdf]",
		word: "icon-[material-icon-theme--word]",
		excel: "icon-[material-icon-theme--table]",
		csv: "icon-[material-icon-theme--table]",
		powerpoint: "icon-[material-icon-theme--powerpoint]",
		typescript: "icon-[material-icon-theme--typescript]",
		tsx: "icon-[material-icon-theme--react-ts]",
		javascript: "icon-[material-icon-theme--javascript]",
		jsx: "icon-[material-icon-theme--react]",
		vue: "icon-[material-icon-theme--vue]",
		svelte: "icon-[material-icon-theme--svelte]",
		astro: "icon-[material-icon-theme--astro]",
		html: "icon-[material-icon-theme--html]",
		css: "icon-[material-icon-theme--css]",
		sass: "icon-[material-icon-theme--sass]",
		yaml: "icon-[material-icon-theme--yaml]",
		toml: "icon-[material-icon-theme--toml]",
		xml: "icon-[material-icon-theme--xml]",
		python: "icon-[material-icon-theme--python]",
		go: "icon-[material-icon-theme--go]",
		rust: "icon-[material-icon-theme--rust]",
		java: "icon-[material-icon-theme--java]",
		kotlin: "icon-[material-icon-theme--kotlin]",
		swift: "icon-[material-icon-theme--swift]",
		ruby: "icon-[material-icon-theme--ruby]",
		php: "icon-[material-icon-theme--php]",
		cpp: "icon-[material-icon-theme--cpp]",
		csharp: "icon-[material-icon-theme--csharp]",
		fsharp: "icon-[material-icon-theme--fsharp]",
		dart: "icon-[material-icon-theme--dart]",
		lua: "icon-[material-icon-theme--lua]",
		scala: "icon-[material-icon-theme--scala]",
		elixir: "icon-[material-icon-theme--elixir]",
		erlang: "icon-[material-icon-theme--erlang]",
		clojure: "icon-[material-icon-theme--clojure]",
		haskell: "icon-[material-icon-theme--haskell]",
		solidity: "icon-[material-icon-theme--solidity]",
		zig: "icon-[material-icon-theme--zig]",
		proto: "icon-[material-icon-theme--proto]",
		graphql: "icon-[material-icon-theme--graphql]",
		sql: "icon-[material-icon-theme--database]",
		markdown: "icon-[material-icon-theme--markdown]",
		log: "icon-[material-icon-theme--log]",
		shell: "icon-[material-icon-theme--console]",
		powershell: "icon-[material-icon-theme--powershell]",
		test: "icon-[material-icon-theme--test-ts]",
		stories: "icon-[material-icon-theme--storybook]",
		dts: "icon-[material-icon-theme--typescript-def]",
		package: "icon-[material-icon-theme--npm]",
		npmLock: "icon-[material-icon-theme--npm]",
		yarnLock: "icon-[material-icon-theme--yarn]",
		pnpmLock: "icon-[material-icon-theme--pnpm]",
		bunLock: "icon-[material-icon-theme--bun]",
		deno: "icon-[material-icon-theme--deno]",
		tsconfig: "icon-[material-icon-theme--tsconfig]",
		vite: "icon-[material-icon-theme--vite]",
		vitest: "icon-[material-icon-theme--vitest]",
		tailwind: "icon-[material-icon-theme--tailwindcss]",
		eslint: "icon-[material-icon-theme--eslint]",
		prettier: "icon-[material-icon-theme--prettier]",
		biome: "icon-[material-icon-theme--biome]",
		docker: "icon-[material-icon-theme--docker]",
		makefile: "icon-[material-icon-theme--makefile]",
		cmake: "icon-[material-icon-theme--cmake]",
		cargo: "icon-[material-icon-theme--rust]",
		goMod: "icon-[material-icon-theme--go-mod]",
		pythonConfig: "icon-[material-icon-theme--python]",
		poetry: "icon-[material-icon-theme--poetry]",
		composer: "icon-[material-icon-theme--php]",
		maven: "icon-[material-icon-theme--maven]",
		gradle: "icon-[material-icon-theme--gradle]",
		git: "icon-[material-icon-theme--git]",
		license: "icon-[material-icon-theme--license]",
		readme: "icon-[material-icon-theme--readme]",
		changelog: "icon-[material-icon-theme--changelog]",
	},
};

// [8] Catppuccin Icons。
const CATPPUCCIN: FileIconPreset = {
	folderClosed: "icon-[catppuccin--folder]",
	folderOpen: "icon-[catppuccin--folder-open]",
	icons: {
		file: "icon-[catppuccin--file]",
		code: "icon-[catppuccin--typescript]",
		config: "icon-[catppuccin--config]",
		text: "icon-[catppuccin--text]",
		json: "icon-[catppuccin--json]",
		lock: "icon-[catppuccin--lock]",
		key: "icon-[catppuccin--key]",
		image: "icon-[catppuccin--image]",
		svg: "icon-[catppuccin--svg]",
		audio: "icon-[catppuccin--audio]",
		video: "icon-[catppuccin--video]",
		archive: "icon-[catppuccin--zip]",
		pdf: "icon-[catppuccin--pdf]",
		word: "icon-[catppuccin--ms-word]",
		excel: "icon-[catppuccin--ms-excel]",
		csv: "icon-[catppuccin--csv]",
		powerpoint: "icon-[catppuccin--ms-powerpoint]",
		typescript: "icon-[catppuccin--typescript]",
		tsx: "icon-[catppuccin--typescript-react]",
		javascript: "icon-[catppuccin--javascript]",
		jsx: "icon-[catppuccin--javascript-react]",
		vue: "icon-[catppuccin--vue]",
		svelte: "icon-[catppuccin--svelte]",
		astro: "icon-[catppuccin--astro]",
		html: "icon-[catppuccin--html]",
		css: "icon-[catppuccin--css]",
		sass: "icon-[catppuccin--sass]",
		yaml: "icon-[catppuccin--yaml]",
		toml: "icon-[catppuccin--toml]",
		xml: "icon-[catppuccin--xml]",
		env: "icon-[catppuccin--env]",
		python: "icon-[catppuccin--python]",
		go: "icon-[catppuccin--go]",
		rust: "icon-[catppuccin--rust]",
		java: "icon-[catppuccin--java]",
		kotlin: "icon-[catppuccin--kotlin]",
		swift: "icon-[catppuccin--swift]",
		ruby: "icon-[catppuccin--ruby]",
		php: "icon-[catppuccin--php]",
		cpp: "icon-[catppuccin--cpp]",
		csharp: "icon-[catppuccin--csharp]",
		fsharp: "icon-[catppuccin--fsharp]",
		dart: "icon-[catppuccin--dart]",
		lua: "icon-[catppuccin--lua]",
		scala: "icon-[catppuccin--scala]",
		elixir: "icon-[catppuccin--elixir]",
		erlang: "icon-[catppuccin--erlang]",
		clojure: "icon-[catppuccin--clojure]",
		haskell: "icon-[catppuccin--haskell]",
		solidity: "icon-[catppuccin--solidity]",
		zig: "icon-[catppuccin--zig]",
		proto: "icon-[catppuccin--proto]",
		graphql: "icon-[catppuccin--graphql]",
		sql: "icon-[catppuccin--database]",
		markdown: "icon-[catppuccin--markdown]",
		log: "icon-[catppuccin--log]",
		shell: "icon-[catppuccin--powershell]",
		powershell: "icon-[catppuccin--powershell]",
		bat: "icon-[catppuccin--batch]",
		binary: "icon-[catppuccin--binary]",
		test: "icon-[catppuccin--typescript-test]",
		stories: "icon-[catppuccin--storybook]",
		dts: "icon-[catppuccin--typescript-def]",
		package: "icon-[catppuccin--package-json]",
		npmLock: "icon-[catppuccin--npm-lock]",
		yarnLock: "icon-[catppuccin--yarn-lock]",
		pnpmLock: "icon-[catppuccin--pnpm-lock]",
		bunLock: "icon-[catppuccin--bun-lock]",
		deno: "icon-[catppuccin--deno]",
		tsconfig: "icon-[catppuccin--typescript-config]",
		vite: "icon-[catppuccin--vite]",
		vitest: "icon-[catppuccin--vitest]",
		tailwind: "icon-[catppuccin--tailwind]",
		eslint: "icon-[catppuccin--eslint]",
		prettier: "icon-[catppuccin--prettier]",
		biome: "icon-[catppuccin--biome]",
		docker: "icon-[catppuccin--docker]",
		makefile: "icon-[catppuccin--makefile]",
		cmake: "icon-[catppuccin--cmake]",
		cargo: "icon-[catppuccin--cargo]",
		goMod: "icon-[catppuccin--go-mod]",
		pythonConfig: "icon-[catppuccin--python-config]",
		poetry: "icon-[catppuccin--poetry-lock]",
		gradle: "icon-[catppuccin--gradle]",
		git: "icon-[catppuccin--git]",
		license: "icon-[catppuccin--license]",
		readme: "icon-[catppuccin--readme]",
		changelog: "icon-[catppuccin--changelog]",
	},
};

// [9] Flat Color Icons。
const FLAT_COLOR: FileIconPreset = {
	folderClosed: "icon-[flat-color-icons--folder]",
	folderOpen: "icon-[flat-color-icons--opened-folder]",
	icons: {
		file: "icon-[flat-color-icons--file]",
		code: "icon-[flat-color-icons--file]",
		config: "icon-[flat-color-icons--data-configuration]",
		text: "icon-[flat-color-icons--document]",
		json: "icon-[flat-color-icons--data-sheet]",
		lock: "icon-[flat-color-icons--lock]",
		key: "icon-[flat-color-icons--settings]",
		image: "icon-[flat-color-icons--image-file]",
		svg: "icon-[flat-color-icons--image-file]",
		audio: "icon-[flat-color-icons--audio-file]",
		video: "icon-[flat-color-icons--video-file]",
		archive: "icon-[flat-color-icons--package]",
		pdf: "icon-[flat-color-icons--fine-print]",
		word: "icon-[flat-color-icons--document]",
		excel: "icon-[flat-color-icons--data-sheet]",
		csv: "icon-[flat-color-icons--data-sheet]",
		powerpoint: "icon-[flat-color-icons--template]",
		markdown: "icon-[flat-color-icons--document]",
		test: "icon-[flat-color-icons--file]",
	},
};

const PRESETS: Record<string, FileIconPreset> = {
	"solar-duotone": SOLAR_DUOTONE,
	tabler: TABLER,
	mdi: MDI,
	material: MATERIAL,
	catppuccin: CATPPUCCIN,
	"flat-color": FLAT_COLOR,
};

/** 内置图标预设（不含默认的 Fluent Emoji 与插件注册的主题）。 */
export const FILE_ICON_PRESET_IDS = [
	"vscode-icons",
	"solar-duotone",
	"tabler",
	"mdi",
	"material",
	"catppuccin",
	"flat-color",
] as const;

export type FileIconPresetId = (typeof FILE_ICON_PRESET_IDS)[number];

/**
 * Resolve a built-in preset icon class. Returns null for the Fluent Emoji default
 * (`builtin`) and for plugin theme ids so callers fall back to the app default.
 */
export function resolveFileIconPreset(
	name: string,
	isDirectory: boolean,
	isExpanded: boolean,
	themeId: string,
): string | null {
	if (themeId === "vscode-icons") return resolveVscodeFileIcon(name, isDirectory, isExpanded);
	const preset = PRESETS[themeId];
	if (!preset) return null;
	if (isDirectory) return isExpanded ? preset.folderOpen : preset.folderClosed;
	const normalizedName = name.toLowerCase();
	if (normalizedName === ".env" || normalizedName.startsWith(".env.")) {
		return resolvePresetToken(preset, "env");
	}
	if (normalizedName.startsWith("dockerfile.")) return resolvePresetToken(preset, "docker");
	const filenameToken = FILE_NAME_TOKENS[normalizedName];
	if (filenameToken) return resolvePresetToken(preset, filenameToken);
	for (const [suffix, token] of COMPOUND_SUFFIX_TOKENS) {
		if (normalizedName.endsWith(suffix)) return resolvePresetToken(preset, token);
	}
	const dotIndex = normalizedName.lastIndexOf(".");
	if (dotIndex >= 0) {
		const extensionToken = EXTENSION_TOKENS[normalizedName.slice(dotIndex + 1)];
		if (extensionToken) return resolvePresetToken(preset, extensionToken);
	}
	return preset.icons.file;
}
