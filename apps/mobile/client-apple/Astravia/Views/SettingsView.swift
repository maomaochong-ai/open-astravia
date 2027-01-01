import SwiftUI
import AstraviaKit

/// Settings as a sheet on wide iPad windows.
struct SettingsSheet: View {
	@Environment(Router.self) private var router

	var body: some View {
		NavigationStack {
			SettingsView()
				.toolbar {
					ToolbarItem(placement: .topBarTrailing) {
						Button(L10n.Common.close, systemImage: "xmark") { router.showSettings = false }
							.accessibilityIdentifier("settings.close")
					}
				}
		}
		.presentationDragIndicator(.visible)
		.presentationSizing(.page)
	}
}

struct SettingsView: View {
	@Environment(AppModel.self) private var model
	@Environment(Router.self) private var router
	@State private var unpairTargetKey: String?

	var body: some View {
		List {
			computerSection

			Section {
				Toggle(L10n.Settings.liveThinking, isOn: Binding(
					get: { model.preferences.liveThinking },
					set: { value in model.setPreferences { $0.liveThinking = value } }
				))
				Toggle(L10n.Settings.haptics, isOn: Binding(
					get: { model.preferences.haptics },
					set: { value in model.setPreferences { $0.haptics = value } }
				))
			}
			.tint(Theme.switchOn)

		if model.paired {
			Section {
				Button(L10n.Settings.unpair, role: .destructive) { unpairTargetKey = model.desktopKey }
					.frame(maxWidth: .infinity)
					.accessibilityIdentifier("settings.unpair")
			} footer: {
				Text(L10n.Settings.unpairHint)
			}
		}

			Section {
				LabeledContent(L10n.Settings.version, value: AppVersion.label(info: Bundle.main.infoDictionary))
					.accessibilityIdentifier("settings.version")
			}
		}
		.navigationTitle(L10n.Settings.title)
		.navigationBarTitleDisplayMode(.large)
		.alert(L10n.Settings.unpair, isPresented: Binding(get: { unpairTargetKey != nil }, set: { if !$0 { unpairTargetKey = nil } })) {
			Button(L10n.Common.cancel, role: .cancel) { unpairTargetKey = nil }
			Button(L10n.Settings.unpair, role: .destructive) {
				model.unpair(unpairTargetKey)
				unpairTargetKey = nil
			}
		} message: {
			Text(L10n.Settings.unpairConfirm)
		}
	}

	@ViewBuilder
	private var computerSection: some View {
		Section {
			if !model.pairedDesktops.isEmpty {
				ForEach(model.pairedDesktops, id: \.desktopIdentityKey) { desktop in
					let key = desktop.desktopIdentityKey
					let current = key == model.desktopKey
					let snapshot = current ? model.link : (model.desktopLinks[key] ?? .offline)
					Button {
						guard !current else { return }
						model.switchDesktop(to: key)
					} label: {
						HStack(spacing: 14) {
							Image(systemName: "laptopcomputer")
								.font(.system(size: 24, weight: .medium))
								.foregroundStyle(Theme.pillInk)
								.frame(width: 50, height: 50)
								.background(Theme.pill.gradient, in: .rect(cornerRadius: 13))
							VStack(alignment: .leading, spacing: 2) {
								Text(desktop.desktopName)
									.font(.body.weight(.semibold))
									.foregroundStyle(Theme.ink)
									.lineLimit(1)
								Text(linkLine(snapshot))
									.font(.subheadline)
									.foregroundStyle(.secondary)
							}
							Spacer(minLength: 8)
							if current {
								Image(systemName: "checkmark.circle.fill")
									.foregroundStyle(Theme.green)
									.accessibilityLabel(L10n.Settings.currentComputer)
							}
						}
						.contentShape(.rect)
					}
					.buttonStyle(.plain)
					.accessibilityElement(children: .combine)
					.accessibilityIdentifier(current ? "settings.computer" : "settings.computer.\(key)")
					.swipeActions(edge: .trailing, allowsFullSwipe: false) {
						Button(role: .destructive) { unpairTargetKey = key } label: {
							Label(L10n.Settings.unpair, systemImage: "trash")
						}
					}
				}
				if model.online {
					LabeledContent(L10n.Settings.latency, value: latency)
					LabeledContent(L10n.Settings.load, value: load)
				}
				if RemoteControlEntry.isOffered {
					Button { router.openRemote() } label: {
						Label(L10n.Remote.title, systemImage: "display")
					}
					.foregroundStyle(Theme.ink)
					.accessibilityIdentifier("settings.remote")
				}
				Button(L10n.Settings.rescan) { router.openPairing() }
					.foregroundStyle(Theme.ink)
					.accessibilityIdentifier("settings.rescan")
			} else if model.desktop != nil {
				if let desktop = model.desktop {
					HStack(spacing: 14) {
						Image(systemName: "laptopcomputer")
							.font(.system(size: 26, weight: .medium))
							.foregroundStyle(Theme.pillInk)
							.frame(width: 56, height: 56)
							.background(Theme.pill.gradient, in: .rect(cornerRadius: 14))
						VStack(alignment: .leading, spacing: 2) {
							Text(desktop.desktopName)
								.font(.title3.weight(.semibold))
								.lineLimit(1)
							Text(linkLine(model.link))
								.font(.subheadline)
								.foregroundStyle(.secondary)
						}
					}
					.padding(.vertical, 4)
					.accessibilityElement(children: .combine)
					.accessibilityIdentifier("settings.computer")
					if model.online {
						LabeledContent(L10n.Settings.latency, value: latency)
						LabeledContent(L10n.Settings.load, value: load)
					}
					if RemoteControlEntry.isOffered {
						Button { router.openRemote() } label: {
							Label(L10n.Remote.title, systemImage: "display")
						}
						.foregroundStyle(Theme.ink)
						.accessibilityIdentifier("settings.remote")
					}
					Button(L10n.Settings.rescan) { router.openPairing() }
						.foregroundStyle(Theme.ink)
						.accessibilityIdentifier("settings.rescan")
				}
			} else {
				Button { router.openPairing() } label: {
					Label(L10n.Settings.scanToConnect, systemImage: "qrcode.viewfinder")
				}
				.foregroundStyle(Theme.ink)
				.accessibilityIdentifier("settings.scan")
			}
		} header: {
			if model.pairedDesktops.count > 1 {
				Text(L10n.Settings.computers)
			}
		}
	}

	private func linkLine(_ link: LinkSnapshot) -> String {
		switch LinkIndicator(link) {
		case .online:
			guard let channel = link.channel else { return L10n.Common.online }
			return "\(L10n.Common.online) · \(channel.label)"
		case .connecting: return L10n.Link.connecting
		case let .reconnecting(attempt): return L10n.Link.reconnecting(attempt)
		case .offline: return L10n.Common.offline
		}
	}

	private var latency: String {
		guard let rtt = model.link.rttMs, rtt > 0 else { return "—" }
		return L10n.Link.latency(Int(rtt.rounded()))
	}

	private var load: String {
		let running = Int(model.link.desktop?.runningSessionCount ?? 0)
		return running > 0 ? L10n.Settings.loadValue(running) : L10n.Settings.loadIdle
	}
}
