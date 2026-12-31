import AppIntents
import SwiftUI
import AstraviaKit

struct LockScreenView: View {
	let digest: LiveDigest
	let stale: Bool
	@Environment(\.colorScheme) private var scheme
	@Environment(\.isLuminanceReduced) private var dimmed

	private var mood: ActivityMood { ActivityMood(digest, stale: stale) }

	var body: some View {
		VStack(alignment: .leading, spacing: 10) {
			HStack(spacing: 12) {
				ActivityFace(mood: mood, size: 42)
				VStack(alignment: .leading, spacing: 2) {
					ActivityTitle(digest: digest).font(.headline)
					ActivityStatus(digest: digest, mood: mood).font(.subheadline)
				}
				.frame(maxWidth: .infinity, alignment: .leading)
				ActivityClock(digest: digest, mood: mood)
					.font(.system(.title2, design: .rounded, weight: .semibold))
					.foregroundStyle(digest.busy ? .primary : .secondary)
			}
			ActivityDetail(digest: digest, mood: mood, inset: 54)
		}
		.padding(.horizontal, 16)
		.padding(.vertical, 13)
		.background {
			if !dimmed { PixelSky(tint: mood.tint(scheme)) }
		}
	}
}

/// Under the headline: the question with its choices, or else the other tasks.
struct ActivityDetail: View {
	let digest: LiveDigest
	let mood: ActivityMood
	/// Lines the other tasks up with the title.
	var inset: CGFloat = 0

	var body: some View {
		// A stale question may have been answered elsewhere already.
		if mood == .asking, let headline = digest.headline, let question = headline.question {
			ActivityChoices(sessionId: headline.sessionId, question: question)
		} else if mood != .stale, !digest.others.isEmpty {
			VStack(alignment: .leading, spacing: 5) {
				ForEach(Array(digest.others.enumerated()), id: \.offset) { index, other in
					HStack(spacing: 7) {
						ActivityFace(mood: other.waiting ? .asking : .working, size: 14)
						Text(other.title).lineLimit(1)
						Spacer(minLength: 0)
						if index == digest.others.count - 1, digest.hidden > 0 {
							Text(verbatim: "+\(digest.hidden)")
								.fontWeight(.semibold)
								.monospacedDigit()
								.accessibilityLabel(L10n.Activity.others(digest.hidden))
						}
					}
				}
			}
			.font(.footnote)
			.foregroundStyle(.secondary)
			.padding(.leading, inset)
		}
	}
}

/// The question and a button per choice, when it can be answered with one tap.
private struct ActivityChoices: View {
	let sessionId: String
	let question: LiveQuestion
	/// Set where there is no line above for it: it then leads the question.
	var title: String?
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		VStack(alignment: .leading, spacing: 8) {
			Group {
				if let title {
					Text("\(Text(verbatim: title.count > 20 ? title.prefix(20) + "…" : title).fontWeight(.semibold))  \(Text(verbatim: question.text))")
						.lineLimit(3)
				} else {
					Text(verbatim: question.text).lineLimit(2)
				}
			}
			.font(.subheadline)
			HStack(spacing: 8) {
				ForEach(Array(question.options.enumerated()), id: \.offset) { index, option in
					Button(intent: AnswerQuestionIntent(sessionId: sessionId, requestId: question.requestId, question: question.question, choice: option)) {
						Text(option)
							.font(.subheadline.weight(.semibold))
							.lineLimit(1)
							.minimumScaleFactor(0.8)
							.padding(.horizontal, 10)
							.frame(maxWidth: .infinity)
							.frame(height: 32)
							.foregroundStyle(index == 0 ? AnyShapeStyle(scheme == .dark ? Color.black : .white) : AnyShapeStyle(.primary))
							.background(index == 0 ? AnyShapeStyle(ActivityMood.asking.tint(scheme)) : AnyShapeStyle(.primary.opacity(0.12)), in: .capsule)
					}
					.buttonStyle(.plain)
				}
			}
		}
	}
}

struct ActivityTitle: View {
	let digest: LiveDigest

	var body: some View {
		Text(digest.headline?.title ?? digest.ended?.title ?? L10n.Activity.allDone).lineLimit(1)
	}
}

/// The state in its colour, then the project it is about.
struct ActivityStatus: View {
	let digest: LiveDigest
	let mood: ActivityMood
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		HStack(spacing: 6) {
			if let state {
				Text(state)
					.fontWeight(.medium)
					.foregroundStyle(mood.tint(scheme))
					.layoutPriority(1)
			}
			if let context {
				Text(context).foregroundStyle(.secondary)
			}
		}
		.lineLimit(1)
	}

	private var state: String? {
		switch mood {
		case .stale: return L10n.Activity.stale
		case .asking: return digest.headline?.question == nil ? L10n.Activity.openToAnswer : L10n.Activity.waiting
		case .working: return digest.headline?.answering.map(L10n.Activity.answering) ?? L10n.Activity.running
		// The title already says that all is done.
		case .finished: return digest.ended == nil ? nil : L10n.Activity.finished
		case .failed: return L10n.Activity.failed
		case .stopped: return L10n.Activity.stopped
		}
	}

	private var context: String? {
		if mood == .stale || digest.headline?.answering != nil { return nil }
		// The choices take the room the other tasks are listed in.
		let others = digest.waiting + digest.running - 1
		if digest.headline?.question != nil, others > 0 { return L10n.Activity.others(others) }
		return digest.headline?.project ?? digest.ended?.project
	}
}

/// How long the headline has been at it, counting on its own so it stays right
/// while the app is suspended; how long it took once it ended.
struct ActivityClock: View {
	let digest: LiveDigest
	let mood: ActivityMood

	var body: some View {
		if mood == .stale {
			// It may have ended since.
			EmptyView()
		} else if let headline = digest.headline {
			// A running timer asks for all the width there is; a hidden one of the usual length holds it.
			Text(verbatim: "00:00")
				.hidden()
				.overlay(alignment: .trailing) {
					Text(timerInterval: Date(timeIntervalSince1970: headline.since / 1000) ... .distantFuture, countsDown: false)
						.multilineTextAlignment(.trailing)
						.minimumScaleFactor(0.6)
				}
				.lineLimit(1)
				.monospacedDigit()
		} else if let ended = digest.ended {
			let took = Duration.milliseconds(ended.took)
			Text(took, format: .time(pattern: took < .seconds(3600) ? .minuteSecond : .hourMinuteSecond))
				.lineLimit(1)
				.monospacedDigit()
		}
	}
}

/// Beside the camera: how many wait for you, or the clock.
struct ActivityCompactTrailing: View {
	let digest: LiveDigest
	let mood: ActivityMood
	@Environment(\.colorScheme) private var scheme

	var body: some View {
		if mood == .asking {
			Text(verbatim: "\(digest.waiting)")
				.font(.system(.footnote, design: .rounded, weight: .bold))
				.monospacedDigit()
				.foregroundStyle(.black)
				.padding(.horizontal, 5)
				.frame(minWidth: 22, minHeight: 22)
				.background(mood.tint(scheme), in: .rect(cornerRadius: 7, style: .continuous))
				.accessibilityLabel(L10n.Activity.waiting)
		} else {
			ActivityClock(digest: digest, mood: mood)
				.font(.system(.subheadline, design: .rounded, weight: .semibold))
				.foregroundStyle(mood.tint(scheme))
		}
	}
}

/// The expanded island under the camera.
struct IslandBottom: View {
	let digest: LiveDigest
	let mood: ActivityMood

	var body: some View {
		VStack(alignment: .leading, spacing: 8) {
			// iOS cuts the island at 160 points, too few for a title above the question.
			if mood == .asking, let headline = digest.headline, let question = headline.question {
				ActivityChoices(sessionId: headline.sessionId, question: question, title: headline.title)
			} else {
				VStack(alignment: .leading, spacing: 2) {
					ActivityTitle(digest: digest).font(.headline)
					ActivityStatus(digest: digest, mood: mood).font(.subheadline)
				}
				ActivityDetail(digest: digest, mood: mood)
			}
		}
		.frame(maxWidth: .infinity, alignment: .leading)
		.padding(.horizontal, 6)
	}
}
