import Foundation

/// The app's version as people quote it when reporting a problem: `1.0.0 (7)`.
public enum AppVersion {
	public static func label(info: [String: Any]?) -> String {
		guard let version = info?["CFBundleShortVersionString"] as? String, !version.isEmpty else { return "—" }
		guard let build = info?["CFBundleVersion"] as? String, !build.isEmpty else { return version }
		return "\(version) (\(build))"
	}
}
