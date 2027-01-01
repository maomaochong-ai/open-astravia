import Foundation
import Testing
@testable import AstraviaKit

@Suite struct SessionWatchTests {
	private func session(_ id: String, _ status: RemoteSessionStatus, title: String? = nil, preview: String? = nil, at: Double = 1) -> RemoteSessionSummary {
		RemoteSessionSummary(id: id, projectCwd: "/conv", projectName: "对话", title: title ?? id, preview: preview, updatedAt: at, status: status, live: true)
	}

	private func kinds(_ alerts: [SessionAlert]) -> [String: SessionAlert.Kind] {
		Dictionary(uniqueKeysWithValues: alerts.map { ($0.sessionId, $0.kind) })
	}

	@Test func announcesQuestionsFinishedTurnsAndFailures() {
		var watch = SessionWatch()
		let old = [session("q", .running), session("done", .running), session("late", .thinking), session("bad", .running), session("stop", .running)]
		let new = [session("q", .waitingInput), session("done", .completed), session("late", .idle), session("bad", .error), session("stop", .aborted)]
		let alerts = watch.update(from: old, to: new) { $0 == "q" ? "要发邮件吗？" : nil }
		#expect(kinds(alerts) == ["q": .needsInput, "done": .finished, "late": .finished, "bad": .failed])
		#expect(alerts.first { $0.sessionId == "q" }?.detail == "要发邮件吗？")
	}

	@Test func alertsCarryTheirDesktopKeyAndName() {
		var watch = SessionWatch()
		let alerts = watch.update(
			from: [session("a", .running)],
			to: [session("a", .completed)],
			desktopKey: "desktop-mac",
			desktopName: "MacBook Pro"
		)
		#expect(alerts.first?.desktopKey == "desktop-mac")
		#expect(alerts.first?.desktopName == "MacBook Pro")
	}

	@Test func staysQuietForNewSessionsAndStatusesThatAreNotNews() {
		var watch = SessionWatch()
		// Restored from the cache, then fetched: nothing was seen change.
		#expect(watch.update(from: [], to: [session("a", .waitingInput), session("b", .completed)]).isEmpty)
		// A finished turn settling to idle, a question withdrawn, work starting.
		let old = [session("a", .waitingInput), session("b", .completed), session("c", .idle), session("d", .running)]
		let new = [session("a", .idle), session("b", .idle), session("c", .running), session("d", .thinking)]
		#expect(watch.update(from: old, to: new).isEmpty)
	}

	@Test func anAnsweredQuestionThatEndsTheTurnIsFinished() {
		var watch = SessionWatch()
		let alerts = watch.update(from: [session("a", .waitingInput)], to: [session("a", .completed)])
		#expect(kinds(alerts) == ["a": .finished])
	}

	@Test func titlesFallBackToThePreview() {
		var watch = SessionWatch()
		let alerts = watch.update(from: [session("a", .running, title: " ")], to: [session("a", .completed, title: " ", preview: "帮我写周报")])
		#expect(alerts.first?.title == "帮我写周报")
	}

	@Test func digestLeadsWithTheNewestQuestionAndCountsFromWhenWorkStarted() {
		var watch = SessionWatch()
		_ = watch.update(from: [], to: [session("old", .idle, at: 1)], now: 100)
		_ = watch.update(from: [session("old", .idle, at: 1)], to: [session("old", .running, at: 150)], now: 200)
		let sessions = [session("old", .running, at: 300), session("new", .running, at: 400)]
		_ = watch.update(from: [session("old", .running, at: 150)], to: sessions, now: 500)
		let running = watch.digest(sessions)
		#expect(running.running == 2 && running.waiting == 0)
		#expect(running.headline?.sessionId == "new")
		// Busy the first time it is seen: counts from then.
		#expect(running.headline?.since == 500)
		#expect(watch.digest([session("old", .running, at: 300)]).headline?.since == 200)

		let asking = [session("old", .waitingInput, at: 300), session("new", .running, at: 400)]
		let digest = watch.digest(asking)
		#expect(digest.waiting == 1 && digest.running == 1)
		#expect(digest.headline?.sessionId == "old")
		#expect(digest.headline?.waiting == true)
	}

	@Test func digestIsIdleWhenNothingIsBusy() {
		let digest = SessionWatch().digest([session("a", .completed), session("b", .aborted)])
		#expect(digest == .idle)
		#expect(!digest.busy)
	}

	@Test func digestListsTheNextSessionsQuestionsFirstAndCountsTheRest() {
		let digest = SessionWatch().digest([
			session("run1", .running, at: 5), session("ask1", .waitingInput, at: 1), session("run2", .thinking, at: 9),
			session("ask2", .waitingInput, at: 3), session("done", .completed, at: 10),
		])
		#expect(digest.headline?.sessionId == "ask2")
		#expect(digest.others == [.init(title: "ask1", waiting: true), .init(title: "run2", waiting: false)])
		#expect(digest.hidden == 1)
		#expect(SessionWatch().digest([session("a", .running)]).hidden == 0)
	}

	@Test func digestNamesTheProjectButNotForConversations() {
		let sessions = [session("a", .running)]
		#expect(SessionWatch().digest(sessions, conversationCwd: "/conv").headline?.project == nil)
		#expect(SessionWatch().digest(sessions, conversationCwd: "/other").headline?.project == "对话")
	}

	@Test func digestCutsLongTitles() {
		let digest = SessionWatch().digest([session("a", .running, title: String(repeating: "长", count: 500))])
		#expect(digest.headline?.title.count == 80)
	}

	@Test(arguments: [
		(RemoteSessionStatus.running, RemoteSessionStatus.completed, LiveDigest.Ended.Outcome.finished),
		(.running, .idle, .finished),
		(.running, .error, .failed),
		(.running, .aborted, .stopped),
		(.waitingInput, .idle, .stopped),
	])
	func digestTellsHowTheLastSessionEnded(from: RemoteSessionStatus, to: RemoteSessionStatus, outcome: LiveDigest.Ended.Outcome) {
		var watch = SessionWatch()
		_ = watch.update(from: [], to: [session("a", from, at: 1)], now: 1000)
		_ = watch.update(from: [session("a", from, at: 1)], to: [session("a", to, at: 2)], now: 61000)
		let ended = watch.digest([session("a", to, at: 2)]).ended
		#expect(ended?.outcome == outcome)
		#expect(ended?.took == 60000)
		// Not while something else is still busy.
		#expect(watch.digest([session("a", to), session("b", .running)]).ended == nil)
	}
}

@Suite struct SessionLinkTests {
	@Test func roundTripsASessionIdAndIgnoresOtherLinks() throws {
		let url = SessionLink.url("a b/c?d")
		#expect(url.absoluteString.hasPrefix("astravia://session?id="))
		#expect(SessionLink.sessionId(url) == "a b/c?d")
		#expect(SessionLink.sessionId(try #require(URL(string: "astravia://pair?v=2"))) == nil)
		#expect(SessionLink.sessionId(try #require(URL(string: "astravia://session"))) == nil)
		#expect(SessionLink.sessionId(try #require(URL(string: "https://session?id=x"))) == nil)
	}
}

@Suite struct LiveQuestionTests {
	private func request(_ items: [RemoteQuestionItem]) -> RemoteQuestionRequest {
		RemoteQuestionRequest(requestId: "q1", questions: items)
	}

	private func item(_ labels: [String], multi: Bool = false, question: String = "继续吗？") -> RemoteQuestionItem {
		RemoteQuestionItem(question: question, header: "确认", options: labels.map { RemoteQuestionOption(label: $0, description: "") }, multiSelect: multi)
	}

	@Test func offersOneSingleChoiceQuestionWithAFewShortOptions() throws {
		let live = try #require(LiveQuestion(request([item(["继续", "先停下"])])))
		#expect(live.requestId == "q1")
		#expect(live.question == "继续吗？")
		#expect(live.options == ["继续", "先停下"])
	}

	@Test func leavesEverythingElseToTheApp() {
		#expect(LiveQuestion(request([item(["发", "不发"], multi: true)])) == nil)
		#expect(LiveQuestion(request([item(["是", "否"]), item(["产品", "测试"])])) == nil)
		#expect(LiveQuestion(request([item(["一", "二", "三", "四"])])) == nil)
		#expect(LiveQuestion(request([item([])])) == nil)
		#expect(LiveQuestion(request([item([String(repeating: "长", count: 41), "短"])])) == nil)
	}

	@Test func cutsALongQuestionForDisplayButAnswersTheWholeOne() throws {
		let long = String(repeating: "问", count: 300)
		let live = try #require(LiveQuestion(request([item(["好"], question: long)])))
		#expect(live.question == long)
		#expect(live.text.count == 160)
	}

	@Test func digestCarriesTheQuestionOfTheWaitingLead() {
		let sessions = [
			RemoteSessionSummary(id: "a", projectCwd: "/c", projectName: "c", title: "a", updatedAt: 2, status: .waitingInput, live: true),
			RemoteSessionSummary(id: "b", projectCwd: "/c", projectName: "c", title: "b", updatedAt: 1, status: .running, live: true),
		]
		let digest = SessionWatch().digest(sessions) { $0 == "a" ? request([item(["继续", "先停下"])]) : nil }
		#expect(digest.headline?.question?.options == ["继续", "先停下"])
		#expect(SessionWatch().digest(sessions).headline?.question == nil)
	}
}
