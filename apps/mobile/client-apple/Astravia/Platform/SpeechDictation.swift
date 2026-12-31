import AVFoundation
import Speech
import AstraviaKit

/// Tap-to-talk dictation for the composer: a tap starts a run, another stops
/// it, and in between `transcript` and `level` update live. A run also ends by
/// itself when the recognizer times out or fails, keeping what was heard.
/// Recognition runs on device when the language supports it.
@Observable
final class SpeechDictation {
	enum Failure: Equatable {
		case denied, unavailable
	}

	private(set) var listening = false
	private(set) var startedAt = Date.now
	/// Reset only when a run starts, so the words stay after it ends.
	private(set) var transcript = ""
	/// Input loudness, 0...1, for the button's halo.
	private(set) var level: Double = 0
	private(set) var failure: Failure?

	@ObservationIgnored private var engine: SpeechEngine?
	@ObservationIgnored private var recognizerDone = false
	@ObservationIgnored private var stopping = false
	/// Counts runs, so a late engine or result from an earlier run is told apart from this one.
	@ObservationIgnored private var run = 0

	func start() async {
		// Listening takes the audio session; a reply being read would talk over it.
		ReadAloud.shared.stop()
		startedAt = .now
		transcript = ""
		level = 0
		failure = nil
		recognizerDone = false
		listening = true
		run += 1
		let mine = run
		#if DEBUG
		if let script = Self.uiTestScript {
			await playScript(script, run: mine)
			return
		}
		#endif
		let authorized = await SpeechEngine.authorize()
		// Cancelled or restarted while the system asked: neither failure nor an audio session is ours to touch.
		guard run == mine, listening else { return }
		guard authorized else {
			failure = .denied
			listening = false
			return
		}
		let onResult: @Sendable (String?, Bool) -> Void = { [weak self] text, ended in
			Task { @MainActor in self?.receive(text, ended: ended, run: mine) }
		}
		let onLevel: @Sendable (Double) -> Void = { [weak self] level in
			Task { @MainActor in
				guard let self, self.run == mine, self.listening else { return }
				self.level = level
			}
		}
		do {
			// Activating the audio session blocks for a moment; off the main thread the UI keeps moving.
			let started = try await Task.detached { try SpeechEngine(onResult: onResult, onLevel: onLevel) }.value
			// Stopped (and maybe restarted) while it was starting: this engine is no longer wanted.
			guard listening, run == mine else { return started.cancel() }
			engine = started
		} catch {
			guard run == mine, listening else { return }
			failure = .unavailable
			listening = false
		}
	}

	/// Stops listening, waiting briefly for the recognizer's final words.
	@discardableResult
	func stop() async -> String {
		guard listening, !stopping else { return transcript }
		stopping = true
		defer { stopping = false }
		if let engine {
			engine.finish()
			for _ in 0 ..< 8 where !recognizerDone {
				try? await Task.sleep(for: .milliseconds(100))
			}
			engine.cancel()
		}
		engine = nil
		listening = false
		level = 0
		return transcript
	}

	/// Stops now without waiting for a final result. The transcript stays, since the field mirrors it.
	func cancel() {
		engine?.cancel()
		engine = nil
		listening = false
		level = 0
	}

	private func receive(_ text: String?, ended: Bool, run: Int) {
		// A late result from a run that is over must not touch the field.
		guard listening, run == self.run else { return }
		if let text { transcript = text }
		guard ended else { return }
		recognizerDone = true
		// Nobody tapped stop: the recognizer timed out or failed. Keep what was heard.
		if !stopping { cancel() }
	}

	#if DEBUG
	/// UI tests cannot speak; `-AstraviaUITestDictation <text>` plays that text back word by word.
	private static var uiTestScript: String? {
		let arguments = ProcessInfo.processInfo.arguments
		guard let index = arguments.firstIndex(of: "-AstraviaUITestDictation"), index + 1 < arguments.count else { return nil }
		return arguments[index + 1]
	}

	private func playScript(_ script: String, run mine: Int) async {
		for end in script.indices.dropFirst() + [script.endIndex] {
			try? await Task.sleep(for: .milliseconds(60))
			guard listening, run == mine else { return }
			transcript = String(script[..<end])
			level = Double.random(in: 0.3 ... 0.9)
		}
	}
	#endif
}

/// The audio side. Its callbacks run on audio and recognition threads, so it is
/// deliberately not main-actor isolated (a main-actor closure traps there).
private nonisolated final class SpeechEngine: @unchecked Sendable {
	private let audio = AVAudioEngine()
	private let request = SFSpeechAudioBufferRecognitionRequest()
	private var task: SFSpeechRecognitionTask?

	static func authorize() async -> Bool {
		let speech = await withCheckedContinuation { (continuation: CheckedContinuation<SFSpeechRecognizerAuthorizationStatus, Never>) in
			SFSpeechRecognizer.requestAuthorization { @Sendable status in continuation.resume(returning: status) }
		}
		guard speech == .authorized else { return false }
		return await AVAudioApplication.requestRecordPermission()
	}

	init(onResult: @escaping @Sendable (String?, Bool) -> Void, onLevel: @escaping @Sendable (Double) -> Void) throws {
		guard let recognizer = SFSpeechRecognizer(locale: Locale.current) ?? SFSpeechRecognizer(), recognizer.isAvailable else {
			throw SpeechUnavailable()
		}
		let session = AVAudioSession.sharedInstance()
		try session.setCategory(.record, mode: .measurement, options: .duckOthers)
		// Recording otherwise mutes the start cue's sound and vibration before they finish.
		try session.setAllowHapticsAndSystemSoundsDuringRecording(true)
		try session.setActive(true, options: .notifyOthersOnDeactivation)
		request.shouldReportPartialResults = true
		if recognizer.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
		let input = audio.inputNode
		let format = input.outputFormat(forBus: 0)
		let request = request
		input.installTap(onBus: 0, bufferSize: 1024, format: format) { @Sendable buffer, _ in
			request.append(buffer)
			onLevel(Self.loudness(buffer))
		}
		task = recognizer.recognitionTask(with: request) { @Sendable result, error in
			onResult(result?.bestTranscription.formattedString, error != nil || result?.isFinal == true)
		}
		audio.prepare()
		try audio.start()
	}

	/// Stop feeding audio; the recognizer delivers its final result shortly after.
	func finish() {
		audio.stop()
		audio.inputNode.removeTap(onBus: 0)
		request.endAudio()
	}

	func cancel() {
		if audio.isRunning { finish() }
		task?.cancel()
		task = nil
		try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
	}

	private static func loudness(_ buffer: AVAudioPCMBuffer) -> Double {
		guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
		var sum: Float = 0
		for index in 0 ..< Int(buffer.frameLength) { sum += samples[index] * samples[index] }
		let rms = (sum / Float(buffer.frameLength)).squareRoot()
		// Speech sits around -40...-10 dBFS; map that range onto 0...1.
		let decibels = 20 * log10(max(rms, 0.000_01))
		return Double(min(1, max(0, (decibels + 50) / 40)))
	}
}

private struct SpeechUnavailable: Error {}
