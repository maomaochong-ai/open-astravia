import assert from "node:assert/strict";
import { test } from "node:test";
import { buildIco, pngSize } from "./ico-container.mjs";

/** 构造一个最小合法 PNG 头（只需 IHDR 的宽高被 pngSize 读到）。 */
function fakePng(width, height, fill = 0) {
	const buf = Buffer.alloc(24 + fill);
	buf.writeUInt32BE(0x89504e47, 0); // magic
	buf.writeUInt32BE(0x0d0a1a0a, 4);
	buf.writeUInt32BE(13, 8); // IHDR length
	buf.write("IHDR", 12, "ascii");
	buf.writeUInt32BE(width, 16);
	buf.writeUInt32BE(height, 20);
	return buf;
}

test("buildIco writes a valid ICONDIR with one entry per frame", () => {
	const frames = [16, 32, 256].map((size) => ({ width: size, height: size, png: fakePng(size, size) }));
	const ico = buildIco(frames);

	assert.equal(ico.readUInt16LE(0), 0, "reserved must be 0");
	assert.equal(ico.readUInt16LE(2), 1, "type must be 1 (icon)");
	assert.equal(ico.readUInt16LE(4), 3, "count must match frames");

	// 条目按宽排序；256 在 ICO 里编码成 0。
	assert.deepEqual(
		[0, 1, 2].map((i) => ico.readUInt8(6 + i * 16)),
		[16, 32, 0],
	);
});

test("buildIco sorts frames by width so entries stay ordered", () => {
	const frames = [256, 16, 64].map((size) => ({ width: size, height: size, png: fakePng(size, size) }));
	const ico = buildIco(frames);
	assert.deepEqual(
		[0, 1, 2].map((i) => ico.readUInt8(6 + i * 16)),
		[16, 64, 0],
	);
});

test("buildIco offsets point past the directory and payloads are contiguous", () => {
	const a = fakePng(16, 16, 4);
	const b = fakePng(32, 32, 8);
	const ico = buildIco([
		{ width: 16, height: 16, png: a },
		{ width: 32, height: 32, png: b },
	]);

	const firstOffset = ico.readUInt32LE(6 + 12);
	const firstLength = ico.readUInt32LE(6 + 8);
	const secondOffset = ico.readUInt32LE(6 + 16 + 12);
	const secondLength = ico.readUInt32LE(6 + 16 + 8);

	assert.equal(firstOffset, 6 + 32, "first payload starts right after the directory");
	assert.equal(firstLength, a.length);
	assert.equal(secondOffset, firstOffset + a.length, "second payload is contiguous");
	assert.equal(secondLength, b.length);
	assert.equal(ico.length, 6 + 32 + a.length + b.length);
});

test("buildIco rejects an empty frame list", () => {
	assert.throws(() => buildIco([]), /at least one frame/);
});

test("pngSize reads the IHDR dimensions and rejects non-PNG input", () => {
	assert.deepEqual(pngSize(fakePng(48, 48)), { width: 48, height: 48 });
	assert.equal(pngSize(Buffer.from("not a png")), null);
});
