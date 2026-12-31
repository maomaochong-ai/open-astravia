import Foundation
import Testing
@testable import AstraviaKit

/// A link whose socket died without knowing it (the app was suspended, the phone left the
/// network) still looks online; these are the checks that notice and reconnect.
@Suite(.serialized) struct LinkLivenessTests {
	@Test func silenceDropsTheSocketButAnInboundFrameOrASuspensionDoesNot() {
		var watch = SilenceWatch(silenceMs: 20_000, periodMs: 10_000, now: 0)
		let ticks = [10_000, 20_000, 30_000, 40_000].map { now -> Bool in
			if now == 20_000 { watch.inbound(at: 12_000) }
			return watch.tick(at: Double(now))
		}
		#expect(ticks == [false, false, false, true], "dropped 28 s after it last heard anything")

		var suspended = SilenceWatch(silenceMs: 20_000, periodMs: 10_000, now: 0)
		let afterSuspension = [300_000, 310_000, 320_000].map { suspended.tick(at: Double($0)) }
		#expect(afterSuspension == [false, false, true], "a tick five minutes late spanned a suspension")

		var onTime = SilenceWatch(silenceMs: 20_000, periodMs: 10_000, now: 0)
		let slightlyLate = [11_900, 23_800].map { onTime.tick(at: Double($0)) }
		#expect(slightlyLate == [false, true], "under two seconds late is still on time")
	}

	@Test func backInTheForegroundAnUnansweredProbeReplacesTheLink() async throws {
		let (desktop, manager) = makeManager()
		var answering = true
		desktop.onRequest = { connection, request in
			if answering { try? connection.respond(requestId: request.requestId, success: true, payload: [:]) }
		}
		manager.start()
		#expect(await eventually { manager.snapshot.isUsable })

		manager.setForeground(false)
		manager.setForeground(true)
		manager.refresh()
		await sleep(ms: 300)
		#expect(desktop.acceptors.count == 1, "a link that answers is kept")

		answering = false
		manager.setForeground(false)
		manager.setForeground(true)
		manager.refresh()
		#expect(await eventually { desktop.acceptors.count == 2 })
		answering = true
		#expect(await eventually { manager.snapshot.isUsable })
		manager.stop()
	}

	@Test func aLongAbsenceReplacesTheLinkWithoutWaitingForAProbe() async throws {
		var now: Double = 1_000_000
		let (desktop, manager) = makeManager(probeTimeoutMs: 60_000, now: { now })
		manager.start()
		#expect(await eventually { manager.snapshot.isUsable })

		manager.setForeground(false)
		now += 10_000
		manager.setForeground(true)
		manager.refresh()
		await sleep(ms: 100)
		#expect(desktop.acceptors.count == 1, "a glance at another app keeps the link")

		manager.setForeground(false)
		now += 600_000
		manager.setForeground(true)
		manager.refresh()
		#expect(await eventually { desktop.acceptors.count == 2 && manager.snapshot.isUsable })

		// Woken in the background: replaced once, and the fresh link is then kept.
		manager.setForeground(false)
		now += 600_000
		manager.refresh()
		#expect(await eventually { desktop.acceptors.count == 3 && manager.snapshot.isUsable })
		manager.refresh()
		await sleep(ms: 100)
		#expect(desktop.acceptors.count == 3)
		manager.stop()
	}

	@Test func twoSamplesInARowWithoutAnAnswerReplaceTheLinkButOneDoesNot() async throws {
		let (desktop, manager) = makeManager(rttSampleIntervalMs: 20)
		var requests = 0
		var answerEveryOther = true
		desktop.onRequest = { connection, request in
			requests += 1
			if answerEveryOther, requests % 2 == 0 { return }
			if !answerEveryOther { return }
			try? connection.respond(requestId: request.requestId, success: true, payload: [:])
		}
		manager.start()
		#expect(await eventually { manager.snapshot.isUsable })
		await sleep(ms: 800)
		#expect(requests >= 4)
		#expect(desktop.acceptors.count == 1, "every other sample answered")

		answerEveryOther = false
		#expect(await eventually { desktop.acceptors.count == 2 })
		manager.stop()
	}

	@Test func aSlowHistoryKeepsTheLinkWhileProbesWaitBehindIt() async throws {
		let (desktop, manager) = makeManager(rttSampleIntervalMs: 50)
		var history: (RemoteConnection, RemoteRequest)?
		desktop.onRequest = { connection, request in
			if request.method == .sessionHistory { history = (connection, request); return }
			if history == nil { try? connection.respond(requestId: request.requestId, success: true, payload: [:]) }
		}
		manager.start()
		#expect(await eventually { manager.snapshot.isUsable })
		let answer = Task { try await manager.request(.sessionHistory, sessionId: "s1") }
		await sleep(ms: 700)
		#expect(desktop.acceptors.count == 1, "several probes went unanswered meanwhile")
		let (connection, request) = try #require(history)
		try connection.respond(requestId: request.requestId, success: true, payload: ["entries": []])
		#expect(try await answer.value?["entries"] != nil)
		// Nothing is on its way any more, and still no probe is answered: now the link is dead.
		#expect(await eventually { desktop.acceptors.count == 2 })
		manager.stop()
	}

	@Test func movingToANewRelaySocketDoesNotGoOfflineWhenTheRelayClosesTheOldOne() async throws {
		let link = makeLink()
		let desktop = FakeDesktop()
		desktop.mobileIdentityKey = link.identity.publicKey
		desktop.unreachable.insert("ws://192.168.1.20:43117")
		try await desktop.connectRelay("pair-1234567890abcdef")
		var options = ChannelManagerOptions(desktop: desktopRecord(desktop), link: link, createTransport: desktop.createTransport)
		options.lanBudgetMs = 100
		options.rttSampleIntervalMs = 60_000
		let manager = ChannelManager(options: options)
		var seen: [LinkStatus] = []
		manager.subscribe { seen.append($0.status) }
		manager.start()
		#expect(await eventually { manager.snapshot.channel == .relay && manager.snapshot.isUsable })
		let relaySockets = desktop.opened.filter { $0.contains("/v2/relay/") }.count
		seen.removeAll()

		manager.networkChanged()
		#expect(await eventually { desktop.opened.filter { $0.contains("/v2/relay/") }.count == relaySockets + 1 })
		await sleep(ms: 300)
		#expect(manager.snapshot.channel == .relay && manager.snapshot.isUsable)
		#expect(seen.allSatisfy { $0 == .online }, "\(seen)")
		#expect(desktop.opened.filter { $0.contains("/v2/relay/") }.count == relaySockets + 1, "no reconnect after the switch")
		manager.stop()
	}

	private func makeManager(rttSampleIntervalMs: Double = 60_000, probeTimeoutMs: Double = 100, now: @escaping () -> Double = WallClock.nowMs) -> (FakeDesktop, ChannelManager) {
		let link = makeLink()
		let desktop = FakeDesktop()
		desktop.mobileIdentityKey = link.identity.publicKey
		var options = ChannelManagerOptions(desktop: desktopRecord(desktop, relay: nil), link: link, createTransport: desktop.createTransport)
		options.probeTimeoutMs = probeTimeoutMs
		options.now = now
		options.rttSampleIntervalMs = rttSampleIntervalMs
		return (desktop, ChannelManager(options: options))
	}
}
