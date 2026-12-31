import ActivityKit
import Foundation
import os
import AstraviaKit

private let log = Logger(subsystem: "com.astravia.mobile", category: "activity")

/// Keeps one Live Activity in step with the busy sessions. ActivityKit only
/// starts one while the app is in front; after that the app updates it for as
/// long as it runs, and the stale date marks it once the app has been suspended
/// too long to know. There is never more than one on the Lock Screen: a finished one
/// stays for a while, but gives way as soon as the next work starts.
final class LiveActivityController {
	/// How long an update stays trustworthy without the next one.
	private static let freshFor: TimeInterval = 15 * 60
	/// How long the finished activity stays on the Lock Screen.
	private static let doneFor: TimeInterval = 10 * 60

	private var current: Activity<SessionActivityAttributes>?
	private var shown: LiveDigest?
	/// The digest from the sessions, under what `answering` shows for a moment.
	private var latest: LiveDigest = .idle
	private var pushedAt = Date.distantPast
	/// Swiped away by the user: no new one until the current work is all done.
	private var dismissed = false

	init() {
		// Finished ones are listed too while they are still on the Lock Screen.
		let left = Activity<SessionActivityAttributes>.activities
		current = left.first { $0.activityState == .active || $0.activityState == .stale }
		shown = current?.content.state
		if let keep = current ?? left.first { removeAll(except: keep.id) }
	}

	/// Takes every other activity off the Lock Screen, finished or left by an earlier launch.
	private func removeAll(except keep: String) {
		let others = Activity<SessionActivityAttributes>.activities.map(\.id).filter { $0 != keep }
		guard !others.isEmpty else { return }
		Task { await Self.remove(others) }
	}

	/// An unchanged digest is sent again at most once a minute, to push the stale date back.
	func show(_ digest: LiveDigest, active: Bool) {
		show(digest, active: active, force: false)
	}

	private func show(_ digest: LiveDigest, active: Bool, force: Bool) {
		latest = digest
		if let activity = current, activity.activityState == .dismissed || activity.activityState == .ended {
			dismissed = activity.activityState == .dismissed
			current = nil
		}
		guard digest.busy else {
			dismissed = false
			end(digest)
			return
		}
		let due = Date().timeIntervalSince(pushedAt) > 60
		guard force || due || digest != shown || current == nil else { return }
		let content = ActivityContent(state: digest, staleDate: Date().addingTimeInterval(Self.freshFor))
		if let activity = current {
			shown = digest
			pushedAt = Date()
			let id = activity.id
			Task { await Self.update(id, content) }
		} else if active, !dismissed, ActivityAuthorizationInfo().areActivitiesEnabled {
			do {
				let started = try Activity.request(attributes: SessionActivityAttributes(), content: content)
				current = started
				removeAll(except: started.id)
				shown = digest
				pushedAt = Date()
			} catch {
				log.error("activity request failed: \(error.localizedDescription, privacy: .public)")
			}
		}
	}

	/// A choice was tapped: the buttons give way to what was chosen until the
	/// sessions report back.
	func answering(_ sessionId: String, choice: String) {
		guard let activity = current, var digest = shown, digest.headline?.sessionId == sessionId else { return }
		digest.headline?.question = nil
		digest.headline?.answering = choice
		shown = digest
		pushedAt = Date()
		let id = activity.id
		let content = ActivityContent(state: digest, staleDate: Date().addingTimeInterval(Self.freshFor))
		Task { await Self.update(id, content) }
	}

	/// The answer did not reach the desktop: the buttons come back, even if the digest looks unchanged.
	func answerFailed() {
		show(latest, active: false, force: true)
	}

	private func end(_ digest: LiveDigest) {
		guard let activity = current else { return }
		current = nil
		shown = nil
		let final = ActivityContent(state: digest, staleDate: nil)
		let dismissal = ActivityUIDismissalPolicy.after(Date().addingTimeInterval(Self.doneFor))
		let id = activity.id
		Task { await Self.end(id, final, dismissal) }
	}

	// `Activity` is not Sendable, so these look it up again by id off the main actor.

	@concurrent private nonisolated static func update(_ id: String, _ content: ActivityContent<LiveDigest>) async {
		await find(id)?.update(content)
	}

	@concurrent private nonisolated static func end(_ id: String, _ content: ActivityContent<LiveDigest>, _ dismissal: ActivityUIDismissalPolicy) async {
		await find(id)?.end(content, dismissalPolicy: dismissal)
	}

	@concurrent private nonisolated static func remove(_ ids: [String]) async {
		for id in ids { await find(id)?.end(nil, dismissalPolicy: .immediate) }
	}


	private nonisolated static func find(_ id: String) -> Activity<SessionActivityAttributes>? {
		Activity<SessionActivityAttributes>.activities.first { $0.id == id }
	}
}
