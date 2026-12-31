import ActivityKit
import SwiftUI
import AstraviaKit
import WidgetKit

/// Lock Screen and Dynamic Island: the session that leads (a question first,
/// otherwise the newest busy one), how long it has been at it, and the ones
/// after it; once all are done, how the last one ended. Tapping opens that
/// session; a simple question is answered right there with one button per choice.
struct SessionActivityWidget: Widget {
	var body: some WidgetConfiguration {
		ActivityConfiguration(for: SessionActivityAttributes.self) { context in
			LockScreenView(digest: context.state, stale: context.isStale)
				.widgetURL(link(context.state))
		} dynamicIsland: { context in
			let digest = context.state
			let mood = ActivityMood(digest, stale: context.isStale)
			return DynamicIsland {
				DynamicIslandExpandedRegion(.leading) {
					ActivityFace(mood: mood, size: 30).padding(.leading, 6)
				}
				DynamicIslandExpandedRegion(.trailing) {
					ActivityClock(digest: digest, mood: mood)
						.font(.system(.title3, design: .rounded, weight: .semibold))
						.foregroundStyle(digest.busy ? .primary : .secondary)
						.frame(height: 30)
						.padding(.trailing, 6)
				}
				DynamicIslandExpandedRegion(.bottom) {
					IslandBottom(digest: digest, mood: mood)
				}
			} compactLeading: {
				ActivityFace(mood: mood, size: 22)
			} compactTrailing: {
				ActivityCompactTrailing(digest: digest, mood: mood)
			} minimal: {
				ActivityFace(mood: mood, size: 22)
			}
			.keylineTint(mood.tint(.dark))
			.widgetURL(link(digest))
		}
	}

	private func link(_ digest: LiveDigest) -> URL? {
		(digest.headline?.sessionId ?? digest.ended?.sessionId).map(SessionLink.url)
	}
}
