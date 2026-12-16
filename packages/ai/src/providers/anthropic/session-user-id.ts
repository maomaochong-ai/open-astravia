/**
 * Builds a `metadata.user_id` that stays fixed for one session, in the
 * `user_<hex64>_account__session_<uuid>` shape Claude Code sends.
 *
 * Relays that pool several Anthropic accounts (sub2api, claude-relay-service) pin a session to one
 * account by the `session_<uuid>` part. Without it they key on the text of the cache-marked message,
 * which is the newest user turn, so every turn lands on another account and the whole history is
 * billed again without cache hits (astravia/open-astravia#156). Both parts are derived from the
 * session ID alone, so the value says nothing about the user or the device.
 */
export function sessionMetadataUserId(sessionId: string): string {
	const hex = hexDigest(sessionId, 96);
	const uuid = [hex.slice(64, 72), hex.slice(72, 76), hex.slice(76, 80), hex.slice(80, 84), hex.slice(84, 96)];
	return `user_${hex.slice(0, 64)}_account__session_${uuid.join("-")}`;
}

/** Deterministic, non-cryptographic: the value only has to be stable and spread, not secret. */
function hexDigest(value: string, length: number): string {
	let out = "";
	for (let round = 0; out.length < length; round++) {
		let hash = 0x811c9dc5 ^ round;
		for (let index = 0; index < value.length; index++) {
			hash ^= value.charCodeAt(index);
			hash = Math.imul(hash, 0x01000193);
		}
		out += (hash >>> 0).toString(16).padStart(8, "0");
	}
	return out.slice(0, length);
}
