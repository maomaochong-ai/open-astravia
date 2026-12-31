import SwiftUI
import AstraviaKit

/// The root slot with no session in it: a blank page for starting one in a conversation or a project.
/// Until a desktop is paired it only shows how to pair.
struct NewSessionView: View {
	@Environment(AppModel.self) private var model
	@Environment(Router.self) private var router
	@Environment(\.horizontalSizeClass) private var horizontalSizeClass
	@Environment(\.slotWidth) private var slotWidth
	/// Where the session starts: a project, or a workspace's conversations.
	@State private var target: SessionTarget
	/// Empty keeps the desktop's default model and thinking level.
	@State private var modelChoice = ModelChoice()
	@State private var pickingModel = false
	@State private var pickingProject = false
	@State private var composer = ComposerController()
	@State private var pageWidth: CGFloat = 0
	@State private var keyboardUp = false

	init(target: SessionTarget = .mainConversation) {
		_target = State(initialValue: target)
	}

	private var offline: Bool { LinkIndicator(model.link) == .offline }
	private var isRegular: Bool { horizontalSizeClass == .regular }
	private var effectivePageWidth: CGFloat { slotWidth > 0 ? slotWidth : pageWidth }

	var body: some View {
		Group {
			if model.paired {
				welcome
			} else {
				UnpairedView()
					.opacity(model.ready ? 1 : 0)
			}
		}
		.background {
			WelcomeBackdrop(isRegular: isRegular, paused: keyboardUp)
				.ignoresSafeArea()
		}
		.onGeometryChange(for: CGFloat.self, of: \.size.width) { pageWidth = $0 }
		.navigationBarTitleDisplayMode(.inline)
		.toolbarBackground(.hidden, for: .navigationBar)
		.toolbar {
			if model.paired {
				ToolbarItem(placement: .topBarLeading) { DrawerButton() }
				// Where the chat keeps its model, so both pages switch it in the same place.
				ToolbarItem(placement: .topBarLeading) { modelMenu }
					.sharedBackgroundVisibility(.hidden)
			}
		}
		.onAppear {
			guard let start = router.failedStart else {
				modelChoice = model.lastModelChoice.available(in: model.newSessionModels)
				return
			}
			router.failedStart = nil
			composer.draft = start.draft
			target = start.target
			modelChoice = start.modelChoice
		}
		// A remembered model the desktop has since dropped falls back to its default.
		// A workspace the desktop has since dropped falls back to the main one.
		.onChange(of: model.spaces) {
			target = target.normalized(model.workspaces)
		}
		.onChange(of: model.newSessionModels) { _, options in
			modelChoice = modelChoice.available(in: options)
		}
		.task(id: model.online) {
			guard model.online else { return }
			async let projects: Void = model.refreshProjects()
			await model.loadNewSessionModels()
			await projects
		}
	}

	private var welcome: some View {
		VStack(alignment: .leading, spacing: 0) {
			if isRegular {
				Spacer(minLength: 28)
			} else {
				// A little below the bar; gives way when the keyboard leaves no room.
				Spacer(minLength: 0).frame(maxHeight: 48)
			}
			VStack(spacing: 0) {
				// Asleep only once the link has failed, not while the first connect is under way.
				BotAvatar(size: 40, asleep: offline, blinksOnAppear: 3)
					.padding(.bottom, 18)
				greeting
				locationMenu
					.padding(.top, isRegular ? 14 : 18)
			}
			.frame(maxWidth: .infinity)
			Spacer(minLength: 28)
		}
		.padding(.horizontal, isRegular ? 56 : 24)
		.padding(.top, 12)
		.padding(.bottom, 12)
		.frame(maxWidth: .infinity, alignment: .leading)
		.contentShape(Rectangle())
		.onTapGesture { dismissKeyboard() }
		.onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillShowNotification)) { notification in
			// Ignore iPad hardware-keyboard shortcut bars (~55pt) so tapping the field with
			// an external keyboard does not pause the backdrop.
			let height = (notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect)?.height ?? 0
			if height > 120, !keyboardUp { keyboardUp = true }
		}
		.onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillHideNotification)) { _ in
			if keyboardUp { keyboardUp = false }
		}
		// Until the desktop answers, the link pill stands where the composer goes: it spins
		// while connecting and, once the link has failed, offers a reconnect.
		.safeAreaInset(edge: .bottom, spacing: 0) {
			Group {
				if model.online {
					ChatInputBar(composer: composer, placeholder: L10n.Chat.composerPlaceholder, skillScope: target.projectCwd) { sent in
						send(sent)
					}
				} else {
					LinkPill()
						.frame(maxWidth: .infinity)
						.padding(.bottom, 8)
				}
			}
			.padding(.horizontal, isRegular ? 44 : 0)
			.animation(.snappy, value: model.online)
		}
	}

	/// Two large centered lines, the second lit in the backdrop's colours.
	private var greeting: some View {
		VStack(spacing: 2) {
			Text(L10n.NewSession.greeting)
				.foregroundStyle(Theme.ink)
			Text(L10n.NewSession.subtitle)
				.foregroundStyle(LinearGradient(colors: [Theme.greetingStart, Theme.greetingEnd], startPoint: .leading, endPoint: .trailing))
		}
		.font(.system(size: 34, weight: .semibold))
		.multilineTextAlignment(.center)
		.accessibilityElement(children: .combine)
		.accessibilityAddTraits(.isHeader)
	}

	private var modelMenu: some View {
		let options = model.newSessionModels
		let name = options.first { $0.key == modelChoice.modelKey }?.name ?? L10n.NewSession.defaultModel
		let text = modelChoice.thinkingLevel.map { "\(name) · \(L10n.Chat.level($0))" } ?? name
		return Button { pickingModel = true } label: {
			ModelTitle(title: L10n.NewSession.title, detail: text, online: model.online, picks: !options.isEmpty, detailColor: Theme.ink2)
				// A toolbar item only gets its ideal width; cap at 420pt so sidebar expand keeps this width constant.
				.frame(width: CGFloat(AdaptiveLayout.toolbarTitleWidth(pageWidth: effectivePageWidth, hasDrawerButton: true, trailingSlots: 0)), alignment: .leading)
		}
		.buttonStyle(.plain)
		// A kept list can still be browsed offline; the sheet waits for one that is on its way.
		.disabled(!model.online && options.isEmpty)
		.accessibilityLabel(L10n.Chat.model)
		.accessibilityValue(text)
		.accessibilityIdentifier("newSession.model")
		.sheet(isPresented: $pickingModel) {
			ModelSheet(options: options, choice: modelChoice, offersDefault: true) { modelChoice = $0 }
		}
	}

	private var locationMenu: some View {
		let name = targetName
		return Group {
			if isRegular {
				Button { pickingProject = true } label: {
					MenuChip(symbol: target.projectCwd == nil ? "bubble.left" : "folder", text: name)
						.foregroundStyle(Theme.dim)
						.padding(.horizontal, 12)
						.padding(.vertical, 6)
						.contentShape(.rect)
				}
				.buttonStyle(.plain)
			} else {
				Button { pickingProject = true } label: {
					MenuChip(symbol: target.projectCwd == nil ? "bubble.left" : "folder", text: name)
				}
				.buttonStyle(.glass)
			}
		}
		.accessibilityLabel(L10n.NewSession.location)
		.accessibilityValue(name)
		.accessibilityIdentifier("newSession.location")
		.sheet(isPresented: $pickingProject) {
			ProjectSheet(selection: target.scope) { scope in
				target = SessionTarget(scope)
			}
		}
	}

	/// A project's name, or the conversations, with their workspace once there are several.
	private var targetName: String {
		switch target {
		case let .project(cwd): projectName(cwd)
		case let .conversation(spaceId):
			model.workspaces.hasCustom ? L10n.Space.conversations(in: model.workspaces.workspace(spaceId)) : L10n.Home.conversation
		}
	}

	private func projectName(_ cwd: String) -> String {
		model.projects.first { $0.cwd == cwd }?.name
			?? model.sessions.first { $0.projectCwd == cwd }?.projectName
			?? URL(fileURLWithPath: cwd).lastPathComponent
	}

	/// Opens the chat at once; the desktop creates the session behind it.
	private func send(_ sent: PromptDraft) {
		let start = NewSessionStart(draft: sent, target: target, modelChoice: modelChoice)
		var localId = ""
		guard let id = model.startSession(
			sent.promptText,
			target: target,
			modelKey: modelChoice.modelKey,
			thinkingLevel: modelChoice.thinkingLevel,
			attachments: sent.attachments,
			onFailure: { [router] in router.returnToNewSession(start, from: localId) }
		) else { return }
		localId = id
		router.show(id)
	}
}

/// New Session's choices, kept to put back if starting the session fails.
struct NewSessionStart {
	var draft: PromptDraft
	var target: SessionTarget
	var modelChoice: ModelChoice
}

/// A picker's label on New Session: icon, current choice, chevron.
private struct MenuChip: View {
	var symbol: String
	var text: String

	var body: some View {
		HStack(spacing: 5) {
			Image(systemName: symbol)
			Text(text).lineLimit(1)
			Image(systemName: "chevron.up.chevron.down").font(.caption2.weight(.semibold))
		}
		.font(.subheadline.weight(.medium))
		.padding(.horizontal, 2)
	}
}

/// astravia.dev's sky over `Theme.page`: `WelcomeSky`'s dithered night or day, fading out into
/// the plain page above the composer, with square snow falling through it. On iPhone it holds
/// whole behind the greeting; on iPad, where the greeting sits mid-page, it ends above it.
/// The snow rests for Reduce Motion, the keyboard, or the background.
private struct WelcomeBackdrop: View {
	@Environment(\.colorScheme) private var colorScheme
	@Environment(\.accessibilityReduceMotion) private var reduceMotion
	@Environment(\.scenePhase) private var scenePhase
	var isRegular: Bool
	var paused: Bool
	@State private var lit = false

	var body: some View {
		GeometryReader { proxy in
			let size = proxy.size
			let dark = colorScheme == .dark
			let grain = CGFloat(WelcomeSky.grain)
			// Whole cells only, so every painted pixel stays square.
			let columns = Int((size.width / grain).rounded(.up))
			let rows = Int(min(size.height * (isRegular ? 0.36 : 0.62), isRegular ? 420 : 560) / grain)
			let sky = CGSize(width: CGFloat(columns) * grain, height: CGFloat(rows) * grain)

			ZStack(alignment: .top) {
				Theme.page

				if let image = WelcomeSkyCache.image(columns: columns, rows: rows, dark: dark, solid: isRegular ? 0.2 : 0.4) {
					ZStack {
						Image(decorative: image, scale: 1)
							.resizable()
							.interpolation(.none)
						PixelSnowLayer(size: sky, dark: dark, paused: reduceMotion || paused || scenePhase != .active)
					}
					.frame(width: sky.width, height: sky.height)
					.frame(width: size.width, alignment: .leading)
					.opacity(lit ? 1 : 0)
					.animation(.easeOut(duration: 0.8), value: lit)
				}
			}
		}
		.allowsHitTesting(false)
		.accessibilityHidden(true)
		// On a cold start the main thread is busy for a while after the first frame (loading the
		// pairing, warming the keyboard); an animation begun then plays out unseen and the light
		// just pops in. Wait for the frames to flow before lighting up.
		.task {
			if !reduceMotion { await Self.steadyFrames() }
			var transaction = Transaction()
			transaction.disablesAnimations = reduceMotion
			withTransaction(transaction) { lit = true }
		}
	}

	/// Returns once a few short sleeps in a row come back on time, or after two seconds at most.
	private static func steadyFrames() async {
		let clock = ContinuousClock()
		let deadline = clock.now + .seconds(2)
		var onTime = 0
		while onTime < 3, clock.now < deadline {
			let start = clock.now
			try? await Task.sleep(for: .milliseconds(16))
			onTime = clock.now - start < .milliseconds(40) ? onTime + 1 : 0
		}
	}
}

/// Keeps the drawn sky, so typing, focus and the snow never paint it again.
private enum WelcomeSkyCache {
	private struct Key: Hashable {
		let columns: Int
		let rows: Int
		let dark: Bool
		let solid: Double
	}

	private static var cache: [Key: CGImage] = [:]

	static func image(columns: Int, rows: Int, dark: Bool, solid: Double) -> CGImage? {
		guard columns > 0, rows > 0 else { return nil }
		let key = Key(columns: columns, rows: rows, dark: dark, solid: solid)
		if let kept = cache[key] { return kept }
		let pixels = WelcomeSky.pixels(columns: columns, rows: rows, dark: dark, solid: solid)
		guard let provider = CGDataProvider(data: Data(pixels) as CFData),
		      let space = CGColorSpace(name: CGColorSpace.sRGB),
		      let image = CGImage(
		      	width: columns, height: rows, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: columns * 4,
		      	space: space, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue),
		      	provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent
		      )
		else { return nil }
		// Rotations and Split View resizes would otherwise pile up.
		if cache.count >= 8 { cache.removeAll(keepingCapacity: true) }
		cache[key] = image
		return image
	}
}

/// astravia.dev's `PixelSnow`: white squares on the sky's own grain, swaying a little as they
/// fall and gone by the time the sky is. Capped at 24fps.
private struct PixelSnowLayer: View {
	private struct Flake {
		let x: Double
		let y: Double
		let side: Double
		let speed: Double
		let phase: Double
		let alpha: Double
	}

	var size: CGSize
	var dark: Bool
	var paused: Bool

	var body: some View {
		let flakes = Self.flakes(in: size)
		let grain = Double(WelcomeSky.grain)
		TimelineView(.animation(minimumInterval: 1.0 / 24.0, paused: paused)) { timeline in
			let elapsed = timeline.date.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 3600)
			Canvas { context, canvas in
				let height = Double(canvas.height)
				for flake in flakes {
					let y = (flake.y + flake.speed * elapsed).truncatingRemainder(dividingBy: height + flake.side) - flake.side
					let x = flake.x + 6 * sin(elapsed / 1.8 + flake.phase)
					let opacity = flake.alpha * min(1, max(0, (1 - y / height) / 0.45)) * (dark ? 1 : 0.9)
					guard opacity > 0.02 else { continue }
					let square = CGRect(x: (x / grain).rounded() * grain, y: (y / grain).rounded() * grain, width: flake.side, height: flake.side)
					context.fill(Path(square), with: .color(.white.opacity(opacity)))
				}
			}
		}
	}

	/// The same flakes every time: the site's Park-Miller generator and seed. Kept between
	/// body updates so keyboard and light changes do not regenerate them.
	private static var cachedFlakes: (size: CGSize, flakes: [Flake])?

	private static func flakes(in size: CGSize) -> [Flake] {
		if let cachedFlakes, cachedFlakes.size == size { return cachedFlakes.flakes }
		var seed = 7
		func random() -> Double {
			seed = (seed * 16807) % 2_147_483_647
			return Double(seed) / 2_147_483_647
		}
		let flakes = (0 ..< min(60, Int(size.width * size.height / 5000))).map { _ in
			Flake(
				x: random() * size.width,
				y: random() * size.height,
				side: random() < 0.15 ? 6 : 3,
				speed: 10 + 18 * random(),
				phase: 2 * .pi * random(),
				alpha: 0.5 + 0.5 * random()
			)
		}
		cachedFlakes = (size, flakes)
		return flakes
	}
}
