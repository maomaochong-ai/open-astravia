/// Decides when a socket that has stopped receiving is dead (port of the watch in
/// `websocket-transport.ts`). A socket on a network the phone left, or one the system
/// reclaimed while the app was suspended, stays open and accepts sends; only inbound
/// traffic, a pong included, proves the other end is still there.
struct SilenceWatch {
	/// A tick this much later than planned spanned a suspension: the silence was ours, not the peer's.
	static let suspendedSlackMs: Double = 2_000

	let silenceMs: Double
	let periodMs: Double
	private var lastInboundAt: Double
	private var lastTickAt: Double

	init(silenceMs: Double, periodMs: Double, now: Double) {
		self.silenceMs = silenceMs
		self.periodMs = periodMs
		lastInboundAt = now
		lastTickAt = now
	}

	mutating func inbound(at now: Double) {
		lastInboundAt = now
	}

	/// Runs once a period; true when the socket should be dropped.
	mutating func tick(at now: Double) -> Bool {
		let late = now - lastTickAt > periodMs + Self.suspendedSlackMs
		lastTickAt = now
		if late {
			lastInboundAt = now
			return false
		}
		return now - lastInboundAt >= silenceMs
	}
}
