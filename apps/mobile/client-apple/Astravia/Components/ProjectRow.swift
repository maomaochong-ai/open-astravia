import SwiftUI
import AstraviaKit

/// A project in Home's search results.
struct ProjectRow: View {
	var project: ProjectDigest
	var workspace: String?

	var body: some View {
		HStack(spacing: 14) {
			Image(systemName: projectSymbol)
				.font(.title3.weight(.medium))
				.foregroundStyle(Theme.ink2)
				.frame(width: 44, height: 44)
				.background(Theme.card2, in: .rect(cornerRadius: 12, style: .continuous))
			VStack(alignment: .leading, spacing: 2) {
				Text(project.name)
					.font(.headline)
					.foregroundStyle(Theme.ink)
					.lineLimit(1)
				Text(Self.detail(project, workspace: workspace))
					.font(.subheadline)
					.foregroundStyle(Theme.dim)
					.lineLimit(1)
			}
		}
		.padding(.vertical, 4)
	}

	/// Its session count, and when it was last active if the phone has seen a session of it.
	/// `workspace` leads the line when results come from several workspaces.
	static func detail(_ project: ProjectDigest, workspace: String? = nil) -> String {
		let count = L10n.Home.sessionCount(project.sessionCount)
		let text = project.updatedAt > 0 ? "\(count) · \(L10n.Home.updated(TimeFormat.relative(project.updatedAt)))" : count
		return workspace.map { "\($0) · \(text)" } ?? text
	}
}
