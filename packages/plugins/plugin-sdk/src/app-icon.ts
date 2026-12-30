const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const MIN_SIZE = 512;
const MAX_SIZE = 2048;

/**
 * Check an `appIcons` image by its PNG header. A stretched or undersized icon would only show up as a blurry
 * Dock or taskbar icon on the user's machine, so packing and installing reject it.
 */
export function assertPluginAppIconImage(bytes: Uint8Array, name: string): void {
	if (bytes.length < 24 || PNG_SIGNATURE.some((byte, index) => bytes[index] !== byte)) {
		throw new Error(`Invalid plugin app icon ${name}: not a PNG file`);
	}
	const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const width = header.getUint32(16);
	const height = header.getUint32(20);
	if (width !== height) throw new Error(`Invalid plugin app icon ${name}: must be square, got ${width}x${height}`);
	if (width < MIN_SIZE || width > MAX_SIZE) {
		throw new Error(`Invalid plugin app icon ${name}: must be ${MIN_SIZE} to ${MAX_SIZE} pixels wide, got ${width}`);
	}
}
