/** The banner's pixel art: honey cells painted on a grid, one path per colour. */

export type BannerGlyph = "check" | "code" | "text" | "search" | "chart";

export interface PixelPicture {
	readonly width: number;
	readonly height: number;
	readonly paths: readonly { readonly color: string; readonly d: string }[];
}

type CellKind = "honey" | "hollow" | "sky" | "skyLight";
type Cell = readonly [x: number, y: number, kind: CellKind, glyph?: BannerGlyph];

const HONEY = {
	sky: "#FFD23D",
	skyLight: "#FFDC63",
	skyLine: "#FBC424",
	fill: "#FFB31A",
	shine: "#FFE68A",
	shade: "#EE8F06",
	wall: "#8F4A08",
	glyph: "#5C2B04",
	hollow: "#6B3306",
	hollowDeep: "#4A2103",
} as const;

export const BANNER_SKY = HONEY.sky;
export const BANNER_COLS = 154;
export const BANNER_ROWS = 36;

const GLYPHS: Readonly<Record<BannerGlyph, readonly string[]>> = {
	check: [".....#", "....##", "#..##.", "####..", ".##..."],
	code: ["#.....", ".#....", "..#...", ".#....", "#..###"],
	text: ["######", "......", "####..", "......", "######"],
	search: [".###..", "#...#.", "#...#.", ".###..", "....#.", ".....#"],
	chart: ["....#", "..#.#", "..#.#", "#.#.#", "#.#.#"],
};

/** Inset of each row of the 12×12 hexagon. Rows pitch 9, columns pitch 12, every other row shifts by 6. */
const HEX_INSET = [5, 3, 1, 0, 0, 0, 0, 0, 0, 1, 3, 5] as const;
const HEX_SIZE = 12;

/** The job, split into cells: the queen sits on the ones nobody has picked up yet. */
const PILE: readonly Cell[] = [
	[-6, 17, "honey"],
	[6, 17, "honey", "text"],
	[18, 17, "honey", "code"],
	[0, 26, "honey", "chart"],
	[12, 26, "honey", "search"],
	[24, 26, "honey", "text"],
	[-6, 35, "honey"],
	[6, 35, "honey"],
	[18, 35, "honey"],
	[30, 35, "honey"],
];

/** The result: landed cells are ticked, the hollow ones wait for the four cells in flight. */
const COMB: readonly Cell[] = [
	[12, -10, "honey"],
	[24, -10, "honey"],
	[36, -10, "honey"],
	[6, -1, "hollow"],
	[18, -1, "honey", "check"],
	[30, -1, "honey"],
	[42, -1, "honey"],
	[0, 8, "hollow"],
	[12, 8, "honey", "check"],
	[24, 8, "honey"],
	[36, 8, "honey", "check"],
	[6, 17, "hollow"],
	[18, 17, "honey"],
	[30, 17, "honey", "check"],
	[42, 17, "honey"],
	[0, 26, "hollow"],
	[12, 26, "honey", "check"],
	[24, 26, "honey"],
	[36, 26, "honey"],
	[6, 35, "honey"],
	[18, 35, "honey"],
	[30, 35, "honey"],
	[42, 35, "honey"],
];
const COMB_COLS = 46;

function inHex(x: number, y: number): boolean {
	const inset = HEX_INSET[y];
	return inset !== undefined && x >= inset && x < HEX_SIZE - inset;
}

function isWall(x: number, y: number): boolean {
	return !inHex(x - 1, y) || !inHex(x + 1, y) || !inHex(x, y - 1) || !inHex(x, y + 1);
}

function cellColor(kind: CellKind, x: number, y: number): string {
	const wall = isWall(x, y);
	if (kind === "sky") return wall ? HONEY.skyLine : HONEY.sky;
	if (kind === "skyLight") return wall ? HONEY.skyLine : HONEY.skyLight;
	if (wall) return HONEY.wall;
	if (kind === "hollow") return isWall(x, y - 1) || isWall(x - 1, y) ? HONEY.hollowDeep : HONEY.hollow;
	if (isWall(x, y + 1)) return HONEY.shade;
	if ((isWall(x, y - 1) && x < 8) || (x === 1 && y < 6)) return HONEY.shine;
	return HONEY.fill;
}

function paint(width: number, height: number, cells: readonly Cell[]): PixelPicture {
	const pixels = new Map<number, string>();
	const dot = (x: number, y: number, color: string) => {
		if (x >= 0 && y >= 0 && x < width && y < height) pixels.set(y * width + x, color);
	};
	for (const [left, top, kind, glyph] of cells) {
		for (let y = 0; y < HEX_SIZE; y++)
			for (let x = 0; x < HEX_SIZE; x++) if (inHex(x, y)) dot(left + x, top + y, cellColor(kind, x, y));
		if (!glyph) continue;
		GLYPHS[glyph].forEach((row, y) => {
			[...row].forEach((pixel, x) => {
				if (pixel === "#") dot(left + 3 + x, top + 3 + y, HONEY.glyph);
			});
		});
	}
	// Horizontal runs are merged, so the whole scene is a handful of nodes.
	const byColor = new Map<string, string>();
	for (let y = 0; y < height; y++)
		for (let x = 0; x < width; ) {
			const color = pixels.get(y * width + x);
			let end = x + 1;
			while (end < width && pixels.get(y * width + end) === color) end++;
			if (color) byColor.set(color, `${byColor.get(color) ?? ""}M${x} ${y}h${end - x}v1h${x - end}z`);
			x = end;
		}
	return { width, height, paths: [...byColor].map(([color, d]) => ({ color, d })) };
}

function skyCells(): Cell[] {
	const cells: Cell[] = [];
	for (let row = -1; row <= 4; row++)
		for (let col = -1; col <= 13; col++) {
			const light = (col * 5 + row * 7 + 40) % 6 === 0;
			cells.push([col * HEX_SIZE + (row % 2 === 0 ? 6 : 0), row * 9 - 1, light ? "skyLight" : "sky"]);
		}
	return cells;
}

export interface BannerArt {
	/** The pale comb behind everything, with the queen's pile at its left end. */
	readonly scene: PixelPicture;
	/** The hive, apart from the scene so it can stay at the right edge of a narrow banner. */
	readonly comb: PixelPicture;
	readonly cargo: Readonly<Record<BannerGlyph, PixelPicture>>;
}

let art: BannerArt | undefined;

/** Painted on first use and kept: the picture never changes. */
export function bannerArt(): BannerArt {
	if (!art) {
		const cargo = (glyph: BannerGlyph) => paint(HEX_SIZE, HEX_SIZE, [[0, 0, "honey", glyph]]);
		art = {
			scene: paint(BANNER_COLS, BANNER_ROWS, [...skyCells(), ...PILE]),
			comb: paint(COMB_COLS, BANNER_ROWS, COMB),
			cargo: {
				check: cargo("check"),
				code: cargo("code"),
				text: cargo("text"),
				search: cargo("search"),
				chart: cargo("chart"),
			},
		};
	}
	return art;
}
