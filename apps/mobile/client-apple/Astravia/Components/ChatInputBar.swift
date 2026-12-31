import SwiftUI
import AstraviaKit

/// Isolated draft holder so typing and IME composition only re-evaluate `ChatInputBar`,
/// never rebuilding the parent `SessionView` (and its message rows) or `NewSessionView`.
@Observable
final class ComposerController {
	var draft = PromptDraft()

	func restoreIfEmpty(_ failed: PromptDraft) {
		if draft.isEmpty { draft = failed }
	}
}

/// The composer shared by New Session and the chat, laid out like Telegram:
/// a round attach button, then the message field that grows with its text
/// (Return adds a line). Referenced skills sit above it as chips. Send appears
/// inside the field once there is something to send. The mic button inside the
/// field dictates: tap to start, tap again to stop, and the heard words appear
/// in the field as they come, never sent on their own.
struct ChatInputBar: View {
	var composer: ComposerController
	var placeholder: String
	/// The project the prompt goes to, for the skills it may reference; nil for a conversation.
	var skillScope: String?
	/// Only sending waits on the link; typing, attaching and dictating never do.
	var sendDisabled = false
	var busy = false
	var onStop: (() -> Void)?
	var onSend: (PromptDraft) -> Void

	@State private var attaching = false
	/// Skills was picked in the attach sheet; its own sheet opens once that one is gone.
	@State private var skillsNext = false
	@State private var pickingSkills = false
	@State private var dictation = SpeechDictation()
	/// What the field held when listening began; the transcript is shown after it.
	@State private var typedBefore = ""
	@State private var haptics = DictationHaptics()
	@State private var notice: String?
	@FocusState private var focused: Bool
	@Environment(\.scenePhase) private var scenePhase

	/// The attach button and a one-line field share this height.
	private static let barHeight: CGFloat = 44
	private static let isPad = UIDevice.current.userInterfaceIdiom == .pad

	private var canSend: Bool { composer.draft.canSend && !sendDisabled }

	var body: some View {
		@Bindable var composer = composer
		VStack(alignment: .leading, spacing: 8) {
			if !composer.draft.skills.isEmpty {
				SkillStrip(skills: composer.draft.skills) { id in
					withAnimation(.snappy) { composer.draft.removeSkill(id) }
				}
			}
			if !composer.draft.attachments.isEmpty {
				AttachmentStrip(attachments: composer.draft.attachments) { id in
					withAnimation(.snappy) { composer.draft.remove(id) }
				}
				.padding(.horizontal, 16)
			}
			if let notice {
				Text(notice)
					.font(.caption)
					.foregroundStyle(Theme.red)
					.padding(.horizontal, 20)
					.transition(.opacity)
			}
			HStack(alignment: .bottom, spacing: 8) {
				// Plain glass circle at the field's height: .buttonStyle(.glass) pads it larger.
				Button { attaching = true } label: {
					Image(systemName: "command")
						.font(.system(size: 19, weight: .medium))
						// Only the glyph dims while listening; fading the whole button loses its glass.
						.opacity(dictation.listening ? 0.4 : 1)
						.frame(width: Self.barHeight, height: Self.barHeight)
						.glassEffect(.regular.interactive(), in: .circle)
				}
				.buttonStyle(.plain)
				.disabled(dictation.listening)
				.accessibilityLabel(L10n.Chat.attach)
				.accessibilityIdentifier("composer.attach")

				field($composer.draft.text)
			}
			.padding(.horizontal, 12)
		}
		// Sits low over the home indicator on iPhone; iPad floating windows may have no bottom safe area.
		// No explicit spring animation on `focused`: animating the whole composer + glassEffect
		// simultaneously with UIKit's keyboard presentation stalls the tap on the text field.
		.padding(.bottom, Self.isPad || focused ? 8 : -10)
		.onChange(of: dictation.transcript) { _, heard in
			composer.draft.showDictation(heard, after: typedBefore)
		}
		// Only .background: the permission prompt makes the scene .inactive and must not abort the first dictation.
		.onChange(of: scenePhase) { _, phase in
			if phase == .background { dictation.cancel() }
		}
		.onDisappear { dictation.cancel() }
		.task { DictationHaptics.warmUp() }
		.sheet(isPresented: $attaching, onDismiss: {
			if skillsNext {
				skillsNext = false
				pickingSkills = true
			}
		}) {
			AttachmentSheet(draft: $composer.draft) { skillsNext = true }
		}
		.sheet(isPresented: $pickingSkills) {
			SkillSheet(cwd: skillScope, selected: composer.draft.skills) { skill in
				withAnimation(.snappy) { composer.draft.add(skill) }
			}
		}
	}

	private func field(_ text: Binding<String>) -> some View {
		HStack(alignment: .bottom, spacing: 6) {
			if dictation.listening {
				dictationClock
					.transition(.scale(scale: 0.8, anchor: .leading).combined(with: .opacity))
			}
			TextField(dictation.listening ? L10n.Chat.dictationListening : placeholder, text: text, axis: .vertical)
				.font(.body)
				.lineLimit(1 ... 6)
				.focused($focused)
				.disabled(dictation.listening)
				.tint(Theme.selection)
				.padding(.leading, dictation.listening ? 2 : 16)
				.padding(.vertical, 11)
				.accessibilityIdentifier("composer.field")
			HStack(alignment: .bottom, spacing: 4) {
				dictateButton
				trailingButton
			}
		}
		.padding(.trailing, 5)
		.frame(minHeight: Self.barHeight)
		// Plain `.regular` (not `.interactive()`) avoids Liquid Glass touch-press gesture arbitration
		// and shader morph redraws on every tap to focus or move the text caret.
		.glassEffect(.regular, in: .rect(cornerRadius: 22))
		.animation(.snappy, value: dictation.listening)
		.accessibilityElement(children: .contain)
		.accessibilityIdentifier("composer.box")
	}

	/// A pulsing dot and the run's elapsed time, in the slot the text's leading padding uses when idle.
	private var dictationClock: some View {
		HStack(spacing: 6) {
			Circle()
				.fill(Theme.red)
				.frame(width: 8, height: 8)
				.phaseAnimator([0.35, 1.0]) { dot, opacity in
					dot.opacity(opacity)
				} animation: { _ in
					.easeInOut(duration: 0.6)
				}
			Text(dictation.startedAt, style: .timer)
				.font(.callout.monospacedDigit())
				.foregroundStyle(Theme.dim)
		}
		.padding(.leading, 16)
		.frame(height: Self.barHeight)
		.accessibilityIdentifier("composer.dictationClock")
	}

	private var dictateButton: some View {
		Button(action: toggleDictation) {
			ZStack {
				if dictation.listening {
					DictationHalo(dictation: dictation)
					Image(systemName: "pause.fill")
						.font(.system(size: 13, weight: .bold))
						.foregroundStyle(.white)
						.frame(width: 34, height: 34)
						.background(Theme.selection, in: .circle)
				} else {
					Image(systemName: "mic")
						.font(.system(size: 19))
						.foregroundStyle(Theme.dim)
						.frame(width: 34, height: 34)
				}
			}
			// As tall as the bar: a tap that just misses would land in the field and bring up the keyboard.
			.frame(width: 34, height: Self.barHeight)
			.contentShape(.rect)
		}
		.buttonStyle(.plain)
		.accessibilityLabel(dictation.listening ? L10n.Chat.dictationDone : L10n.Chat.dictate)
		.accessibilityIdentifier("composer.dictate")
	}

	@ViewBuilder
	private var trailingButton: some View {
		if busy, let onStop {
			Button(action: onStop) {
				Image(systemName: "stop.fill")
					.font(.system(size: 13, weight: .bold))
					.foregroundStyle(Theme.pillInk)
					.frame(width: 34, height: 34)
					.background(Theme.pill, in: .circle)
			}
			.buttonStyle(.plain)
			.padding(.bottom, 5)
			.accessibilityLabel(L10n.Chat.stop)
			.accessibilityIdentifier("composer.stop")
		} else if canSend && !dictation.listening {
			Button(action: submit) {
				Image(systemName: "arrow.up")
					.font(.system(size: 16, weight: .bold))
					.foregroundStyle(Theme.pillInk)
					.frame(width: 34, height: 34)
					.background(Theme.pill, in: .circle)
			}
			.buttonStyle(.plain)
			.keyboardShortcut(.return, modifiers: .command)
			.padding(.bottom, 5)
			.transition(.scale.combined(with: .opacity))
			.accessibilityLabel(L10n.Chat.send)
			.accessibilityIdentifier("composer.send")
		}
	}

	private func toggleDictation() {
		haptics.play()
		if dictation.listening {
			Task { await dictation.stop() }
			return
		}
		focused = false
		typedBefore = composer.draft.text
		withAnimation { notice = nil }
		Task {
			await dictation.start()
			switch dictation.failure {
			case .denied?: withAnimation { notice = L10n.Chat.dictationDenied }
			case .unavailable?: withAnimation { notice = L10n.Chat.dictationUnavailable }
			case nil: break
			}
		}
	}

	private func submit() {
		guard canSend else { return }
		let sent = composer.draft
		composer.draft.clear()
		notice = nil
		onSend(sent)
	}
}

/// A halo behind the dictate button that swells with the voice. It reads `level`
/// itself so the frequent level updates re-evaluate only this view, not the composer.
private struct DictationHalo: View {
	var dictation: SpeechDictation

	var body: some View {
		Circle()
			.fill(Theme.selection.opacity(0.25))
			.frame(width: 34, height: 34)
			.scaleEffect(1.25 + 0.5 * dictation.level)
			.animation(.easeOut(duration: 0.12), value: dictation.level)
			.allowsHitTesting(false)
	}
}

/// The skills the prompt references, each with a remove button.
private struct SkillStrip: View {
	var skills: [SkillReference]
	var onRemove: (String) -> Void

	var body: some View {
		ScrollView(.horizontal) {
			HStack(spacing: 8) {
				ForEach(skills) { skill in
					SkillChip(skill: skill) { onRemove(skill.id) }
				}
			}
			.padding(.horizontal, 16)
		}
		.scrollIndicators(.hidden)
	}
}

/// Thumbnails for pictures and name chips for files, each with a remove button.
private struct AttachmentStrip: View {
	var attachments: [PromptAttachment]
	var onRemove: (String) -> Void

	var body: some View {
		ScrollView(.horizontal) {
			HStack(spacing: 8) {
				ForEach(attachments) { attachment in
					ZStack(alignment: .topTrailing) {
						preview(attachment)
						Button { onRemove(attachment.id) } label: {
							Image(systemName: "xmark.circle.fill")
								.font(.system(size: 18))
								.symbolRenderingMode(.palette)
								.foregroundStyle(.white, .black.opacity(0.6))
						}
						.buttonStyle(.plain)
						.offset(x: 6, y: -6)
						.accessibilityLabel(L10n.Chat.removeAttachment(attachment.name))
					}
					.accessibilityElement(children: .contain)
					.accessibilityIdentifier("composer.attachment")
				}
			}
			.padding(.top, 6)
			.padding(.trailing, 6)
		}
		.scrollIndicators(.hidden)
	}

	private static let thumbnailCache: NSCache<NSString, UIImage> = {
		let cache = NSCache<NSString, UIImage>()
		cache.countLimit = 32
		return cache
	}()

	private static func thumbnail(for attachment: PromptAttachment) -> UIImage? {
		let key = attachment.id as NSString
		if let cached = thumbnailCache.object(forKey: key) { return cached }
		guard let image = UIImage(data: attachment.data) else { return nil }
		// Only the strip's size is ever shown: keep a small bitmap instead of the full photo in cache.
		let thumbnail = image.preparingThumbnail(of: CGSize(width: 168, height: 168)) ?? image
		thumbnailCache.setObject(thumbnail, forKey: key)
		return thumbnail
	}

	@ViewBuilder
	private func preview(_ attachment: PromptAttachment) -> some View {
		if attachment.kind == .image, let image = Self.thumbnail(for: attachment) {
			Image(uiImage: image)
				.resizable()
				.scaledToFill()
				.frame(width: 56, height: 56)
				.clipShape(.rect(cornerRadius: 12))
		} else {
			HStack(spacing: 6) {
				Image(systemName: "doc.fill").foregroundStyle(.secondary)
				Text(attachment.name).font(.caption).lineLimit(1)
			}
			.padding(.horizontal, 10)
			.frame(height: 56)
			.frame(maxWidth: 160)
			.background(Theme.card2, in: .rect(cornerRadius: 12))
		}
	}
}

enum ImageDownscaler {
	/// Re-encodes a picture as JPEG, shrinking it until it fits `maxBytes`.
	static func jpeg(from data: Data, maxBytes: Int) -> Data? {
		guard let image = UIImage(data: data) else { return nil }
		return jpeg(from: image, maxBytes: maxBytes)
	}

	static func jpeg(from source: UIImage, maxBytes: Int) -> Data? {
		var image = source
		var longest: CGFloat = 2048
		for _ in 0 ..< 6 {
			image = resized(image, longest: longest)
			for quality in [0.8, 0.6, 0.45] {
				if let encoded = image.jpegData(compressionQuality: quality), encoded.count <= maxBytes { return encoded }
			}
			longest *= 0.7
		}
		return nil
	}

	private static func resized(_ image: UIImage, longest: CGFloat) -> UIImage {
		let size = image.size
		let scale = min(1, longest / max(size.width, size.height))
		guard scale < 1 else { return image }
		let target = CGSize(width: (size.width * scale).rounded(), height: (size.height * scale).rounded())
		let format = UIGraphicsImageRendererFormat.default()
		format.scale = 1
		return UIGraphicsImageRenderer(size: target, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: target)) }
	}
}
