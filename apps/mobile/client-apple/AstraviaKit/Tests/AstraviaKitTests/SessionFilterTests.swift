import Foundation
import Testing
@testable import AstraviaKit

@Suite struct SessionFilterTests {
	private func session(_ id: String, _ status: RemoteSessionStatus, cwd: String = "/conv", name: String = "对话", at: Double) -> RemoteSessionSummary {
		RemoteSessionSummary(id: id, projectCwd: cwd, projectName: name, title: id, updatedAt: at, status: status, live: false)
	}

	private var sessions: [RemoteSessionSummary] {
		[
			session("chat-done", .completed, at: 50),
			session("chat-ask", .waitingInput, at: 10),
			session("app-run", .running, cwd: "/code/app", name: "app", at: 40),
			session("app-think", .thinking, cwd: "/code/app", name: "app", at: 45),
			session("app-fail", .error, cwd: "/code/app", name: "app", at: 30),
			session("web-ask", .waitingInput, cwd: "/code/web", name: "web", at: 20),
			session("web-stop", .aborted, cwd: "/code/web", name: "web", at: 60),
			session("web-idle", .idle, cwd: "/code/web", name: "web", at: 5),
		]
	}

	private func ids(_ filter: SessionFilter) -> [String] {
		filter.apply(sessions, conversationCwd: "/conv").map(\.id)
	}

	@Test func groupsStatusesSoWaitingIsNotAlsoProcessing() {
		#expect(SessionStatusGroup(.waitingInput) == .waiting)
		#expect([RemoteSessionStatus.running, .thinking].map(SessionStatusGroup.init) == [.processing, .processing])
		#expect([RemoteSessionStatus.idle, .completed, .error, .aborted].map(SessionStatusGroup.init) == [.done, .done, .done, .done])
	}

	@Test func pinsWaitingSessionsAboveEverythingElseThenNewestFirst() {
		#expect(ids(SessionFilter()) == ["web-ask", "chat-ask", "web-stop", "chat-done", "app-think", "app-run", "app-fail", "web-idle"])
	}

	@Test func putsPinnedSessionsOnTopNewestPinFirstWithinTheFilter() {
		var list = sessions
		list[0].pinnedAt = 100 // chat-done
		list[6].pinnedAt = 200 // web-stop
		let all = SessionFilter().apply(list, conversationCwd: "/conv").map(\.id)
		#expect(Array(all.prefix(4)) == ["web-stop", "chat-done", "web-ask", "chat-ask"])
		let web = SessionFilter(scope: .project("/code/web")).apply(list, conversationCwd: "/conv").map(\.id)
		#expect(web == ["web-stop", "web-ask", "web-idle"], "a pin only lifts the session where the filter shows it")
	}

	@Test func narrowsByStatusAndScope() {
		#expect(ids(SessionFilter(status: .processing)) == ["app-think", "app-run"])
		#expect(ids(SessionFilter(status: .done, scope: .conversations("main"))) == ["chat-done"])
		#expect(ids(SessionFilter(status: .waiting, scope: .project("/code/web"))) == ["web-ask"])
		#expect(ids(SessionFilter(scope: .space("main"))).count == sessions.count, "without workspaces everything is in main")
	}

	@Test func isActiveOnlyWhenSomethingIsNarrowed() {
		#expect(!SessionFilter().isActive)
		#expect(SessionFilter(status: .waiting).isActive)
		#expect(SessionFilter(scope: .conversations("main")).isActive)
		var filter = SessionFilter(scope: .project("/code/app"))
		#expect(filter.isActive)
		filter.scope = .all
		#expect(!filter.isActive)
	}

	@Test func countsNoConversationsUntilTheConversationBucketIsKnown() {
		#expect(SessionFilter(scope: .conversations("main")).apply(sessions, conversationCwd: nil).isEmpty)
		#expect(SessionFilter(scope: .project("/code/web")).apply(sessions, conversationCwd: nil).count == 3)
	}

	private var spaced: [RemoteSessionSummary] {
		func make(_ id: String, cwd: String, space: String) -> RemoteSessionSummary {
			RemoteSessionSummary(id: id, projectCwd: cwd, projectName: cwd, title: id, updatedAt: 1, status: .idle, live: false, spaceId: space)
		}
		return [
			make("main-chat", cwd: "/conv", space: "main"),
			make("work-chat", cwd: "/conv", space: "work"),
			make("work-app", cwd: "/code/app", space: "work"),
			make("main-web", cwd: "/code/web", space: "main"),
		]
	}

	private func ids(_ scope: ProjectScope) -> Set<String> {
		Set(SessionFilter(scope: scope).apply(spaced, conversationCwd: "/conv").map(\.id))
	}

	@Test func scopesToAWorkspacesConversationsOrEverythingInIt() {
		#expect(ids(.conversations("work")) == ["work-chat"])
		#expect(ids(.conversations("main")) == ["main-chat"])
		#expect(ids(.space("work")) == ["work-chat", "work-app"])
		#expect(ids(.space("main")) == ["main-chat", "main-web"])
		#expect(ids(.project("/code/app")) == ["work-app"])
		#expect(ids(.all).count == 4)
	}

	@Test func fallsBackToMainForAWorkspaceTheDesktopNoLongerHas() {
		let workspaces = Workspaces([RemoteSpace(id: "work", name: "工作", icon: RemoteSpaceIcon(kind: "solar", value: "code"))])
		#expect(workspaces.normalized(.conversations("gone")) == .conversations("main"))
		#expect(workspaces.normalized(.space("gone")) == .space("main"))
		#expect(workspaces.normalized(.space("work")) == .space("work"))
		#expect(workspaces.normalized(.project("/a")) == .project("/a"))
		#expect(Workspaces().normalized(.space("work")) == .all, "all-in-workspace means nothing without workspaces")
		#expect(Workspaces().normalized(.conversations("work")) == .conversations("main"))
	}

	@Test func choosesTheWorkspaceTheSelectionIsIn() {
		let workspaces = Workspaces([RemoteSpace(id: "work", name: "工作", icon: RemoteSpaceIcon(kind: "emoji", value: "💼"))])
		let projects = [ProjectDigest(cwd: "/code/app", name: "app", sessionCount: 1, updatedAt: 1, spaceId: "work"), ProjectDigest(cwd: "/code/web", name: "web", sessionCount: 1, updatedAt: 1)]
		#expect(workspaces.selected(.all, projects: projects) == "main")
		#expect(workspaces.selected(.conversations("work"), projects: projects) == "work")
		#expect(workspaces.selected(.project("/code/app"), projects: projects) == "work")
		#expect(workspaces.selected(.project("/code/web"), projects: projects) == "main")
		#expect(workspaces.selected(.space("gone"), projects: projects) == "main")
		#expect(workspaces.projects(projects, in: "work").map(\.cwd) == ["/code/app"])
		#expect(workspaces.all.map(\.id) == ["main", "work"])
		#expect(workspaces.all[1].glyph == .text("💼"))
	}

	@Test func aSessionTargetNamesWhereAnyScopeStartsAndWhatTheDesktopIsToldOf() {
		#expect(SessionTarget(.all) == .mainConversation)
		#expect(SessionTarget(.space("work")) == .conversation(spaceId: "work"))
		#expect(SessionTarget(.project("/a")).projectCwd == "/a")
		#expect(SessionTarget.conversation(spaceId: "work").createSpaceId == "work")
		#expect(SessionTarget.mainConversation.createSpaceId == nil, "main is the default, so it is not sent")
		#expect(SessionTarget.project("/a").createSpaceId == nil)
		#expect(SessionTarget.conversation(spaceId: "gone").normalized(Workspaces()) == .mainConversation)
		#expect(SessionTarget.conversation(spaceId: "work").scope == .conversations("work"))
	}

	@Test func mapsDesktopIconsToSymbolsWithAFolderFallbackAndEmojiAsText() {
		#expect(SpaceIcons.glyph(RemoteSpaceIcon(kind: "solar", value: "rocket")) == .symbol("paperplane"))
		#expect(SpaceIcons.glyph(RemoteSpaceIcon(kind: "solar", value: "no-such-icon")) == .symbol("folder"))
		#expect(SpaceIcons.glyph(RemoteSpaceIcon(kind: "solar", value: "")) == .symbol("folder"))
		#expect(SpaceIcons.glyph(RemoteSpaceIcon(kind: "emoji", value: "🚀")) == .text("🚀"))
		#expect(SpaceIcons.glyph(RemoteSpaceIcon(kind: "emoji", value: "")) == .symbol("folder"))
	}

	@Test func readsWorkspacesAndTheirMembershipFromTheWire() {
		let spaces = RemoteAPI.readSpaces(["spaces": [
			["id": "work", "name": "工作", "icon": ["kind": "solar", "value": "code"]],
			["id": "main", "name": "dup", "icon": ["kind": "solar", "value": "home"]],
			["id": "work", "name": "again", "icon": ["kind": "solar", "value": "code"]],
			["name": "no id"],
			["id": "play", "name": "玩", "icon": ["kind": "emoji", "value": "🎮"]],
		]])
		#expect(spaces.map(\.id) == ["work", "play"])
		#expect(spaces[1].icon == RemoteSpaceIcon(kind: "emoji", value: "🎮"))
		#expect(RemoteAPI.readSpaces(["projects": []]).isEmpty, "an older desktop sends none")
		let session = RemoteAPI.readSessionSummary(["id": "s", "projectCwd": "/a", "spaceId": "work"])
		#expect(session?.spaceId == "work")
		#expect(RemoteAPI.readSessionSummary(["id": "s", "projectCwd": "/a"])?.spaceId == "main")
		let projects = RemoteAPI.readProjectSummaries(["projects": [["cwd": "/a", "spaceId": "work"], ["cwd": "/b"]]])
		#expect(projects.map(\.spaceId) == ["work", "main"])
	}

	@Test func keptListsFromBeforeWorkspacesStillDecode() throws {
		let oldSession = #"{"id":"s","projectCwd":"/a","projectName":"a","title":"t","updatedAt":1,"status":"idle","live":false}"#
		#expect(try JSONDecoder().decode(RemoteSessionSummary.self, from: Data(oldSession.utf8)).spaceId == "main")
		let oldProject = #"[{"cwd":"/a","name":"a","kind":"project","sessionCount":2}]"#
		#expect(try JSONDecoder().decode([RemoteProjectSummary].self, from: Data(oldProject.utf8)).first?.spaceId == "main")
		let session = RemoteSessionSummary(id: "s", projectCwd: "/a", projectName: "a", title: "t", updatedAt: 1, status: .idle, live: false, spaceId: "work")
		let again = try JSONDecoder().decode(RemoteSessionSummary.self, from: JSONEncoder().encode(session))
		#expect(again == session)
	}
}
