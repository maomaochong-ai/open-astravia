import Foundation

/// All user-visible copy. The text lives in `Resources/Localizable.xcstrings`
/// (English and Simplified Chinese) and follows the system language; every
/// accessor here is only a key into that catalog.
public enum L10n {
	public static let appName = "Astravia"

	/// Where lookups resolve, and the locale that picks plural forms. Tests pin
	/// one language with `pin(language:)`.
	static var bundle = Bundle.module
	static var locale = Locale.current

	/// Forces one `.lproj` (e.g. "en", "zh-Hans"); `nil` goes back to the system language.
	static func pin(language: String?) {
		bundle = language
			.flatMap { Bundle.module.path(forResource: $0, ofType: "lproj") }
			.flatMap(Bundle.init(path:)) ?? .module
		locale = language.map(Locale.init(identifier:)) ?? .current
	}

	public enum Common {
		public static var back: String { tr("common.back") }
		public static var close: String { tr("common.close") }
		public static var cancel: String { tr("common.cancel") }
		public static var confirm: String { tr("common.confirm") }
		public static var done: String { tr("common.done") }
		public static var save: String { tr("common.save") }
		public static var retry: String { tr("common.retry") }
		public static var offline: String { tr("common.offline") }
		public static var connecting: String { tr("common.connecting") }
		public static var online: String { tr("common.online") }
		public static var justNow: String { tr("common.justNow") }
		public static func minutesAgo(_ n: Int) -> String { tr("common.minutesAgo \(n)") }
		public static func hoursAgo(_ n: Int) -> String { tr("common.hoursAgo \(n)") }
		public static var halfHourAgo: String { tr("common.halfHourAgo") }
		public static func daysAgo(_ n: Int) -> String { tr("common.daysAgo \(n)") }
		public static var today: String { tr("common.today") }
		public static var unknownError: String { tr("common.unknownError") }
		public static var notConnected: String { tr("common.notConnected") }
	}

	public enum Home {
		public static var title: String { tr("home.title") }
		public static var filterStatus: String { tr("home.filterStatus") }
		public static var statusAll: String { tr("home.statusAll") }
		public static var groupWaiting: String { tr("home.groupWaiting") }
		public static var groupProcessing: String { tr("home.groupProcessing") }
		public static var groupDone: String { tr("home.groupDone") }
		public static var kindProject: String { tr("home.kindProject") }
		public static var conversation: String { tr("home.conversation") }
		public static var empty: String { tr("home.empty") }
		public static var emptyDescription: String { tr("home.emptyDescription") }
		public static var emptyFiltered: String { tr("home.emptyFiltered") }
		public static var emptyFilteredDescription: String { tr("home.emptyFilteredDescription") }
		public static var clearFilters: String { tr("home.clearFilters") }
		public static var statusRunning: String { tr("home.statusRunning") }
		public static var statusThinking: String { tr("home.statusThinking") }
		public static var statusWaiting: String { tr("home.statusWaiting") }
		public static var statusDone: String { tr("home.statusDone") }
		public static var statusError: String { tr("home.statusError") }
		public static var statusAborted: String { tr("home.statusAborted") }
		public static var untitled: String { tr("home.untitled") }
		public static var unpairedTitle: String { tr("home.unpairedTitle") }
		public static var unpairedDescription: String { tr("home.unpairedDescription") }
		public static var unpairedScan: String { tr("home.unpairedScan") }
		public static var search: String { tr("home.search") }
		public static var connectComputer: String { tr("home.connectComputer") }
		public static var computers: String { tr("home.computers") }
		public static var tasks: String { tr("home.tasks") }
		public static var pickProject: String { tr("home.pickProject") }
		public static var allSessions: String { tr("home.allSessions") }
		public static var searchPlaceholder: String { tr("home.searchPlaceholder") }
		public static func sessionCount(_ n: Int) -> String { tr("home.sessionCount \(n)") }
		public static func updated(_ time: String) -> String { tr("home.updated \(time)") }
		public static var noProjects: String { tr("home.noProjects") }
		public static var noProjectsDescription: String { tr("home.noProjectsDescription") }

		public static func group(_ group: SessionStatusGroup) -> String {
			switch group {
			case .waiting: groupWaiting
			case .processing: groupProcessing
			case .done: groupDone
			}
		}
	}

	/// Creating a project on the desktop, from the project picker.
	public enum NewProject {
		public static var title: String { tr("newProject.title") }
		public static var message: String { tr("newProject.message") }
		public static var name: String { tr("newProject.name") }
		public static var create: String { tr("newProject.create") }
		public static var creating: String { tr("newProject.creating") }
		public static var failedTitle: String { tr("newProject.failedTitle") }
		public static var rename: String { tr("newProject.rename") }
		public static var invalidName: String { tr("newProject.invalidName") }
		public static var failed: String { tr("newProject.failed") }
		public static func exists(_ name: String) -> String { tr("newProject.exists \(name)") }
	}

	/// The desktop's workspaces in the project picker.
	public enum Space {
		public static var main: String { tr("space.main") }
		public static var title: String { tr("space.title") }
		public static var allInSpace: String { tr("space.allInSpace") }

		/// A workspace's name; the main one has none of its own.
		public static func name(_ workspace: Workspace) -> String { workspace.name ?? main }

		/// "Work · Conversation": a workspace's conversations, named once there is more than one workspace.
		public static func conversations(in workspace: Workspace) -> String { "\(name(workspace)) · \(Home.conversation)" }
	}

	public enum Link {
		public static var status: String { tr("link.status") }
		public static var connected: String { tr("link.connected") }
		public static var connecting: String { tr("link.connecting") }
		public static func reconnecting(_ attempt: Int) -> String { tr("link.reconnecting \(attempt)") }
		public static var reconnect: String { tr("link.reconnect") }
		public static func latency(_ ms: Int) -> String { tr("link.latency \(ms)") }
	}

	public enum NewSession {
		public static var title: String { tr("newSession.title") }
		public static var greeting: String { tr("newSession.greeting") }
		public static var subtitle: String { tr("newSession.subtitle") }
		public static var defaultModel: String { tr("newSession.defaultModel") }
		public static var defaultModelHint: String { tr("newSession.defaultModelHint") }
		public static var location: String { tr("newSession.location") }
	}

	/// What can be done to a session, from the chat's More menu and the list's swipe.
	public enum Session {
		public static var rename: String { tr("session.rename") }
		public static var renameTitle: String { tr("session.renameTitle") }
		public static var pin: String { tr("session.pin") }
		public static var unpin: String { tr("session.unpin") }
		public static var pinned: String { tr("session.pinned") }
		public static var delete: String { tr("session.delete") }
		public static var deleteTitle: String { tr("session.deleteTitle") }
		public static var deleteMessage: String { tr("session.deleteMessage") }
		public static func worktree(_ branch: String) -> String { tr("session.worktree \(branch)") }
		public static var worktreeRemoved: String { tr("session.worktreeRemoved") }
		public static var worktreeRemovedMessage: String { tr("session.worktreeRemovedMessage") }
	}

	public enum Skills {
		public static var title: String { tr("skills.title") }
		public static var search: String { tr("skills.search") }
		public static var empty: String { tr("skills.empty") }
		public static var noMatch: String { tr("skills.noMatch") }
		public static var loadFailed: String { tr("skills.loadFailed") }
		public static var retry: String { tr("skills.retry") }
		public static var scene: String { tr("skills.scene") }
		public static var added: String { tr("skills.added") }
		public static var sceneReplaces: String { tr("skills.sceneReplaces") }

		/// Where the desktop installed it, grouped the way its picker ranks sources; nil when unknown.
		public static func source(_ source: String) -> String? {
			switch source {
			case "builtin": tr("skills.source.builtin")
			case "plugin": tr("skills.source.plugin")
			case "project": tr("skills.source.project")
			case "user", "market", "scene": tr("skills.source.user")
			case "agents-user", "agents-project": tr("skills.source.shared")
			default: nil
			}
		}
	}

	public enum Files {
		public static var title: String { tr("files.title") }
		public static var panels: String { tr("files.panels") }
		public static var root: String { tr("files.root") }
		public static var empty: String { tr("files.empty") }
		public static var emptyDescription: String { tr("files.emptyDescription") }
		public static var loading: String { tr("files.loading") }
		public static var needsDesktopUpdate: String { tr("files.needsDesktopUpdate") }
		public static var forbidden: String { tr("files.forbidden") }
		public static var notFound: String { tr("files.notFound") }
		public static var tooLarge: String { tr("files.tooLarge") }
		public static var notAFile: String { tr("files.notAFile") }
		public static var loadFailed: String { tr("files.loadFailed") }
		public static var unsupported: String { tr("files.unsupported") }
		public static var updated: String { tr("files.updated") }
		public static var share: String { tr("files.share") }
	}

	public enum Chat {
		public static var composerPlaceholder: String { tr("chat.composerPlaceholder") }
		public static var thinking: String { tr("chat.thinking") }
		public static var thinkingLive: String { tr("chat.thinkingLive") }
		public static var toolDone: String { tr("chat.toolDone") }
		public static var toolFailed: String { tr("chat.toolFailed") }
		public static var toolRunning: String { tr("chat.toolRunning") }
		public static var toolGenerating: String { tr("chat.toolGenerating") }
		public static var stop: String { tr("chat.stop") }
		public static var send: String { tr("chat.send") }
		public static var resync: String { tr("chat.resync") }
		public static var more: String { tr("chat.more") }
		public static var working: String { tr("chat.working") }
		public static var waitingModel: String { tr("chat.waitingModel") }
		public static func retrying(_ attempt: Int, _ total: Int) -> String { tr("chat.retrying \(attempt) \(total)") }
		public static var compacting: String { tr("chat.compacting") }
		public static var pluginViewGenerating: String { tr("chat.pluginView.generating") }
		public static var pluginViewLoading: String { tr("chat.pluginView.loading") }
		public static var pluginViewUnavailable: String { tr("chat.pluginView.unavailable") }
		public static var pluginViewShowRaw: String { tr("chat.pluginView.showRaw") }
		public static var pluginViewRetry: String { tr("chat.pluginView.retry") }
		public static var pluginViewArguments: String { tr("chat.pluginView.arguments") }
		public static var pluginViewResult: String { tr("chat.pluginView.result") }

		/// The desktop's `session.state.detail` ("retry 1/3", "compacting") in the phone's language.
		public static func activity(_ detail: String?) -> String? {
			guard let detail else { return nil }
			if detail == "compacting" { return compacting }
			if let match = detail.wholeMatch(of: /retry (\d+)\/(\d+)/), let attempt = Int(match.1), let total = Int(match.2) {
				return retrying(attempt, total)
			}
			return nil
		}
		public static var processDone: String { tr("chat.processDone") }
		public static func stepsDone(_ n: Int) -> String { tr("chat.stepsDone \(n)") }
		public static func thinkingActivity(_ text: String) -> String { tr("chat.thinkingActivity \(text)") }
		public static var copy: String { tr("chat.copy") }
		public static var copied: String { tr("chat.copied") }
		public static var readAloud: String { tr("chat.readAloud") }
		public static var stopReading: String { tr("chat.stopReading") }
		public static var autoRead: String { tr("chat.autoRead") }
		public static var questionTitle: String { tr("chat.questionTitle") }
		public static var attach: String { tr("chat.attach") }
		public static var scrollToBottom: String { tr("chat.scrollToBottom") }
		public static var attachPhotos: String { tr("chat.attachPhotos") }
		public static var attachFiles: String { tr("chat.attachFiles") }
		public static var attachCamera: String { tr("chat.attachCamera") }
		public static var attachFilesHint: String { tr("chat.attachFilesHint") }
		public static var attachSkills: String { tr("chat.attachSkills") }
		public static var attachSkillsHint: String { tr("chat.attachSkillsHint") }
		public static var attachRecent: String { tr("chat.attachRecent") }
		public static var cameraUnavailable: String { tr("chat.cameraUnavailable") }
		public static var dictate: String { tr("chat.dictate") }
		public static var dictationDone: String { tr("chat.dictationDone") }
		public static var dictationListening: String { tr("chat.dictationListening") }
		public static var dictationDenied: String { tr("chat.dictationDenied") }
		public static var dictationUnavailable: String { tr("chat.dictationUnavailable") }
		public static func attachTooLarge(_ name: String) -> String { tr("chat.attachTooLarge \(name)") }
		public static func attachTooMany(_ n: Int) -> String { tr("chat.attachTooMany \(n)") }
		public static func removeAttachment(_ name: String) -> String { tr("chat.removeAttachment \(name)") }
		public static var model: String { tr("chat.model") }
		public static var modelsLoading: String { tr("chat.modelsLoading") }
		public static var modelFavorites: String { tr("chat.modelFavorites") }
		public static var modelFavoritesEmpty: String { tr("chat.modelFavoritesEmpty") }
		public static var modelFavoriteAdd: String { tr("chat.modelFavoriteAdd") }
		public static var modelFavoriteRemove: String { tr("chat.modelFavoriteRemove") }
		public static var modelSearch: String { tr("chat.modelSearch") }
		public static var thinkingLevel: String { tr("chat.thinkingLevel") }

		/// Known provider effort values get a name; anything else shows as the desktop sent it.
		public static func level(_ value: String) -> String {
			switch value {
			case "off": tr("chat.level.off")
			case "none": tr("chat.level.none")
			case "minimal": tr("chat.level.minimal")
			case "low": tr("chat.level.low")
			case "medium": tr("chat.level.medium")
			case "high": tr("chat.level.high")
			case "xhigh": tr("chat.level.xhigh")
			case "max": tr("chat.level.max")
			default: value
			}
		}

		public static var questionNext: String { tr("chat.questionNext") }
		public static var questionMultiHint: String { tr("chat.questionMultiHint") }
		public static var questionOther: String { tr("chat.questionOther") }
		public static var questionOtherPlaceholder: String { tr("chat.questionOtherPlaceholder") }
		public static func questionTab(_ n: Int) -> String { tr("chat.questionTab \(n)") }
		public static var questionSubmit: String { tr("chat.questionSubmit") }
		public static var loadingHistory: String { tr("chat.loadingHistory") }
		public static var loadFailed: String { tr("chat.loadFailed") }
		public static var updateFailed: String { tr("chat.updateFailed") }
		public static var waitingForLink: String { tr("chat.waitingForLink") }
		public static var errorPrefix: String { tr("chat.errorPrefix") }
		public static var compacted: String { tr("chat.compacted") }
	}

	/// The swarm card and its member list (docs/swarm/ui.md「文案」).
	public enum Swarm {
		public static var title: String { tr("swarm.title") }
		public static var working: String { tr("swarm.working") }
		public static var waiting: String { tr("swarm.waiting") }
		public static var idle: String { tr("swarm.idle") }
		public static var queued: String { tr("swarm.queued") }
		public static var blockedState: String { tr("swarm.blockedState") }
		public static var retired: String { tr("swarm.retired") }
		public static var paused: String { tr("swarm.paused") }
		public static func busy(_ n: Int) -> String { tr("swarm.busy \(n)") }
		public static func blocked(_ n: Int) -> String { tr("swarm.blocked \(n)") }
		public static func workers(_ n: Int) -> String { tr("swarm.workers \(n)") }
		public static func pausedSummary(_ n: Int) -> String { tr("swarm.pausedSummary \(n)") }
		public static func more(_ n: Int) -> String { tr("swarm.more \(n)") }
		public static func retiredGroup(_ n: Int) -> String { tr("swarm.retiredGroup \(n)") }
		public static func retry(_ used: Int, _ max: Int) -> String { tr("swarm.retry \(used) \(max)") }
		public static func waitingDetail(_ what: String, _ minutes: Int) -> String { tr("swarm.waitingDetail \(what) \(minutes)") }
		public static var browser: String { tr("swarm.browser") }
		public static func syncConflict(_ files: Int) -> String { tr("swarm.syncConflict \(files)") }
		public static var requestFailed: String { tr("swarm.requestFailed") }
		public static var noticeEnding: String { tr("swarm.noticeEnding") }
		public static var noticeRestart: String { tr("swarm.noticeRestart") }
		public static var showMembers: String { tr("swarm.showMembers") }
		public static var overview: String { tr("swarm.overview") }
		public static var board: String { tr("swarm.board") }
		public static var hive: String { tr("swarm.hive") }
		public static var landings: String { tr("swarm.landings") }
		public static var queen: String { tr("swarm.queen") }
		public static var queenThinking: String { tr("swarm.queenThinking") }
		public static var queenStandby: String { tr("swarm.queenStandby") }
		public static var everyone: String { tr("swarm.everyone") }
		public static var you: String { tr("swarm.you") }
		public static var goal: String { tr("swarm.goal") }
		public static var noGoal: String { tr("swarm.noGoal") }
		public static var tasks: String { tr("swarm.tasks") }
		public static var noTasks: String { tr("swarm.noTasks") }
		public static func progress(_ done: Int, _ total: Int) -> String { tr("swarm.progress \(done) \(total)") }
		public static var taskPending: String { tr("swarm.taskPending") }
		public static var taskInProgress: String { tr("swarm.taskInProgress") }
		public static var taskDone: String { tr("swarm.taskDone") }
		public static var taskCancelled: String { tr("swarm.taskCancelled") }
		public static var todos: String { tr("swarm.todos") }
		public static var brief: String { tr("swarm.brief") }
		public static var openRecord: String { tr("swarm.openRecord") }
		public static var notStarted: String { tr("swarm.notStarted") }
		public static var sharedFolder: String { tr("swarm.sharedFolder") }
		public static var sharedFolderHint: String { tr("swarm.sharedFolderHint") }
		public static var ownedPaths: String { tr("swarm.ownedPaths") }
		public static var kindReadonly: String { tr("swarm.kindReadonly") }
		public static var kindVerifier: String { tr("swarm.kindVerifier") }
		public static func unlanded(_ files: Int) -> String { tr("swarm.unlanded \(files)") }
		public static var intentQuestion: String { tr("swarm.intentQuestion") }
		public static var intentInform: String { tr("swarm.intentInform") }
		public static var intentReply: String { tr("swarm.intentReply") }
		public static func eventLanded(_ worker: String, _ files: Int) -> String { tr("swarm.eventLanded \(worker) \(files)") }
		public static func eventDiscarded(_ worker: String) -> String { tr("swarm.eventDiscarded \(worker)") }
		public static func eventRetired(_ worker: String) -> String { tr("swarm.eventRetired \(worker)") }
		public static func eventConflict(_ worker: String, _ files: Int) -> String { tr("swarm.eventConflict \(worker) \(files)") }
		public static func eventDirective(_ worker: String, _ excerpt: String) -> String { tr("swarm.eventDirective \(worker) \(excerpt)") }
		public static var noPosts: String { tr("swarm.noPosts") }
		public static var newPosts: String { tr("swarm.newPosts") }
		public static var loadOlder: String { tr("swarm.loadOlder") }
		public static var showMore: String { tr("swarm.showMore") }
		public static var showLess: String { tr("swarm.showLess") }
		public static func files(_ n: Int) -> String { tr("swarm.files \(n)") }
		public static func moreFiles(_ n: Int) -> String { tr("swarm.moreFiles \(n)") }
		public static var verified: String { tr("swarm.verified") }
		public static var outdated: String { tr("swarm.outdated") }
		public static var discarded: String { tr("swarm.discarded") }
		public static var undo: String { tr("swarm.undo") }
		public static var restore: String { tr("swarm.restore") }
		public static var undone: String { tr("swarm.undone") }
		public static var restored: String { tr("swarm.restored") }
		public static var undoTitle: String { tr("swarm.undoTitle") }
		public static var undoMessage: String { tr("swarm.undoMessage") }
		public static var pause: String { tr("swarm.pause") }
		public static var resume: String { tr("swarm.resume") }
		public static var end: String { tr("swarm.end") }
		public static var endTitle: String { tr("swarm.endTitle") }
		public static var endMessage: String { tr("swarm.endMessage") }
		public static var unlandedTitle: String { tr("swarm.unlandedTitle") }
		public static var unlandedMessage: String { tr("swarm.unlandedMessage") }
		public static var landAll: String { tr("swarm.landAll") }
		public static var discardAll: String { tr("swarm.discardAll") }
		public static var decide: String { tr("swarm.decide") }
		public static var decideUnlanded: String { tr("swarm.decideUnlanded") }
		public static var decideRestart: String { tr("swarm.decideRestart") }
		public static func endedSummary(_ n: Int) -> String { tr("swarm.endedSummary \(n)") }
		public static var pickSwarm: String { tr("swarm.pickSwarm") }
		public static func latestSwarm(_ time: String) -> String { tr("swarm.latestSwarm \(time)") }
		public static func earlierSwarm(_ time: String) -> String { tr("swarm.earlierSwarm \(time)") }
		public static var actionFailed: String { tr("swarm.actionFailed") }
		public static var loadFailed: String { tr("swarm.loadFailed") }
		public static var recordEmpty: String { tr("swarm.recordEmpty") }
		public static var openPanel: String { tr("swarm.openPanel") }
	}

	public enum Notify {
		public static var needsInput: String { tr("notify.needsInput") }
		public static func needsInputDetail(_ question: String) -> String { tr("notify.needsInputDetail \(question)") }
		public static var finished: String { tr("notify.finished") }
		public static var failed: String { tr("notify.failed") }
	}

	public enum Activity {
		public static var waiting: String { tr("activity.waiting") }
		public static var running: String { tr("activity.running") }
		public static func others(_ n: Int) -> String { tr("activity.others \(n)") }
		public static var allDone: String { tr("activity.allDone") }
		public static var finished: String { tr("activity.finished") }
		public static var failed: String { tr("activity.failed") }
		public static var stopped: String { tr("activity.stopped") }
		public static var stale: String { tr("activity.stale") }
		public static var openToAnswer: String { tr("activity.openToAnswer") }
		public static func answering(_ choice: String) -> String { tr("activity.answering \(choice)") }
	}

	/// The paired computer's screen, seen and operated from the phone (ADR-0140).
	public enum Remote {
		public static var title: String { tr("remote.title") }
		public static var hint: String { tr("remote.hint") }
		public static var notAllowed: String { tr("remote.notAllowed") }
		public static var offline: String { tr("remote.offline") }
		public static var noRelay: String { tr("remote.noRelay") }
		public static var updateDesktop: String { tr("remote.updateDesktop") }
		public static var connecting: String { tr("remote.connecting") }
		public static var noDirectRoute: String { tr("remote.noDirectRoute") }
		public static var screenPermission: String { tr("remote.screenPermission") }
		public static var inputPermission: String { tr("remote.inputPermission") }
		public static var inputUnsupported: String { tr("remote.inputUnsupported") }
		public static var unavailable: String { tr("remote.unavailable") }
		public static var keyboard: String { tr("remote.keyboard") }
		public static var hideKeyboard: String { tr("remote.hideKeyboard") }
		public static var rotate: String { tr("remote.rotate") }
		public static var modifierOn: String { tr("remote.modifierOn") }
		public static var modifierLocked: String { tr("remote.modifierLocked") }
		public static var details: String { tr("remote.details") }
		public static var routeLan: String { tr("remote.routeLan") }
		public static var routeInternet: String { tr("remote.routeInternet") }
		public static var routeRelayed: String { tr("remote.routeRelayed") }
		public static var routeVpn: String { tr("remote.routeVpn") }
		public static var routeDirect: String { tr("remote.routeDirect") }
		public static func roundTrip(_ ms: Int) -> String { tr("remote.roundTrip \(ms)") }
		public static func pictureDelay(_ ms: Int) -> String { tr("remote.pictureDelay \(ms)") }
		public static func framesPerSecond(_ fps: Int) -> String { tr("remote.framesPerSecond \(fps)") }
	}

	public enum Settings {
		public static var title: String { tr("settings.title") }
		public static var computers: String { tr("settings.computers") }
		public static var currentComputer: String { tr("settings.currentComputer") }
		public static var switchComputerHint: String { tr("settings.switchComputerHint") }
		public static var rescan: String { tr("settings.rescan") }
		public static var scanToConnect: String { tr("settings.scanToConnect") }
		public static var latency: String { tr("settings.latency") }
		public static var viaLan: String { tr("settings.viaLan") }
		public static var viaRelay: String { tr("settings.viaRelay") }
		public static var viaP2p: String { tr("settings.viaP2p") }
		public static var load: String { tr("settings.load") }
		public static func loadValue(_ n: Int) -> String { tr("settings.loadValue \(n)") }
		public static var loadIdle: String { tr("settings.loadIdle") }
		public static var liveThinking: String { tr("settings.liveThinking") }
		public static var haptics: String { tr("settings.haptics") }
		public static var unpair: String { tr("settings.unpair") }
		public static var unpairHint: String { tr("settings.unpairHint") }
		public static var unpairConfirm: String { tr("settings.unpairConfirm") }
		public static var version: String { tr("settings.version") }
	}

	public enum Pair {
		public static var title: String { tr("pair.title") }
		public static var scanHint: String { tr("pair.scanHint") }
		public static var scanDescription: String { tr("pair.scanDescription") }
		public static var listening: String { tr("pair.listening") }
		public static var notConnected: String { tr("pair.notConnected") }
		public static var manual: String { tr("pair.manual") }
		public static var invite: String { tr("pair.invite") }
		public static var inviteCodeTitle: String { tr("pair.inviteCodeTitle") }
		public static var inviteCodeHint: String { tr("pair.inviteCodeHint") }
		public static var invitePasswordTitle: String { tr("pair.invitePasswordTitle") }
		public static var invitePasswordHint: String { tr("pair.invitePasswordHint") }
		public static var inviteCode: String { tr("pair.inviteCode") }
		public static var invitePassword: String { tr("pair.invitePassword") }
		public static var inviteNext: String { tr("pair.inviteNext") }
		public static var inviteEditCode: String { tr("pair.inviteEditCode") }
		public static var invitePaste: String { tr("pair.invitePaste") }
		public static var inviteOwnRelay: String { tr("pair.inviteOwnRelay") }
		public static var inviteRelay: String { tr("pair.inviteRelay") }
		public static var inviteNotFound: String { tr("pair.inviteNotFound") }
		public static var inviteWrongPassword: String { tr("pair.inviteWrongPassword") }
		public static var inviteUnreachable: String { tr("pair.inviteUnreachable") }
		public static var troubleshoot: String { tr("pair.troubleshoot") }
		public static var cameraDenied: String { tr("pair.cameraDenied") }
		public static var cameraUnavailable: String { tr("pair.cameraUnavailable") }
		public static var grantCamera: String { tr("pair.grantCamera") }
		public static var invalidCode: String { tr("pair.invalidCode") }
		public static var connecting: String { tr("pair.connecting") }
		public static var waitingApproval: String { tr("pair.waitingApproval") }
		public static var verificationCode: String { tr("pair.verificationCode") }
		public static var codeHint: String { tr("pair.codeHint") }
		public static var manualTitle: String { tr("pair.manualTitle") }
		public static var manualHint: String { tr("pair.manualHint") }
		public static var manualPlaceholder: String { tr("pair.manualPlaceholder") }
		public static var manualInvalid: String { tr("pair.manualInvalid") }
		public static var connect: String { tr("pair.connect") }
		public static var rejected: String { tr("pair.rejected") }
		public static var unauthorized: String { tr("pair.unauthorized") }
		public static var failed: String { tr("pair.failed") }
		public static var troubleshootTitle: String { tr("pair.troubleshootTitle") }
		public static var troubleshootItems: [String] {
			[
				tr("pair.troubleshoot.sameWifi"),
				tr("pair.troubleshoot.localNetwork"),
				tr("pair.troubleshoot.firewall"),
				tr("pair.troubleshoot.relay"),
			]
		}

		public static func describe(_ failure: PairingFailure) -> String {
			switch failure {
			case .invalidCode: invalidCode
			case .rejected: rejected
			case .unauthorized: unauthorized
			case .invalidEndpoint: manualInvalid
			case .unreachable: failed
			case .inviteNotFound: inviteNotFound
			case .inviteWrongPassword: inviteWrongPassword
			case .inviteUnreachable: inviteUnreachable
			}
		}
	}
}

private func tr(_ key: String.LocalizationValue) -> String {
	String(localized: key, bundle: L10n.bundle, locale: L10n.locale)
}

public enum TimeFormat {
	public static func relative(_ timestamp: Double, now: Double = WallClock.nowMs()) -> String {
		let diff = max(0, now - timestamp)
		let minutes = Int(diff / 60_000)
		if minutes < 1 { return L10n.Common.justNow }
		if minutes < 25 { return L10n.Common.minutesAgo(minutes) }
		if minutes < 45 { return L10n.Common.halfHourAgo }
		let hours = minutes / 60
		if hours < 1 { return L10n.Common.minutesAgo(minutes) }
		if hours < 24 { return L10n.Common.hoursAgo(hours) }
		return L10n.Common.daysAgo(hours / 24)
	}

	public static func clock(_ timestamp: Double) -> String {
		let date = Date(timeIntervalSince1970: timestamp / 1000)
		let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
		return String(format: "%@ %02d:%02d", L10n.Common.today, parts.hour ?? 0, parts.minute ?? 0)
	}
}
