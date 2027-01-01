import Foundation
import Observation
import os

private let log = Logger(subsystem: "com.astravia.mobile", category: "app")

public struct Preferences: Equatable, Codable, Sendable {
	public var liveThinking: Bool
	public var haptics: Bool

	public static let defaults = Preferences(liveThinking: true, haptics: true)

	static func decode(_ raw: String?) -> Preferences {
		guard let raw, let value = try? JSONValue.parse(raw), value.isObject else { return .defaults }
		return Preferences(
			liveThinking: value["liveThinking"]?.boolValue != false,
			haptics: value["haptics"]?.boolValue != false
		)
	}
}

/// What the app needs from the device; tests swap in memory stores and fake transports.
public struct AppPlatform {
	public var settings: KeyValueStore
	public var secrets: KeyValueStore
	public var cache: SessionCache
	public var createTransport: TransportFactory
	public var deviceName: String
	public var onTurnStart: (() -> Void)?
	public var onTurnEnd: (() -> Void)?
	public var signals: SessionSignals?
	public var configureManager: ((inout ChannelManagerOptions) -> Void)?
	public var configurePairing: ((inout PairingFlowOptions) -> Void)?
	public var inviteLookup = InviteCodeLookup()
	/// Where the plugin view files fetched from the desktop are kept, so a launch need not fetch them
	/// again. The system may clear it. Nil keeps them in the temporary directory.
	public var pluginAssetsDirectory: URL?

	public init(settings: KeyValueStore, secrets: KeyValueStore, cache: SessionCache, createTransport: @escaping TransportFactory, deviceName: String, onTurnEnd: (() -> Void)? = nil) {
		self.settings = settings
		self.secrets = secrets
		self.cache = cache
		self.createTransport = createTransport
		self.deviceName = deviceName
		self.onTurnEnd = onTurnEnd
	}

	public static func memory(createTransport: @escaping TransportFactory, deviceName: String = "Phone") -> AppPlatform {
		AppPlatform(settings: MemoryKeyValueStore(), secrets: MemoryKeyValueStore(), cache: MemorySessionCache(), createTransport: createTransport, deviceName: deviceName)
	}
}

/// Per-session observable container so streaming events in a background session
/// never invalidate the view currently displaying another session.
@Observable
public final class TranscriptBox {
	public internal(set) var state: TranscriptState
	/// Incremented whenever a full history snapshot (cache or desktop) replaces items.
	public internal(set) var historyGeneration = 0

	init(_ state: TranscriptState = .empty) {
		self.state = state
	}
}

/// One paired desktop's live connection, kept up whether or not that desktop is on screen.
@MainActor
private final class DesktopRuntime {
	let key: String
	var record: DesktopRecord
	var manager: ChannelManager?
	var link: LinkSnapshot = .offline
	var sessions: [RemoteSessionSummary] = []
	var sessionsLoaded = false
	var pendingQuestions: [String: RemoteQuestionRequest] = [:]
	var p2pTarget: String?
	var unsubscribe: [() -> Void] = []
	var watch = SessionWatch()

	init(key: String, record: DesktopRecord) {
		self.key = key
		self.record = record
	}

	func stop() {
		for off in unsubscribe { off() }
		unsubscribe.removeAll()
		manager?.stop()
		manager = nil
	}
}

/// The phone's whole state and every user action (port of the zustand `app-store.ts`).
@Observable
public final class AppModel {
	static let preferencesKey = "astravia.preferences"
	static let deviceIdKey = "astravia.device.id"
	static let projectsKeyPrefix = "astravia.projects."
	static let spacesKeyPrefix = "astravia.spaces."
	static let modelsKeyPrefix = "astravia.models."
	/// Which version of each recent chat the phone holds, see `syncRecent`.
	static let syncedKeyPrefix = "astravia.synced."
	static let lastModelKeyPrefix = "astravia.lastModel."
	static let favoriteModelsKey = "astravia.favoriteModels"

	public private(set) var ready = false
	public private(set) var paired = false
	public private(set) var desktop: StoredDesktop?
	/// Every paired desktop, in the order pairing added them; taps switch the active one.
	public private(set) var pairedDesktops: [StoredDesktop] = []
	/// The live link of every paired desktop, including the ones behind the active one.
	public private(set) var desktopLinks: [String: LinkSnapshot] = [:]
	/// The pair whose state the UI shows, and whose link drives foreground-only features such as P2P.
	public private(set) var desktopKey: String?
	/// The same signaling target used by the current link, cleared when it detaches.
	/// A view must not reread Keychain to locate an already authenticated session.
	public private(set) var remoteDesktopTarget: String?
	public private(set) var link: LinkSnapshot = .offline
	public private(set) var sessions: [RemoteSessionSummary] = [] {
		didSet {
			if let key = desktopKey, let runtime = runtimes[key] {
				runtime.sessions = sessions
			}
			sessionsChanged(from: oldValue)
		}
	}
	public private(set) var sessionsLoaded = false {
		didSet { if let key = desktopKey, let runtime = runtimes[key] { runtime.sessionsLoaded = sessionsLoaded } }
	}
	/// The desktop's project list, the conversation bucket first. Kept across
	/// launches so filtering by kind works before the link comes up.
	public private(set) var projects: [RemoteProjectSummary] = []
	/// The desktop's custom workspaces, kept with `projects`; empty from a desktop without any.
	public private(set) var spaces: [RemoteSpace] = []
	/// Models each opened session may switch to, fetched on demand.
	public private(set) var models: [String: [RemoteModelOption]] = [:]
	/// Models a new session may start with, kept across launches; see `loadNewSessionModels`.
	public private(set) var newSessionModels: [RemoteModelOption] = []
	/// The model and level last used on this desktop, to start or switch a session;
	/// New Session starts on it. Kept across launches.
	public private(set) var lastModelChoice = ModelChoice()
	/// User-starred model keys (`provider/modelId`), kept across launches.
	public private(set) var favoriteModelKeys: Set<String> = []
	/// Skills the composer may reference, per project; "" holds the global ones.
	/// In memory only: `loadSkills` refreshes a list each time the picker opens.
	public private(set) var skillCatalogs: [String: SkillCatalog] = [:]
	public private(set) var transcripts: [String: TranscriptState] = [:]
	/// Sessions opened by `startSession`: the local id the chat opened on → the desktop's id.
	public private(set) var startedSessions: [String: String] = [:]
	public private(set) var startingSessions: Set<String> = []
	/// Chats whose last attempt at an older page failed; the chat offers to try again.
	public private(set) var olderFailed: Set<String> = []
	/// Chats that could not be loaded after several tries; the chat offers to try again.
	public private(set) var loadFailed: Set<String> = []
	public private(set) var preferences: Preferences = .defaults
	public private(set) var pairing: PairingPhase = .idle
	public var lastError: String?
	/// What the desktop said about its screen while the remote desktop page is open; nil
	/// otherwise (ADR-0140).
	public private(set) var screen: RemoteScreenStatus?
	/// The desktop's pointer shape while the remote desktop is open; nil until it says, or
	/// from a desktop that cannot (the phone then draws a plain arrow).
	public private(set) var screenCursor: RemoteScreenCursor?
	/// The tools whose calls a plugin draws in a web view, and the host page's version (ADR-0173).
	/// Empty until the desktop that declares `pluginViews` has answered.
	public private(set) var pluginViews: RemotePluginViews = .empty
	/// The swarm each opened session runs, from a desktop that declares `swarm`; absent when there is none.
	public private(set) var swarms: [String: SwarmView] = [:]
	/// What the plugin view web views are served from; replaced with each desktop.
	@ObservationIgnored public private(set) var pluginAssets: PluginAssetCache

	@ObservationIgnored private let platform: AppPlatform
	@ObservationIgnored private let pairingStore: PairingStore
	@ObservationIgnored private var identity: LinkIdentity!
	@ObservationIgnored private var runtimes: [String: DesktopRuntime] = [:]
	@ObservationIgnored private var flow: PairingFlow?

	private var activeRuntime: DesktopRuntime? { desktopKey.flatMap { runtimes[$0] } }
	private var manager: ChannelManager? { activeRuntime?.manager }
	@ObservationIgnored private var transcriptBoxes: [String: TranscriptBox] = [:]
	@ObservationIgnored private var transcriptSave: [String: Task<Void, Never>] = [:]
	@ObservationIgnored private var active = true
	/// The remote desktop page is open; the desktop captures only while it is and the app is in front.
	@ObservationIgnored private var screenOpen = false
	@ObservationIgnored private var newSessionModelsLoad: Task<Void, Never>?
	/// Sessions `startSession` just sent their first prompt to; see `openSession`.
	@ObservationIgnored private var freshSessions: Set<String> = []
	/// Sessions whose last load did not go through; the chat on screen loads again once the link is back.
	@ObservationIgnored private var unsettled: Set<String> = []
	@ObservationIgnored private var followers: [UUID: (sessionId: String, signal: AsyncStream<Void>.Continuation)] = [:]
	@ObservationIgnored private var openingSessions = 0
	@ObservationIgnored private var syncingRecent = false
	@ObservationIgnored private var missedEndCheck: Task<Void, Never>?
	@ObservationIgnored private var olderLoading: Set<String> = []
	@ObservationIgnored private let fileCache = FileContentCache()
	@ObservationIgnored private var watch = SessionWatch()
	/// Sessions whose latest user message has no reply yet; the first output buzzes once.
	@ObservationIgnored private var awaitingOutput: Set<String> = []
	/// Sessions opened this run, whose swarm is asked again when the link comes back:
	/// the desktop stops pushing swarms to a phone that went offline.
	@ObservationIgnored private var swarmWatched: Set<String> = []

	public init(platform: AppPlatform) {
		self.platform = platform
		pairingStore = PairingStore(settings: platform.settings, secrets: platform.secrets)
		pluginAssets = PluginAssetCache(directory: Self.pluginAssetsDirectory(platform, desktopKey: nil), fetch: { _ in throw PluginViewError.offline })
	}

	public var online: Bool { link.isUsable }

	public var workspaces: Workspaces { Workspaces(spaces) }

	public var conversationCwd: String? { projects.first(where: \.isConversation)?.cwd }

	public func count(_ group: SessionStatusGroup) -> Int {
		sessions.count { SessionStatusGroup($0.status) == group }
	}

	public func transcript(_ sessionId: String) -> TranscriptState { transcripts[sessionId] ?? .empty }

	/// Observable container scoped to a single session; reading `.state` does not subscribe to
	/// updates in other sessions.
	public func transcriptBox(_ sessionId: String) -> TranscriptBox {
		if let existing = transcriptBoxes[sessionId] { return existing }
		let box = TranscriptBox(_transcripts[sessionId] ?? .empty)
		transcriptBoxes[sessionId] = box
		return box
	}

	private func setTranscript(_ sessionId: String, _ next: TranscriptState, historyLoaded: Bool = false) {
		let previous = _transcripts[sessionId]
		if previous != next {
			transcripts[sessionId] = next
		}
		if let box = transcriptBoxes[sessionId] {
			if box.state != next { box.state = next }
			if historyLoaded { box.historyGeneration += 1 }
		} else if historyLoaded {
			let box = TranscriptBox(next)
			box.historyGeneration = 1
			transcriptBoxes[sessionId] = box
		}
	}

	private func removeTranscript(_ sessionId: String) {
		transcripts[sessionId] = nil
		if let box = transcriptBoxes.removeValue(forKey: sessionId) {
			box.state = .empty
		}
	}

	private func resetAllTranscripts() {
		transcripts = [:]
		for box in transcriptBoxes.values {
			box.state = .empty
		}
		transcriptBoxes.removeAll()
	}

	public func session(_ sessionId: String) -> RemoteSessionSummary? { sessions.first { $0.id == sessionId } }

	/// Whether the connected desktop serves `panel`; false until its status arrives.
	public func isAvailable(_ panel: SessionPanel) -> Bool { panel.isAvailable(on: link.desktop) }

	// MARK: Lifecycle

	public func start() {
		guard !ready else { return }
		pairingStore.load()
		identity = LinkIdentity(identity: pairingStore.getIdentity(), deviceId: loadDeviceId(), deviceName: platform.deviceName)
		preferences = Preferences.decode(platform.settings.get(Self.preferencesKey))
		if let raw = platform.settings.get(Self.favoriteModelsKey),
		   let data = raw.data(using: .utf8),
		   let keys = try? JSONDecoder().decode([String].self, from: data)
		{
			favoriteModelKeys = Set(keys)
		}
		pairedDesktops = pairingStore.desktops
		let records = pairingStore.allRecords()
		for record in records {
			let runtime = ensureRuntime(record)
			desktopLinks[runtime.key] = runtime.link
		}
		if let current = pairingStore.getCurrent() ?? records.first {
			activate(current)
		}
		ready = true
	}

	/// Scene became active or inactive.
	public func setActive(_ value: Bool) {
		let wasActive = active
		active = value
		for (key, runtime) in runtimes {
			runtime.manager?.setForeground(value && key == desktopKey)
			if value, !wasActive { runtime.manager?.refresh() }
		}
		if screenOpen, value != wasActive { syncScreen() }
		if value != wasActive { platform.signals?.show(liveDigest, active: value) }
	}

	/// Woken in the background: reconnects every paired desktop, fetches each list and
	/// returns once they are in or when `timeoutMs` runs out. What changed raises alerts.
	public func refreshInBackground(timeoutMs: Double = 20_000) async {
		let deadline = WallClock.nowMs() + timeoutMs
		let all = Array(runtimes.values)
		for runtime in all { runtime.manager?.refresh() }
		var refreshed = Set<String>()
		while WallClock.nowMs() < deadline, !Task.isCancelled, refreshed.count < all.count {
			for runtime in all where runtime.link.isUsable && !refreshed.contains(runtime.key) {
				refreshed.insert(runtime.key)
				if runtime.key == desktopKey {
					await refreshSessions()
					checkMissedEnds()
				} else {
					await refreshRuntimeSessions(runtime)
				}
			}
			if refreshed.count >= all.count { break }
			try? await Task.sleep(nanoseconds: 200_000_000)
		}
		// iOS suspends the app once this returns; the chats its notifications open are saved first.
		while syncingRecent, WallClock.nowMs() < deadline, !Task.isCancelled {
			try? await Task.sleep(nanoseconds: 100_000_000)
		}
	}

	/// Answers a question from the Live Activity, which may have woken the app in
	/// the background. False when it did not reach the desktop.
	public func answer(_ sessionId: String, requestId: String, question: String, choice: String, timeoutMs: Double = 20_000) async -> Bool {
		start()
		guard await reconnect(timeoutMs: timeoutMs) else { return false }
		return await respond(sessionId, requestId: requestId, answers: [RemoteQuestionAnswer(question: question, answers: [choice])])
	}

	/// Brings the link up if it is down and waits for it, without treating the app as in front.
	private func reconnect(timeoutMs: Double) async -> Bool {
		guard let manager else { return false }
		manager.refresh()
		defer { manager.setForeground(active) }
		let deadline = WallClock.nowMs() + timeoutMs
		while !online, WallClock.nowMs() < deadline {
			try? await Task.sleep(nanoseconds: 200_000_000)
		}
		return online
	}

	private var liveDigest: LiveDigest {
		watch.digest(sessions, conversationCwd: conversationCwd) { [transcripts] sessionId in transcripts[sessionId]?.pendingQuestion }
	}

	private func loadDeviceId() -> String {
		if let existing = platform.settings.get(Self.deviceIdKey) { return existing }
		let created = "mobile-\(RemoteCrypto.randomToken(bytes: 8))"
		platform.settings.set(Self.deviceIdKey, created)
		return created
	}

	// MARK: Pairing

	/// Pairs with what a QR code or link holds: a whole pairing link, or just a connection
	/// code and password (ADR-0138), which is then looked up on the relay.
	public func pairWithCode(_ text: String) async -> Bool {
		if let qr = InviteCode.parseQR(text) {
			return await pairWithInvite(code: qr.code, password: qr.password, relayBaseUrl: qr.relayBaseUrl)
		}
		let flow = startFlow()
		guard let record = await flow.pairWithCode(text) else { return false }
		return finishPairing(record)
	}

	/// Pairs with the desktop whose invite waits on the relay under a connection code
	/// (ADR-0136); from there it is the same as scanning its QR code. `relayBaseUrl` is
	/// what was typed for a desktop on its own relay, nil for the default one.
	public func pairWithInvite(code: String, password: String, relayBaseUrl: String? = nil) async -> Bool {
		let flow = startFlow()
		pairing = .connecting(via: .relay)
		let found = await platform.inviteLookup.lookup(code: code, password: password, relayBaseUrls: InviteCode.relayBaseUrls(typed: relayBaseUrl))
		// Cancelled, or another pairing started, while the relay was asked.
		guard self.flow === flow else { return false }
		let uri: String
		switch found {
		case let .found(link): uri = link
		case .notFound: pairing = .failed(.inviteNotFound); return false
		case .wrongPassword: pairing = .failed(.inviteWrongPassword); return false
		case .unreachable: pairing = .failed(.inviteUnreachable); return false
		}
		guard let record = await flow.pairWithCode(uri) else { return false }
		return finishPairing(record)
	}

	public func pairManually(_ endpoint: String) async -> Bool {
		let flow = startFlow()
		guard let record = await flow.pairManually(endpoint) else { return false }
		return finishPairing(record)
	}

	public func cancelPairing() {
		flow?.cancel()
		flow = nil
		pairing = .idle
	}

	public func unpair() {
		unpair(desktopKey)
	}

	/// Forgets one computer and keeps the other paired computers connected.
	public func unpair(_ key: String?) {
		guard let key else { return }
		let wasActive = desktopKey == key
		stopRuntime(key)
		pairingStore.revoke(key)
		pairedDesktops = pairingStore.desktops
		platform.cache.clearDesktop(key)
		platform.settings.remove(Self.projectsKeyPrefix + key)
		platform.settings.remove(Self.spacesKeyPrefix + key)
		platform.settings.remove(Self.modelsKeyPrefix + key)
		platform.settings.remove(Self.lastModelKeyPrefix + key)
		platform.settings.remove(Self.syncedKeyPrefix + key)
		if wasActive {
			if let next = pairingStore.getCurrent() ?? pairingStore.allRecords().first {
				activate(next)
			} else {
				clearActiveState()
			}
		}
	}

	private func clearActiveState() {
		desktopKey = nil
		paired = false
		desktop = nil
		unsettled = []
		loadFailed = []
		olderFailed = []
		sessions = []
		sessionsLoaded = false
		projects = []
		spaces = []
		models = [:]
		newSessionModels = []
		skillCatalogs = [:]
		lastModelChoice = ModelChoice()
		resetAllTranscripts()
		fileCache.removeAll()
		pluginViews = .empty
		swarms = [:]
		swarmWatched = []
		freshSessions = []
		startedSessions = [:]
		awaitingOutput.removeAll()
		screen = nil
		screenCursor = nil
		remoteDesktopTarget = nil
		let assets = pluginAssets
		Task { await assets.removeAll() }
		link = .offline
	}


	private func startFlow() -> PairingFlow {
		flow?.cancel()
		var options = PairingFlowOptions(link: identity, createTransport: platform.createTransport) { [weak self] phase in
			self?.pairing = phase
		}
		platform.configurePairing?(&options)
		let flow = PairingFlow(options: options)
		self.flow = flow
		return flow
	}

	private func finishPairing(_ record: DesktopRecord) -> Bool {
		pairingStore.save(record)
		pairedDesktops = pairingStore.desktops
		let key = record.desktopIdentityKey
		if let existing = runtimes[key] {
			startRuntime(existing, record: record)
		} else {
			ensureRuntime(record)
		}
		activate(record)
		pairing = .idle
		return true
	}

	/// Switches which paired desktop the app shows; every other desktop stays connected.
	public func switchDesktop(to key: String) {
		guard key != desktopKey, let record = pairingStore.get(key), runtimes[key] != nil else { return }
		activate(record)
	}

	// MARK: Link

	public func refreshLink() {
		for runtime in runtimes.values { runtime.manager?.refresh() }
	}

	/// The phone moved to another network: the link follows at once instead of waiting for a
	/// keepalive to find the old sockets dead.
	public func networkChanged() {
		for runtime in runtimes.values { runtime.manager?.networkChanged() }
	}

	@discardableResult
	private func ensureRuntime(_ record: DesktopRecord) -> DesktopRuntime {
		let key = record.desktopIdentityKey
		if let existing = runtimes[key] { return existing }
		let runtime = DesktopRuntime(key: key, record: record)
		runtimes[key] = runtime
		desktopLinks[key] = .offline
		startRuntime(runtime, record: record)
		return runtime
	}

	/// Makes `record` the one on screen and starts its background link if needed.
	private func activate(_ record: DesktopRecord) {
		let key = record.desktopIdentityKey
		let runtime = runtimes[key] ?? ensureRuntime(record)
		if let previous = desktopKey, previous != key {
			runtimes[previous]?.manager?.setForeground(false)
			screenOpen = false
			screen = nil
			screenCursor = nil
		}
		desktopKey = key
		pairingStore.setCurrent(key)
		pairedDesktops = pairingStore.desktops
		paired = true
		desktop = record.stored
		let cached = platform.cache.loadSessions(key)
		sessions = runtime.sessionsLoaded ? runtime.sessions : cached
		sessionsLoaded = runtime.sessionsLoaded || !cached.isEmpty
		projects = loadProjects(key)
		spaces = loadSpaces(key)
		models = [:]
		newSessionModels = cachedNewSessionModels(key)
		skillCatalogs = [:]
		lastModelChoice = platform.settings.get(Self.lastModelKeyPrefix + key)
			.flatMap { try? JSONDecoder().decode(ModelChoice.self, from: Data($0.utf8)) } ?? ModelChoice()
		unsettled = []
		loadFailed = []
		olderFailed = []
		startedSessions = [:]
		startingSessions = []
		awaitingOutput.removeAll()
		resetAllTranscripts()
		swarms = [:]
		swarmWatched = []
		freshSessions = []
		fileCache.removeAll()
		resetPluginViews(for: key)
		link = runtime.link
		remoteDesktopTarget = runtime.p2pTarget
		runtime.manager?.setForeground(active)
		if active { runtime.manager?.refresh() }
		if runtime.link.isUsable {
			Task { await refreshSessions() }
			if canShowPluginViews { Task { await refreshPluginViews() } }
		}
	}

	/// Rebuilds one desktop's link, leaving every other desktop and all cached state alone.
	private func startRuntime(_ runtime: DesktopRuntime, record: DesktopRecord) {
		for off in runtime.unsubscribe { off() }
		runtime.unsubscribe.removeAll()
		runtime.manager?.stop()
		runtime.manager = nil
		runtime.record = record
		runtime.link = .offline
		let key = runtime.key
		desktopLinks[key] = .offline
		var options = ChannelManagerOptions(desktop: record, link: identity, createTransport: platform.createTransport)
		options.onSequence = { [weak self] sequence in
			self?.pairingStore.update(key) {
				$0.lastEventSequence = sequence
				$0.lastSeenAt = WallClock.nowMs()
			}
		}
		options.onLanEndpoints = { [weak self] endpoints in
			self?.pairingStore.update(key) { $0.lanEndpoints = endpoints }
		}
		platform.configureManager?(&options)
		runtime.p2pTarget = options.p2pTarget
		let manager = ChannelManager(options: options)
		runtime.manager = manager
		runtime.unsubscribe.append(manager.subscribe { [weak self, weak runtime] next in
			guard let self, let runtime, self.runtimes[key] === runtime else { return }
			let wasOnline = runtime.link.isUsable
			runtime.link = next
			self.desktopLinks[key] = next
			if key == self.desktopKey {
				self.applyActiveLink(next, wasOnline: wasOnline)
			} else if !wasOnline, next.isUsable {
				Task { await self.refreshRuntimeSessions(runtime) }
			}
		})
		runtime.unsubscribe.append(manager.onEvent { [weak self, weak runtime] event in
			guard let self, let runtime, self.runtimes[key] === runtime else { return }
			if key == self.desktopKey {
				self.handleEvent(event)
			} else {
				self.handleBackgroundEvent(event, runtime: runtime)
			}
		})
		manager.setForeground(active && key == desktopKey)
		manager.start()
		if key == desktopKey {
			link = runtime.link
			remoteDesktopTarget = runtime.p2pTarget
		}
	}

	private func applyActiveLink(_ next: LinkSnapshot, wasOnline: Bool) {
		let couldShowViews = canShowPluginViews
		let couldWatchSwarms = canWatchSwarms
		link = next
		remoteDesktopTarget = activeRuntime?.p2pTarget
		if !wasOnline, next.isUsable {
			olderFailed = []
			// The desktop keeps no events for a phone that is away for more than a few seconds, and
			// does not say so: a turn that ended meanwhile would look like it runs forever.
			let running = Set(_transcripts.filter { $0.value.sessionState.status.isActive }.keys)
			distrust(running)
			reload { unsettled.contains($0) || running.contains($0) }
			Task { await refreshSessions() }
		}
		// The desktop's capabilities arrive after the link is up, so this is also where a phone first learns it may ask.
		if !couldShowViews, canShowPluginViews { Task { await refreshPluginViews() } }
		if !couldWatchSwarms, canWatchSwarms {
			for sessionId in swarmWatched { Task { await refreshSwarm(sessionId) } }
		}
	}

	private func followRelay(_ relay: String?, for runtime: DesktopRuntime? = nil) {
		guard let relay, let runtime = runtime ?? activeRuntime, runtime.record.relayBaseUrl != relay else { return }
		let key = runtime.key
		pairingStore.update(key) { $0.relayBaseUrl = relay }
		pairedDesktops = pairingStore.desktops
		guard let moved = pairingStore.get(key) else { return }
		startRuntime(runtime, record: moved)
		if key == desktopKey {
			desktop = moved.stored
			link = .offline
			remoteDesktopTarget = runtime.p2pTarget
		}
	}

	private func stopRuntime(_ key: String) {
		guard let runtime = runtimes.removeValue(forKey: key) else { return }
		runtime.stop()
		desktopLinks.removeValue(forKey: key)
	}

	private func refreshRuntimeSessions(_ runtime: DesktopRuntime) async {
		guard let manager = runtime.manager, runtime.link.isUsable else { return }
		do {
			let result = try await manager.request(.sessionList, payload: ["limit": .number(200)])
			guard runtimes[runtime.key] === runtime, runtime.key != desktopKey else { return }
			updateRuntimeSessions(runtime, RemoteAPI.readSessionSummaries(result))
		} catch {
			// The next connection retries; the background link needs no error banner.
		}
	}

	private func updateRuntimeSessions(_ runtime: DesktopRuntime, _ list: [RemoteSessionSummary]) {
		let old = runtime.sessions
		runtime.sessions = list
		runtime.sessionsLoaded = true
		platform.cache.saveSessions(runtime.key, list)
		let alerts = runtime.watch.update(from: old, to: list, desktopKey: runtime.key, desktopName: runtime.record.desktopName) { sessionId in
			runtime.pendingQuestions[sessionId]?.questions.first?.question
		}
		let waitingNow = Set(list.filter { $0.status == .waitingInput }.map(\.id))
		for session in old where session.status == .waitingInput && !waitingNow.contains(session.id) {
			platform.signals?.withdraw(session.id, desktopKey: runtime.key)
		}
		if !active { alerts.forEach { platform.signals?.alert($0) } }
	}

	private func handleBackgroundEvent(_ event: RemoteEvent, runtime: DesktopRuntime) {
		switch event.name {
		case .sessionList:
			updateRuntimeSessions(runtime, RemoteAPI.readSessionSummaries(event.payload))
		case .sessionState:
			guard let sessionId = event.sessionId, let index = runtime.sessions.firstIndex(where: { $0.id == sessionId }) else { return }
			var list = runtime.sessions
			list[index].status = RemoteAPI.readSessionState(event.payload).status
			list[index].updatedAt = WallClock.nowMs()
			updateRuntimeSessions(runtime, list)
		case .sessionInput:
			guard let sessionId = event.sessionId, let payload = event.payload else { return }
			switch payload["kind"]?.stringValue {
			case "question":
				guard let request = RemoteAPI.readQuestionRequest(payload["request"]) else { return }
				runtime.pendingQuestions[sessionId] = request
				var list = runtime.sessions
				if let index = list.firstIndex(where: { $0.id == sessionId }) {
					list[index].status = .waitingInput
					list[index].updatedAt = WallClock.nowMs()
				}
				updateRuntimeSessions(runtime, list)
			case "resolved":
				guard let requestId = payload["requestId"]?.stringValue else { return }
				if runtime.pendingQuestions[sessionId]?.requestId == requestId {
					runtime.pendingQuestions[sessionId] = nil
					platform.signals?.withdraw(sessionId, desktopKey: runtime.key)
				}
			default:
				return
			}
		case .deviceStatus:
			followRelay(RemoteAPI.readDeviceStatus(event.payload)?.relayBaseUrl, for: runtime)
		default:
			break
		}
	}


	// MARK: Remote desktop

	/// The remote desktop page opened or closed: the desktop starts or stops capturing (ADR-0140).
	public func setScreenOpen(_ open: Bool) {
		guard screenOpen != open else { return }
		screenOpen = open
		if open { manager?.tryP2pNow() }
		syncScreen()
	}

	private func syncScreen() {
		let wanted = screenOpen && active
		if !wanted {
			screen = nil
			screenCursor = nil
		}
		// Only a desktop that captures on demand knows the request; with any other the
		// phone never opens the P2P link that would carry its screen.
		guard let manager, link.desktop?.screen == true, link.isUsable else { return }
		Task {
			do {
				// `cursor`: this phone draws the pointer itself and wants its shape.
				let result = try await manager.request(.screenSubscribe, payload: ["active": .bool(wanted), "cursor": .bool(wanted)])
				// A later open or close has its own answer coming.
				guard self.manager === manager, wanted == (self.screenOpen && self.active) else { return }
				self.screen = wanted ? RemoteAPI.readScreenStatus(result) : nil
			} catch {
				log.error("screen subscription failed: \(String(describing: type(of: error)), privacy: .public)")
			}
		}
	}

	private func requireManager() throws -> ChannelManager {
		guard let manager else { throw LinkOfflineError() }
		return manager
	}

	private func reportError(_ error: Error, _ action: String = #function) {
		// Diagnostic metadata only: never prompts, payloads or credentials.
		log.error("\(action, privacy: .public) failed: \(String(describing: type(of: error)), privacy: .public) \(error.localizedDescription, privacy: .public)")
		lastError = error is LinkOfflineError ? L10n.Common.notConnected : L10n.Common.unknownError
	}

	// MARK: Events

	private func dispatch(_ sessionId: String, _ action: TranscriptAction) {
		let current = _transcripts[sessionId] ?? .empty
		let next = TranscriptReducer.reduce(current, action)
		let historyLoaded: Bool = if case .history = action { true } else { false }
		setTranscript(sessionId, next, historyLoaded: historyLoaded)
		scheduleTranscriptSave(sessionId, next)
	}

	/// Matches `historyPage` so restoring from disk never loads 4x more rows than the
	/// desktop's first page, avoiding a sudden height collapse when live history arrives.
	static let cachedItems = historyPage

	private func scheduleTranscriptSave(_ sessionId: String, _ transcript: TranscriptState) {
		guard let key = desktopKey, !transcript.stale, transcript.loaded else { return }
		transcriptSave[sessionId]?.cancel()
		let delayMs: Double = transcript.sessionState.status.isActive ? 1_000 : 400
		transcriptSave[sessionId] = schedule(after: delayMs) { [weak self] in
			self?.transcriptSave[sessionId] = nil
			// The newest page only: what the chat fetched scrolling back is not worth reopening on.
			self?.platform.cache.saveTranscript(key, sessionId, Array(transcript.items.suffix(Self.cachedItems)))
		}
	}


	private func patchSession(_ sessionId: String, _ patch: (inout RemoteSessionSummary) -> Void) {
		guard let index = sessions.firstIndex(where: { $0.id == sessionId }) else { return }
		patch(&sessions[index])
	}

	private func sessionsChanged(from old: [RemoteSessionSummary]) {
		guard let signals = platform.signals else { return }
		let alerts = watch.update(from: old, to: sessions, desktopKey: desktopKey, desktopName: desktop?.desktopName) { [transcripts] sessionId in
			transcripts[sessionId]?.pendingQuestion?.questions.first?.question
		}
		let waitingNow = Set(sessions.filter { $0.status == .waitingInput }.map(\.id))
		for session in old where session.status == .waitingInput && !waitingNow.contains(session.id) {
			signals.withdraw(session.id, desktopKey: desktopKey)
		}
		if !active { alerts.forEach(signals.alert) }
		signals.show(liveDigest, active: active)
	}

	private func outputStarted(_ sessionId: String) {
		guard awaitingOutput.remove(sessionId) != nil, preferences.haptics, active else { return }
		platform.onTurnStart?()
	}

	private func handleEvent(_ event: RemoteEvent) {
		let sessionId = event.sessionId
		switch event.name {
		case .sessionList:
			let list = RemoteAPI.readSessionSummaries(event.payload)
			sessions = list
			sessionsLoaded = true
			if let key = desktopKey { platform.cache.saveSessions(key, list) }
			// A session that just finished is about to be opened from its notification.
			if !active { Task { await syncRecent() } }
			checkMissedEnds()
		case .sessionState:
			guard let sessionId else { return }
			dispatch(sessionId, .state(RemoteAPI.readSessionState(event.payload)))
			// The reducer keeps a pending question over a plain "running"; the list follows it.
			let status = transcript(sessionId).sessionState.status
			patchSession(sessionId) {
				$0.status = status
				$0.updatedAt = WallClock.nowMs()
			}
		case .sessionMessage:
			guard let sessionId, let message = RemoteAPI.readMessageEvent(event.payload) else { return }
			switch message {
			case .user: awaitingOutput.insert(sessionId)
			case .assistantDelta, .thinkingDelta: outputStarted(sessionId)
			case .turnEnd: awaitingOutput.remove(sessionId)
			}
			if case .thinkingDelta = message, !preferences.liveThinking { return }
			dispatch(sessionId, .message(message))
			if case .turnEnd = message, preferences.haptics, active { platform.onTurnEnd?() }
			if case let .user(text, at) = message {
				patchSession(sessionId) {
					$0.preview = text
					$0.updatedAt = at
				}
			}
		case .sessionTool:
			guard let sessionId, let tool = RemoteAPI.readToolEvent(event.payload) else { return }
			outputStarted(sessionId)
			dispatch(sessionId, .tool(tool))
		case .sessionInput:
			guard let sessionId, let payload = event.payload else { return }
			switch payload["kind"]?.stringValue {
			case "question":
				guard let request = RemoteAPI.readQuestionRequest(payload["request"]) else { return }
				dispatch(sessionId, .question(request))
				patchSession(sessionId) {
					$0.status = .waitingInput
					$0.updatedAt = WallClock.nowMs()
				}
			case "resolved":
				guard let requestId = payload["requestId"]?.stringValue else { return }
				dispatch(sessionId, .questionResolved(requestId: requestId))
			default:
				return
			}
		case .sessionResync:
			awaitingOutput.removeAll()
			let resynced = _transcripts.mapValues { TranscriptReducer.reduce($0, .resync) }
			transcripts = resynced
			for (sid, state) in resynced {
				transcriptBoxes[sid]?.state = state
			}
			reload { _ in true }
			Task { await refreshSessions() }
		case .deviceStatus:
			followRelay(RemoteAPI.readDeviceStatus(event.payload)?.relayBaseUrl)
			// Sent on every connection: a desktop that lost the phone for a moment forgot it was watching.
			if screenOpen, active { syncScreen() }
		case .pluginViews:
			// A desktop that did not declare the capability is not asked, and what it pushes is not trusted either.
			if link.desktop?.pluginViews == true, let views = RemoteAPI.readPluginViews(event.payload) { adoptPluginViews(views) }
		case .sessionSwarm:
			// A desktop that did not declare the capability is not asked, and what it pushes is not trusted either.
			guard let sessionId, link.desktop?.swarm == true else { return }
			swarms[sessionId] = RemoteAPI.readSwarm(event.payload)
		case .screenStatus:
			if screenOpen, active, let status = RemoteAPI.readScreenStatus(event.payload) { screen = status }
		case .screenCursor:
			if screenOpen, active, let cursor = RemoteAPI.readScreenCursor(event.payload) { screenCursor = cursor }
		default:
			return
		}
	}

	// MARK: Actions

	public func refreshSessions() async {
		do {
			let result = try await requireManager().request(.sessionList, payload: ["limit": 200])
			let list = RemoteAPI.readSessionSummaries(result)
			sessions = list
			sessionsLoaded = true
			if let key = desktopKey { platform.cache.saveSessions(key, list) }
			// Ready before New Session opens. Only when it is cheap or there is nothing yet:
			// borrowing a session that is not open makes the desktop load it.
			if newSessionModels.isEmpty || list.contains(where: \.live) { Task { await loadNewSessionModels() } }
			Task { await syncRecent() }
			checkMissedEnds()
			await refreshProjects()
		} catch {
			// The list is fetched again as soon as the link is back.
			if !(error is LinkOfflineError), !Self.isLinkFailure(error) { reportError(error) }
		}
	}

	public func refreshProjects() async {
		do {
			let result = try await requireManager().request(.projectList)
			let list = RemoteAPI.readProjectSummaries(result)
			guard !list.isEmpty else { return }
			projects = list
			spaces = RemoteAPI.readSpaces(result)
			if let key = desktopKey {
				saveProjects(key)
				if let data = try? JSONEncoder().encode(spaces), let text = String(data: data, encoding: .utf8) {
					platform.settings.set(Self.spacesKeyPrefix + key, text)
				}
			}
		} catch {
			// The list is fetched again as soon as the link is back.
			if !(error is LinkOfflineError), !Self.isLinkFailure(error) { reportError(error) }
		}
	}

	/// The desktop declares `projectCreate` and the link is up: the only time New Project is offered.
	public var canCreateProjects: Bool { link.isUsable && link.desktop?.projectCreate == true }

	/// Makes a project called `name` in the desktop's workspace directory, filed under `spaceId`.
	/// It is in `projects` once this returns, so a session can start in it at once.
	public func createProject(_ name: String, spaceId: String = RemoteSpace.mainId) async -> ProjectCreation {
		guard canCreateProjects, let manager, let key = desktopKey else { return .failed }
		var payload: [String: JSONValue] = ["name": .string(name.trimmingCharacters(in: .whitespacesAndNewlines))]
		if spaceId != RemoteSpace.mainId { payload["spaceId"] = .string(spaceId) }
		do {
			let result = try await manager.request(.projectCreate, payload: .object(payload))
			switch result?["status"]?.stringValue {
			case "created":
				guard desktopKey == key, let project = RemoteAPI.readProjectSummary(result?["project"]) else { return .failed }
				if !projects.contains(where: { $0.cwd == project.cwd }) { projects.append(project) }
				saveProjects(key)
				return .created(project)
			case "exists": return .exists
			case "invalid_name": return .invalidName
			default: return .failed
			}
		} catch {
			log.error("project.create failed: \(String(describing: type(of: error)), privacy: .public)")
			// The answer may be all that was lost.
			Task { await refreshProjects() }
			return .failed
		}
	}

	private func saveProjects(_ desktopKey: String) {
		guard let data = try? JSONEncoder().encode(projects), let text = String(data: data, encoding: .utf8) else { return }
		platform.settings.set(Self.projectsKeyPrefix + desktopKey, text)
	}

	private func loadProjects(_ desktopKey: String) -> [RemoteProjectSummary] {
		guard let text = platform.settings.get(Self.projectsKeyPrefix + desktopKey) else { return [] }
		return (try? JSONDecoder().decode([RemoteProjectSummary].self, from: Data(text.utf8))) ?? []
	}

	private func loadSpaces(_ desktopKey: String) -> [RemoteSpace] {
		guard let text = platform.settings.get(Self.spacesKeyPrefix + desktopKey) else { return [] }
		return (try? JSONDecoder().decode([RemoteSpace].self, from: Data(text.utf8))) ?? []
	}

	/// Loads the session's chat, trying again when the connection fails it. Right after
	/// `startSession` the history is left alone: the desktop accepts a prompt before its agent
	/// records it, so history taken then would wipe the prompt off the chat.
	public func openSession(_ sessionId: String) async {
		platform.signals?.withdraw(sessionId, desktopKey: desktopKey)
		let fresh = freshSessions.remove(sessionId) != nil && _transcripts[sessionId]?.stale == false
		openingSessions += 1
		defer { openingSessions -= 1 }
		loadFailed.remove(sessionId)
		unsettled.insert(sessionId)
		await restoreCached(sessionId)
		do {
			try await retryingLink {
				if fresh { try await self.openOnDesktop(sessionId) } else { try await self.loadNewestHistory(sessionId) }
			}
			unsettled.remove(sessionId)
			patchSession(sessionId) { $0.live = true }
		} catch {
			// Offline: what is loaded or cached stays on screen, and the chat loads once the link is back.
			if error is LinkOfflineError || error is CancellationError { return }
			loadFailed.insert(sessionId)
			if !Self.isLinkFailure(error) { reportError(error) }
		}
	}

	/// Keeps the chat on screen loaded for as long as the calling task runs: opens it now, and
	/// again whenever the link is back after a failed load or the desktop calls for a refetch.
	public func followSession(_ sessionId: String) async {
		let (signals, continuation) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
		let follower = UUID()
		followers[follower] = (sessionId, continuation)
		defer { followers[follower] = nil }
		continuation.yield()
		for await _ in signals {
			await openSession(sessionId)
			guard !Task.isCancelled else { return }
			await loadModels(sessionId)
		}
	}

	/// The chat's Retry button.
	public func retryLoading(_ sessionId: String) { reload { $0 == sessionId } }

	private func reload(where wanted: (String) -> Bool) {
		for follower in followers.values where wanted(follower.sessionId) { follower.signal.yield() }
	}

	/// Marks chats whose events may have been missed; what they show stays until their history is in again.
	private func distrust(_ sessionIds: Set<String>) {
		for sessionId in sessionIds {
			guard var state = _transcripts[sessionId], !state.stale else { continue }
			state.stale = true
			setTranscript(sessionId, state)
		}
	}

	/// Reads the chats again that still run while the list has them finished: their end never
	/// arrived. Not at once, as a list made just before a turn started says the same, and not
	/// before the first reply, as the desktop's history may still lack the prompt.
	private func checkMissedEnds() {
		guard missedEndCheck == nil, !missedEnds().isEmpty else { return }
		missedEndCheck = schedule(after: Self.missedEndDelayMs) { [weak self] in
			guard let self else { return }
			self.missedEndCheck = nil
			let missed = self.missedEnds()
			guard !missed.isEmpty, self.link.isUsable else { return }
			self.distrust(missed)
			self.reload { missed.contains($0) }
			Task { await self.syncRecent() }
		}
	}

	private func missedEnds() -> Set<String> {
		Set(sessions.lazy.filter { session in
			guard !session.status.isActive, let chat = self._transcripts[session.id], chat.sessionState.status.isActive else { return false }
			if case .user = chat.items.last { return false }
			return true
		}.map(\.id))
	}

	static let missedEndDelayMs: Double = 1_500

	/// Shows the copy on the phone while the desktop is asked. Events of a session that was never
	/// opened leave a transcript without its history, which must not pass for the chat.
	private func restoreCached(_ sessionId: String) async {
		guard _transcripts[sessionId]?.loaded != true, let key = desktopKey,
		      let cached = await platform.cache.loadTranscriptAsync(key, sessionId),
		      desktopKey == key, _transcripts[sessionId]?.loaded != true
		else { return }
		var restored = transcript(sessionId)
		restored.items = cached.suffix(Self.cachedItems) + restored.items
		restored.loaded = true
		restored.stale = true
		setTranscript(sessionId, restored, historyLoaded: true)
	}

	/// Shows the newest messages without waiting for the desktop to load the session, which it
	/// does meanwhile. A session at work is read once more after that: what it said between the
	/// two answers came before the desktop started passing its events on.
	private func loadNewestHistory(_ sessionId: String) async throws {
		// Its body starts once this function first waits, so the history is asked for first.
		let opening = Task { try await self.openOnDesktop(sessionId) }
		do {
			var state = try await fetchNewestHistory(sessionId)
			let opened = try await opening.value
			if opened.status.isActive || state.status.isActive {
				state = try await fetchNewestHistory(sessionId)
			} else if _transcripts[sessionId]?.sessionState.status.isActive != true {
				dispatch(sessionId, .state(opened))
				state = opened
			}
			patchSession(sessionId) { $0.status = state.status }
		} catch {
			opening.cancel()
			throw error
		}
	}

	@discardableResult
	private func openOnDesktop(_ sessionId: String) async throws -> RemoteSessionState {
		let opened = try await requireManager().request(.sessionOpen, sessionId: sessionId)
		swarmWatched.insert(sessionId)
		Task { await refreshSwarm(sessionId) }
		return RemoteAPI.readSessionState(opened?["state"])
	}

	private func fetchNewestHistory(_ sessionId: String) async throws -> RemoteSessionState {
		let history = try await requireManager().request(.sessionHistory, payload: ["limit": .number(Double(Self.firstPage))], sessionId: sessionId)
		let state = RemoteAPI.readSessionState(history?["state"])
		olderFailed.remove(sessionId)
		dispatch(sessionId, .history(entries: RemoteAPI.readTranscriptEntries(history), state: state, hasOlder: history?["hasMore"]?.boolValue == true))
		return state
	}

	/// Runs `body` again when the connection, not the desktop, failed it. Not once it has
	/// taken long already: the user then decides, instead of watching it load for minutes.
	private func retryingLink<Value>(_ body: () async throws -> Value) async throws -> Value {
		let startedAt = WallClock.nowMs()
		for delay in Self.retryDelaysMs {
			do {
				return try await body()
			} catch where Self.isLinkFailure(error) && WallClock.nowMs() - startedAt < Self.retryWindowMs {
				try await Task.sleep(nanoseconds: UInt64(delay * 1_000_000))
			}
		}
		return try await body()
	}

	/// The request never got an answer, as opposed to one the desktop refused.
	private static func isLinkFailure(_ error: Error) -> Bool {
		guard let error = error as? RemoteRequestError else { return false }
		return error.code == nil || error.code == .requestTimeout || error.code == .transportClosed
	}

	static let retryDelaysMs: [Double] = [400, 1_500]
	static let retryWindowMs: Double = 25_000

	/// Entries asked for first: little enough to arrive over a slow connection. The chat asks
	/// for the rest of `historyPage` once these show.
	static let firstPage = 12

	/// Entries per history page. A long chat sent whole could outgrow a frame and never
	/// arrive, and laid out whole it took seconds to open.
	public static let historyPage = 40

	/// Fetches the page before the oldest item the chat shows, once its history is in;
	/// nil when there is nothing older, a fetch is under way or it failed. The chat puts
	/// it in with `insertOlder` once its scrolling has stopped: inserted while it still
	/// glides, the rows above moved what was on screen away.
	public func fetchOlder(_ sessionId: String) async -> OlderPage? {
		let transcript = transcript(sessionId)
		guard transcript.loaded, !transcript.stale, transcript.hasOlder, !olderLoading.contains(sessionId),
		      let before = transcript.items.first?.id
		else { return nil }
		olderLoading.insert(sessionId)
		defer { olderLoading.remove(sessionId) }
		olderFailed.remove(sessionId)
		do {
			let missing = Self.historyPage - transcript.items.count
			let limit = missing > 0 ? max(missing, Self.firstPage) : Self.historyPage
			let payload: JSONValue = ["limit": .number(Double(limit)), "before": .string(before)]
			let page = try await retryingLink { try await self.requireManager().request(.sessionHistory, payload: payload, sessionId: sessionId) }
			return OlderPage(before: before, entries: RemoteAPI.readTranscriptEntries(page), hasOlder: page?["hasMore"]?.boolValue == true)
		} catch {
			olderFailed.insert(sessionId)
			if !(error is LinkOfflineError) { log.info("older history failed: \(String(describing: type(of: error)), privacy: .public)") }
			return nil
		}
	}

	// MARK: Recent chats

	/// Keeps the newest page of the most recent sessions on the phone, not only of those opened
	/// here, so they open at once and read offline. Runs one session at a time once the list is
	/// fresh, only for sessions that changed, and gives way to a chat the user is opening. The
	/// desktop reads the saved chat for it without loading the session.
	private func syncRecent() async {
		guard !syncingRecent, let key = desktopKey else { return }
		syncingRecent = true
		defer { syncingRecent = false }
		let settingsKey = Self.syncedKeyPrefix + key
		var synced = platform.settings.get(settingsKey).flatMap { try? JSONDecoder().decode([String: Double].self, from: Data($0.utf8)) } ?? [:]
		var tried: [String: Double] = [:]
		// Looked up anew each time: a session may finish while others are being fetched.
		func nextDue() -> RemoteSessionSummary? {
			sessions.sorted { $0.updatedAt > $1.updatedAt }.prefix(Self.recentSessions).first { session in
				let held = _transcripts[session.id].map { $0.loaded && !$0.stale } ?? false
				return !session.status.isActive && synced[session.id] != session.updatedAt && tried[session.id] != session.updatedAt && !held
			}
		}
		while let session = nextDue() {
			tried[session.id] = session.updatedAt
			while openingSessions > 0 { try? await Task.sleep(nanoseconds: 300_000_000) }
			guard desktopKey == key, link.isUsable else { break }
			do {
				let history = try await requireManager().request(.sessionHistory, payload: ["limit": .number(Double(Self.historyPage))], sessionId: session.id)
				guard desktopKey == key else { return }
				let entries = RemoteAPI.readTranscriptEntries(history)
				let items = TranscriptReducer.reduce(.empty, .history(entries: entries, state: RemoteSessionState(status: .idle))).items
				platform.cache.saveTranscript(key, session.id, items)
				// What its events left in memory has no history, or is out of date. A chat that is
				// opening, or was loaded meanwhile, looks after itself.
				if let held = _transcripts[session.id], !held.loaded || held.stale, !unsettled.contains(session.id) {
					dispatch(session.id, .history(entries: entries, state: RemoteAPI.readSessionState(history?["state"]), hasOlder: history?["hasMore"]?.boolValue == true))
				}
				synced[session.id] = session.updatedAt
			} catch {
				// One session that cannot be read does not stop the others; a lost link does.
				if error is LinkOfflineError || Self.isLinkFailure(error) { break }
			}
		}
		guard desktopKey == key else { return }
		// Only sessions still listed are remembered, so the record does not grow forever.
		let listed = Set(sessions.map(\.id))
		if let data = try? JSONEncoder().encode(synced.filter { listed.contains($0.key) }), let text = String(data: data, encoding: .utf8) {
			platform.settings.set(settingsKey, text)
		}
	}

	static let recentSessions = 10

	/// Puts a fetched page in above the oldest item, unless a refetch has started the chat over since.
	public func insertOlder(_ sessionId: String, _ page: OlderPage) {
		guard transcript(sessionId).items.first?.id == page.before else { return }
		dispatch(sessionId, .older(entries: page.entries, hasOlder: page.hasOlder))
	}

	public func loadModels(_ sessionId: String) async {
		do {
			let result = try await requireManager().request(.modelList, sessionId: sessionId)
			let options = RemoteAPI.readModelOptions(result)
			models[sessionId] = options
			// Every session reads the same registry, so any list also serves New Session.
			if !options.isEmpty { keepNewSessionModels(options) }
		} catch {
			// An older desktop does not know `model.list`; the title then just shows the model.
			log.info("model.list unavailable: \(String(describing: type(of: error)), privacy: .public)")
		}
	}

	// MARK: Skills

	public func skillCatalog(cwd: String?) -> SkillCatalog { skillCatalogs[skillScope(cwd)] ?? SkillCatalog() }

	/// Fetches the skills a prompt in `cwd` may reference; the last list stays
	/// on screen meanwhile. `cwd` is a project, or nil or the conversation root for global ones.
	public func loadSkills(cwd: String?) async {
		let scope = skillScope(cwd)
		guard skillCatalogs[scope]?.loading != true else { return }
		skillCatalogs[scope, default: SkillCatalog()].loading = true
		skillCatalogs[scope]?.failed = false
		do {
			let payload: JSONValue? = scope.isEmpty ? nil : ["cwd": .string(scope)]
			let result = try await requireManager().request(.skillList, payload: payload)
			skillCatalogs[scope] = SkillCatalog(options: RemoteAPI.readSkillOptions(result))
		} catch {
			skillCatalogs[scope]?.loading = false
			skillCatalogs[scope]?.failed = true
			log.info("skill.list failed: \(String(describing: type(of: error)), privacy: .public)")
		}
	}

	/// The desktop's display name for a referenced skill, when any list has it.
	public func skillName(_ skill: SkillReference) -> String {
		for catalog in skillCatalogs.values {
			if let option = catalog.options?.first(where: { $0.id == skill.id }) { return option.displayName }
		}
		return skill.name
	}

	private func skillScope(_ cwd: String?) -> String {
		guard let cwd, !cwd.isEmpty, cwd != conversationCwd else { return "" }
		return cwd
	}

	/// The desktop lists models per session and every session reads the same
	/// registry, so a new session borrows another one's list. A session the desktop
	/// already has open answers at once; any other one is loaded from disk first,
	/// which takes seconds, so an open one is preferred and the last list is kept
	/// for the next launch. Concurrent calls share one request.
	public func loadNewSessionModels() async {
		if let running = newSessionModelsLoad { return await running.value }
		let load = Task { [weak self] in
			guard let self else { return }
			let recent: (RemoteSessionSummary, RemoteSessionSummary) -> Bool = { $0.updatedAt < $1.updatedAt }
			guard let donor = sessions.filter(\.live).max(by: recent) ?? sessions.max(by: recent) else { return }
			await loadModels(donor.id)
		}
		newSessionModelsLoad = load
		await load.value
		newSessionModelsLoad = nil
	}

	private func keepNewSessionModels(_ options: [RemoteModelOption]) {
		guard options != newSessionModels else { return }
		newSessionModels = options
		if let key = desktopKey, let data = try? JSONEncoder().encode(options), let text = String(data: data, encoding: .utf8) {
			platform.settings.set(Self.modelsKeyPrefix + key, text)
		}
	}

	private func cachedNewSessionModels(_ desktopKey: String) -> [RemoteModelOption] {
		guard let text = platform.settings.get(Self.modelsKeyPrefix + desktopKey) else { return [] }
		return (try? JSONDecoder().decode([RemoteModelOption].self, from: Data(text.utf8))) ?? []
	}

	private func rememberModel(_ choice: ModelChoice) {
		guard choice != lastModelChoice else { return }
		lastModelChoice = choice
		if let key = desktopKey, let data = try? JSONEncoder().encode(choice), let text = String(data: data, encoding: .utf8) {
			platform.settings.set(Self.lastModelKeyPrefix + key, text)
		}
	}

	/// Switches the session's model and/or thinking level on the desktop, and
	/// remembers where it landed for the next New Session.
	@discardableResult
	public func configure(_ sessionId: String, modelKey: String? = nil, thinkingLevel: String? = nil) async -> Bool {
		var payload: [String: JSONValue] = [:]
		if let modelKey { payload["modelKey"] = .string(modelKey) }
		if let thinkingLevel { payload["thinkingLevel"] = .string(thinkingLevel) }
		guard !payload.isEmpty else { return false }
		do {
			let result = try await requireManager().request(.sessionConfigure, payload: .object(payload), sessionId: sessionId)
			let state = RemoteAPI.readSessionState(result?["state"])
			dispatch(sessionId, .state(state))
			rememberModel(ModelChoice(modelKey: state.modelKey ?? modelKey, thinkingLevel: state.thinkingLevel ?? thinkingLevel))
			return true
		} catch {
			reportError(error)
			return false
		}
	}

	/// Sends a prompt; with no session a new one is created first, at `target`. Attachments are uploaded one
	/// per request first. `modelKey` and `thinkingLevel` configure a newly created session before the prompt.
	/// Returns the session that received it, or nil when nothing was sent.
	@discardableResult
	public func sendPrompt(_ sessionId: String?, _ text: String, target newSessionTarget: SessionTarget = .mainConversation, modelKey: String? = nil, thinkingLevel: String? = nil, attachments: [PromptAttachment] = []) async -> String? {
		let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return nil }
		do {
			var target = sessionId
			if target == nil {
				rememberModel(ModelChoice(modelKey: modelKey, thinkingLevel: thinkingLevel))
				let created = try await createSession(newSessionTarget.normalized(workspaces))
				// A failed switch is reported; the prompt still goes out on the default model.
				await configure(created, modelKey: modelKey, thinkingLevel: thinkingLevel)
				target = created
			}
			guard let target else { return sessionId }
			try await deliver(target, trimmed, attachments: attachments, echo: true)
			return target
		} catch {
			reportError(error)
			return nil
		}
	}

	/// Starts a session without waiting on the desktop. The chat opens on the
	/// returned local id with the prompt already in it, while the session is
	/// created, switched to `modelKey` and `thinkingLevel` and sent the attachments and the prompt in
	/// the background; `resolve` then maps the local id to the desktop's.
	/// `onFailure` runs when the prompt did not go out. Nil when there is no text.
	public func startSession(
		_ text: String,
		target: SessionTarget = .mainConversation,
		modelKey: String? = nil,
		thinkingLevel: String? = nil,
		attachments: [PromptAttachment] = [],
		onFailure: @escaping @MainActor () -> Void = {}
	) -> String? {
		let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return nil }
		let localId = "local-session-\(UUID().uuidString)"
		// Assigned rather than dispatched: a local id has nothing to cache.
		var initialTranscript = TranscriptReducer.reduce(.empty, .history(entries: [], state: RemoteSessionState(status: .running)))
		initialTranscript = TranscriptReducer.reduce(initialTranscript, .localUser(
			text: trimmed,
			at: WallClock.nowMs(),
			attachments: attachments.map { TranscriptAttachment(kind: $0.kind, name: $0.name) }
		))
		setTranscript(localId, initialTranscript, historyLoaded: true)
		startingSessions.insert(localId)
		rememberModel(ModelChoice(modelKey: modelKey, thinkingLevel: thinkingLevel))
		Task {
			defer { startingSessions.remove(localId) }
			var created: String?
			do {
				let target = try await createSession(target.normalized(workspaces))
				created = target
				// Hand the chat over before anything is sent, so the desktop's events land in it.
				let handedOver = _transcripts[localId] ?? .empty
				removeTranscript(localId)
				setTranscript(target, handedOver, historyLoaded: true)
				startedSessions[localId] = target
				await configure(target, modelKey: modelKey, thinkingLevel: thinkingLevel)
				try await deliver(target, trimmed, attachments: attachments, echo: false)
				freshSessions.insert(target)
			} catch {
				removeTranscript(localId)
				if let target = created {
					// Drop the handed-over copy unless the desktop already wrote to it.
					let localOnly = transcript(target).items.allSatisfy { item in
						if case let .user(id, _, _, _) = item { return id.hasPrefix("local-user") }
						return false
					}
					if localOnly { removeTranscript(target) }
					startedSessions[localId] = nil
				}
				reportError(error)
				onFailure()
			}
		}
		return localId
	}

	/// The desktop's id for a session started with `startSession`, or `sessionId` itself.
	public func resolve(_ sessionId: String) -> String { startedSessions[sessionId] ?? sessionId }

	/// Whether the first prompt of a session started with `startSession` is still on its way.
	public func isStarting(_ sessionId: String) -> Bool { startingSessions.contains(sessionId) }

	private func createSession(_ target: SessionTarget) async throws -> String {
		let payload: JSONValue? = switch target {
		case let .project(cwd): ["projectCwd": .string(cwd)]
		case .conversation: target.createSpaceId.map { ["spaceId": .string($0)] }
		}
		let created = try await requireManager().request(.sessionCreate, payload: payload)
		guard let session = RemoteAPI.readSessionSummary(created?["session"]) else {
			throw RemoteRequestError("session.create returned no session")
		}
		sessions = [session] + sessions.filter { $0.id != session.id }
		dispatch(session.id, .history(entries: [], state: RemoteSessionState(status: .idle)))
		return session.id
	}

	/// Uploads the attachments, then sends the prompt; `echo` shows it in the chat first.
	private func deliver(_ target: String, _ text: String, attachments: [PromptAttachment], echo: Bool) async throws {
		let manager = try requireManager()
		var uploadIds: [JSONValue] = []
		for attachment in attachments {
			let uploaded = try await manager.request(.sessionUpload, payload: attachment.json, sessionId: target)
			guard let uploadId = uploaded?["uploadId"]?.stringValue else {
				throw RemoteRequestError("session.upload returned no uploadId")
			}
			uploadIds.append(.string(uploadId))
		}
		let now = WallClock.nowMs()
		let before = transcript(target).sessionState
		let summary = session(target)
		if echo {
			dispatch(target, .localUser(text: text, at: now, attachments: attachments.map { TranscriptAttachment(kind: $0.kind, name: $0.name) }))
		}
		dispatch(target, .state(RemoteSessionState(status: .running)))
		let title = currentTitle(target, fallback: text)
		patchSession(target) {
			$0.status = .running
			$0.preview = text
			$0.updatedAt = now
			$0.title = title
		}
		var payload: [String: JSONValue] = ["text": .string(text)]
		if !uploadIds.isEmpty { payload["attachments"] = .array(uploadIds) }
		do {
			_ = try await manager.request(.sessionPrompt, payload: .object(payload), sessionId: target)
		} catch {
			// The prompt never went out: take back the bubble and running state shown for it.
			if echo {
				dispatch(target, .withdrawLocalUser(text: text, at: now, state: before))
			} else {
				dispatch(target, .state(before))
			}
			if let summary { patchSession(target) { $0 = summary } }
			throw error
		}
	}

	@discardableResult
	public func respond(_ sessionId: String, requestId: String, answers: [RemoteQuestionAnswer], cancelled: Bool = false) async -> Bool {
		do {
			let payload: JSONValue = [
				"requestId": .string(requestId),
				"cancelled": .bool(cancelled),
				"answers": .array(answers.map(\.json)),
			]
			_ = try await requireManager().request(.sessionRespond, payload: payload, sessionId: sessionId)
			dispatch(sessionId, .questionResolved(requestId: requestId))
			// The desktop's next state may already be in, e.g. the turn it ended.
			patchSession(sessionId) { if $0.status == .waitingInput { $0.status = .running } }
			return true
		} catch {
			reportError(error)
			return false
		}
	}

	public func abort(_ sessionId: String) async {
		do {
			_ = try await requireManager().request(.sessionAbort, sessionId: sessionId)
		} catch {
			reportError(error)
		}
	}

	public func resync(_ sessionId: String) async {
		// Asked for by hand because the chat looks wrong, so nothing of it is kept.
		var reset = TranscriptState.empty
		reset.sessionState = transcript(sessionId).sessionState
		reset.stale = true
		setTranscript(sessionId, reset)
		await openSession(sessionId)
		await refreshSessions()
	}

	/// Renames the session on the desktop; the sidebar there shows the new title too.
	@discardableResult
	public func rename(_ sessionId: String, to title: String) async -> Bool {
		let trimmed = title.trimmingCharacters(in: .whitespacesAndNewlines)
		guard !trimmed.isEmpty else { return false }
		do {
			let result = try await requireManager().request(.sessionRename, payload: ["title": .string(trimmed)], sessionId: sessionId)
			adopt(result?["session"])
			return true
		} catch {
			reportError(error)
			return false
		}
	}

	/// Pins or unpins the session, the same pin as the desktop sidebar's. The list
	/// moves at once; the desktop's pin time replaces the phone's when it answers.
	@discardableResult
	public func setPinned(_ sessionId: String, _ pinned: Bool) async -> Bool {
		let before = session(sessionId)?.pinnedAt
		patchSession(sessionId) { $0.pinnedAt = pinned ? WallClock.nowMs() : nil }
		do {
			let result = try await requireManager().request(.sessionPin, payload: ["pinned": .bool(pinned)], sessionId: sessionId)
			adopt(result?["session"])
			return true
		} catch {
			patchSession(sessionId) { $0.pinnedAt = before }
			reportError(error)
			return false
		}
	}

	/// Deletes the session on the desktop, and with it everything kept here.
	@discardableResult
	public func deleteSession(_ sessionId: String) async -> Bool {
		do {
			_ = try await requireManager().request(.sessionDelete, sessionId: sessionId)
			sessions.removeAll { $0.id == sessionId }
			removeTranscript(sessionId)
			models[sessionId] = nil
			// Saving the list without it drops its cached transcript too.
			if let key = desktopKey { platform.cache.saveSessions(key, sessions) }
			return true
		} catch {
			reportError(error)
			return false
		}
	}

	/// Takes the title and pin from a summary the desktop just returned; the status
	/// stays as the live events left it.
	private func adopt(_ value: JSONValue?) {
		guard let summary = RemoteAPI.readSessionSummary(value) else { return }
		patchSession(summary.id) {
			$0.title = summary.title
			$0.pinnedAt = summary.pinnedAt
		}
		if let key = desktopKey { platform.cache.saveSessions(key, sessions) }
	}

	// MARK: Files (ADR-0139)

	/// Lists a folder of the session's working directory; `path` is "" for the directory itself
	/// or a path the desktop gave earlier.
	public func listFiles(_ sessionId: String, path: String) async throws(FileViewError) -> FileListing {
		let result = try await fileRequest(.fileList, ["path": .string(path)], sessionId)
		return FileListing(path: result?["path"]?.stringValue ?? path, entries: RemoteAPI.readFileEntries(result))
	}

	/// Describes a file; `path` may be a link exactly as the reply wrote it.
	public func statFile(_ sessionId: String, path: String) async throws(FileViewError) -> RemoteFileInfo {
		let result = try await fileRequest(.fileStat, ["path": .string(path)], sessionId)
		guard let info = RemoteAPI.readFileInfo(result) else { throw .failed }
		return info
	}

	/// The whole file, fetched in chunks, or from memory when it has not changed since.
	public func readFile(_ sessionId: String, _ info: RemoteFileInfo) async throws(FileViewError) -> FileContent {
		guard !info.entry.isDirectory else { throw .notAFile }
		if let cached = fileCache.get(sessionId, info) { return cached }
		do {
			let manager = try requireFileManager()
			let content = try await RemoteFileReader.read(path: info.path, chunkBytes: { RemoteFileReader.chunkBytes(on: link.channel) }) { payload in
				try await manager.request(.fileRead, payload: payload, sessionId: sessionId)
			}
			fileCache.put(sessionId, info, content)
			return content
		} catch {
			throw FileViewError.from(error)
		}
	}

	private func fileRequest(_ method: RemoteRequestMethod, _ payload: [String: JSONValue], _ sessionId: String) async throws(FileViewError) -> JSONValue? {
		do {
			return try await requireFileManager().request(method, payload: .object(payload), sessionId: sessionId)
		} catch {
			throw FileViewError.from(error)
		}
	}

	/// An older desktop drops the link on a method it does not know, so nothing is sent unless it said it serves files.
	private func requireFileManager() throws -> ChannelManager {
		let manager = try requireManager()
		guard online else { throw LinkOfflineError() }
		guard isAvailable(.files) else { throw FileViewError.unsupportedDesktop }
		return manager
	}

	// MARK: Swarm

	/// The desktop declares `swarm` and the link is up: the only time the phone asks `session.swarm`.
	public var canWatchSwarms: Bool { link.isUsable && link.desktop?.swarm == true }

	/// Asks the desktop for the session's swarm; it then pushes each change until this phone goes offline.
	public func refreshSwarm(_ sessionId: String) async {
		guard canWatchSwarms, let manager else { return }
		do {
			// An older desktop answers the card's part of the swarm only.
			let payload: JSONValue? = link.desktop?.swarmDetail == true ? ["detail": true] : nil
			let result = try await manager.request(.sessionSwarm, payload: payload, sessionId: sessionId)
			guard self.manager === manager else { return }
			swarms[sessionId] = RemoteAPI.readSwarm(result)
		} catch {
			log.info("session.swarm failed: \(String(describing: type(of: error)), privacy: .public)")
		}
	}

	/// One of the swarm panel's requests (`SwarmPanelModel`). A desktop that does not declare `swarmDetail`
	/// would drop the link on it, so it is not sent there.
	func requestSwarm(_ method: RemoteRequestMethod, payload: JSONValue, sessionId: String) async throws -> JSONValue? {
		let manager = try requireManager()
		guard link.isUsable, link.desktop?.swarmDetail == true else { throw LinkOfflineError() }
		return try await manager.request(method, payload: payload, sessionId: sessionId)
	}

	// MARK: Plugin views (ADR-0173)

	/// The desktop declares `pluginViews` and the link is up: the only time the phone sends those requests.
	public var canShowPluginViews: Bool { link.isUsable && link.desktop?.pluginViews == true }

	/// The plugin that draws `toolName`'s calls, if the desktop has one.
	public func pluginView(for toolName: String) -> RemotePluginView? { pluginViews.view(for: toolName) }

	/// Reads the desktop's view list; also the answer to `file_changed`.
	public func refreshPluginViews() async {
		guard canShowPluginViews, let manager else { return }
		do {
			let result = try await manager.request(.pluginViews)
			guard self.manager === manager, let views = RemoteAPI.readPluginViews(result) else { return }
			adoptPluginViews(views)
		} catch {
			if !(error is LinkOfflineError) { log.error("plugin.views failed: \(String(describing: type(of: error)), privacy: .public)") }
		}
	}

	private func adoptPluginViews(_ views: RemotePluginViews) {
		guard views != pluginViews else { return }
		pluginViews = views
		let assets = pluginAssets
		Task { await assets.retain(views) }
	}

	private func resetPluginViews(for desktopKey: String) {
		pluginViews = .empty
		pluginAssets = PluginAssetCache(
			directory: Self.pluginAssetsDirectory(platform, desktopKey: desktopKey),
			fetch: { [weak self] request in
				guard let self else { throw PluginViewError.offline }
				return try await self.fetchPluginAsset(request)
			},
			onStale: { [weak self] in
				Task { @MainActor in await self?.refreshPluginViews() }
			},
			chunkBytes: { [weak self] in
				await self?.pluginAssetChunkBytes()
			}
		)
	}

	private static func pluginAssetsDirectory(_ platform: AppPlatform, desktopKey: String?) -> URL {
		let root = platform.pluginAssetsDirectory ?? FileManager.default.temporaryDirectory.appending(path: "AstraviaPluginViews", directoryHint: .isDirectory)
		// Each desktop has its own plugins, and a revision means nothing across two of them.
		return root.appending(path: PluginAssetCache.component(String((desktopKey ?? "none").prefix(32))), directoryHint: .isDirectory)
	}

	private func pluginAssetChunkBytes() -> Int? {
		RemoteFileReader.chunkBytes(on: link.channel)
	}

	private func fetchPluginAsset(_ request: RemotePluginAssetRequest) async throws -> RemotePluginAssetChunk {
		let manager = try requirePluginViewManager()
		guard let chunk = RemoteAPI.readPluginAssetChunk(try await manager.request(.pluginAsset, payload: request.json)) else {
			throw PluginViewError.failed("malformed plugin.asset answer")
		}
		return chunk
	}

	/// One call of the session with its whole arguments and result; a view cannot be drawn from the previews the transcript keeps.
	public func toolCall(_ sessionId: String, toolCallId: String) async throws(PluginViewError) -> RemoteToolCall {
		do {
			let manager = try requirePluginViewManager()
			guard let call = RemoteAPI.readToolCall(try await manager.request(.toolCall, payload: ["toolCallId": .string(toolCallId)], sessionId: sessionId)) else {
				throw PluginViewError.failed("malformed tool.call answer")
			}
			return call
		} catch {
			throw PluginViewError.from(error)
		}
	}

	/// A view's call into its plugin's storage, run by the plugin on the desktop with its own permissions.
	public func callPlugin(pluginId: String, method: String, args: [JSONValue]) async throws(PluginViewError) -> JSONValue {
		do {
			// Only the three storage methods are the phone's to send, whatever the page asks for.
			guard RemotePluginCallMethod(rawValue: method) != nil else { throw PluginViewError.failed("method not available on the phone: \(method)") }
			let manager = try requirePluginViewManager()
			let payload: JSONValue = ["pluginId": .string(pluginId), "method": .string(method), "args": .array(args)]
			return try await manager.request(.pluginCall, payload: payload)?["result"] ?? .null
		} catch {
			throw PluginViewError.from(error)
		}
	}

	private func requirePluginViewManager() throws -> ChannelManager {
		let manager = try requireManager()
		guard online else { throw LinkOfflineError() }
		guard link.desktop?.pluginViews == true else { throw PluginViewError.unsupportedDesktop }
		return manager
	}

	public func setPreferences(_ update: (inout Preferences) -> Void) {
		var next = preferences
		update(&next)
		preferences = next
		if let data = try? JSONEncoder().encode(next), let text = String(data: data, encoding: .utf8) {
			platform.settings.set(Self.preferencesKey, text)
		}
	}

	public func toggleFavoriteModel(_ key: String) {
		if favoriteModelKeys.contains(key) {
			favoriteModelKeys.remove(key)
		} else {
			favoriteModelKeys.insert(key)
		}
		if let data = try? JSONEncoder().encode(favoriteModelKeys.sorted()),
		   let text = String(data: data, encoding: .utf8)
		{
			platform.settings.set(Self.favoriteModelsKey, text)
		}
	}

	public func clearError() {
		lastError = nil
	}

	private func currentTitle(_ sessionId: String, fallback: String) -> String {
		if let existing = session(sessionId)?.title, !existing.trimmingCharacters(in: .whitespaces).isEmpty { return existing }
		return String(fallback.prefix(60))
	}
}
