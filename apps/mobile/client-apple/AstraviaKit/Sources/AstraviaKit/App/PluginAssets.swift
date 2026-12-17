import CryptoKit
import Foundation

/// Why a plugin view cannot be shown, in terms the card can act on (ADR-0173).
nonisolated public enum PluginViewError: Error, Equatable, Sendable {
	/// The desktop does not declare `pluginViews`.
	case unsupportedDesktop
	case offline
	case notFound
	/// The plugin changed on the desktop since the view list was read.
	case stale
	case tooLarge
	/// The plugin is not active on the desktop right now; trying again may work.
	case busy
	/// The desktop answered with a reason, e.g. the plugin's own permission error.
	case failed(String)

	public static func from(_ error: Error) -> PluginViewError {
		if let error = error as? PluginViewError { return error }
		if error is LinkOfflineError { return .offline }
		guard let error = error as? RemoteRequestError else { return .failed(error.localizedDescription) }
		switch error.code {
		case .notFound: return .notFound
		case .fileChanged: return .stale
		case .tooLarge: return .tooLarge
		case .busy: return .busy
		case .transportClosed, .requestTimeout: return .offline
		default: return .failed(error.message)
		}
	}

	public var message: String {
		switch self {
		case .unsupportedDesktop: "unsupported desktop"
		case .offline: "desktop is offline"
		case .notFound: "not found"
		case .stale: "plugin changed"
		case .tooLarge: "too large"
		case .busy: "plugin is busy"
		case let .failed(message): message
		}
	}
}

/// A file of the view host page or of a plugin, named the way the page asks for it.
nonisolated public struct PluginAssetRef: Hashable, Sendable {
	/// Nil for a host page file.
	public var pluginId: String?
	/// The host version, or the plugin's revision.
	public var revision: String
	public var path: String

	public init(pluginId: String?, revision: String, path: String) {
		self.pluginId = pluginId
		self.revision = revision
		self.path = path
	}

	/// Reads `/host/<hostVersion>/<path>` and `/plugins/<pluginId>/<revision>/<path>`. Anything
	/// else, an empty piece or a `..` or `.` piece is not a file the page may ask for.
	public init?(urlPath: String) {
		let pieces = urlPath.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
		guard urlPath.hasPrefix("/"), let scope = pieces.first else { return nil }
		let pluginId: String?
		let revision: String
		var path: [String]
		switch scope {
		case "host":
			guard pieces.count >= 2 else { return nil }
			pluginId = nil
			revision = pieces[1]
			path = Array(pieces.dropFirst(2))
			// `/host/<v>/` is the page itself.
			if path.isEmpty || path == [""] { path = ["index.html"] }
		case "plugins":
			guard pieces.count >= 4 else { return nil }
			pluginId = pieces[1]
			revision = pieces[2]
			path = Array(pieces.dropFirst(3))
		default:
			return nil
		}
		let named = path + [revision] + (pluginId.map { [$0] } ?? [])
		guard !named.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." || $0.contains("\\") }) else { return nil }
		self.pluginId = pluginId
		self.revision = revision
		self.path = path.joined(separator: "/")
	}

	var request: RemotePluginAssetRequest {
		RemotePluginAssetRequest(pluginId: pluginId, revision: revision, path: path)
	}
}

/// A file fetched from the desktop, ready for the web view.
nonisolated public struct PluginAsset: Equatable, Sendable {
	public var data: Data
	public var mimeType: String

	public init(data: Data, mimeType: String) {
		self.data = data
		self.mimeType = mimeType
	}
}

/// What a web view's request for `astravia-view://app/...` is answered from: the files the
/// desktop serves for the view host page and the plugins, kept on disk by version.
///
/// A file already on disk is returned as it is. Otherwise it is fetched chunk by chunk with
/// `plugin.asset`, written atomically so a half-fetched file never counts, and several
/// requests for the same file share one fetch. `chunkBytes` caps a chunk on a channel that
/// cannot carry the desktop's default size (see `RemoteFileReader.chunkBytes(on:)`). The desktop answering `file_changed` means the
/// version the phone holds is out of date: `onStale` asks for the view list again.
public actor PluginAssetCache {
	public typealias Fetch = @Sendable (RemotePluginAssetRequest) async throws -> RemotePluginAssetChunk

	/// Largest file kept; a plugin bundle's biggest chunk is far below it.
	public static let maxBytes = 32 * 1024 * 1024

	private let directory: URL
	private let fetch: Fetch
	private let onStale: @Sendable () -> Void
	private let chunkBytes: @Sendable () async -> Int?
	private var inflight: [PluginAssetRef: Task<PluginAsset, Error>] = [:]

	public init(directory: URL, fetch: @escaping Fetch, onStale: @escaping @Sendable () -> Void = {}, chunkBytes: @escaping @Sendable () async -> Int? = { nil }) {
		self.directory = directory
		self.fetch = fetch
		self.onStale = onStale
		self.chunkBytes = chunkBytes
	}

	public func asset(_ ref: PluginAssetRef) async throws -> PluginAsset {
		if let cached = read(ref) { return cached }
		if let running = inflight[ref] { return try await running.value }
		let task = Task { [self] in
			defer { inflight[ref] = nil }
			let asset = try await download(ref)
			store(asset, for: ref)
			return asset
		}
		inflight[ref] = task
		return try await task.value
	}

	/// Drops every version that is not the current host page build or one of the listed plugin
	/// revisions, so an upgrade does not leave the old files behind.
	public func retain(_ views: RemotePluginViews) {
		var keep: [String: Set<String>] = ["host": [Self.component(views.hostVersion)]]
		for view in views.views {
			keep["plugins/" + Self.component(view.plugin.id), default: []].insert(Self.component(view.plugin.revision))
		}
		let files = FileManager.default
		for scope in ["host"] + scopes(under: "plugins") {
			let scopeURL = directory.appending(path: scope, directoryHint: .isDirectory)
			guard let revisions = try? files.contentsOfDirectory(atPath: scopeURL.path) else { continue }
			let wanted = keep[scope] ?? []
			for revision in revisions where !wanted.contains(revision) {
				try? files.removeItem(at: scopeURL.appending(path: revision))
			}
			if wanted.isEmpty { try? files.removeItem(at: scopeURL) }
		}
	}

	/// Removes everything kept on disk.
	public func removeAll() {
		try? FileManager.default.removeItem(at: directory)
	}

	// MARK: Fetching

	private func download(_ ref: PluginAssetRef) async throws -> PluginAsset {
		var data = Data()
		var size = -1
		var mimeType = "application/octet-stream"
		repeat {
			let chunk: RemotePluginAssetChunk
			do {
				var request = ref.request
				request.offset = data.count
				// Asked before every chunk, since the link can change channel mid-file.
				request.length = await chunkBytes()
				chunk = try await fetch(request)
			} catch {
				let failure = PluginViewError.from(error)
				if failure == .stale { onStale() }
				throw failure
			}
			guard chunk.offset == data.count else { throw PluginViewError.failed("out of order chunk") }
			if size < 0 {
				guard chunk.size <= Self.maxBytes else { throw PluginViewError.tooLarge }
				size = chunk.size
				mimeType = chunk.mimeType
				data.reserveCapacity(size)
			}
			// An empty chunk before the end would loop forever, and a longer one means the file moved under us.
			guard !chunk.data.isEmpty || data.count >= size, data.count + chunk.data.count <= size else {
				throw PluginViewError.failed("bad chunk")
			}
			data.append(chunk.data)
		} while data.count < size
		return PluginAsset(data: data, mimeType: PluginMime.of(path: ref.path) ?? mimeType)
	}

	// MARK: Disk

	/// Names that are safe as one file name whatever the desktop sent: letters, digits and `._-`
	/// stay, everything else is percent-encoded, and a dot-only name never stands alone.
	static func component(_ text: String) -> String {
		let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
		let encoded = text.addingPercentEncoding(withAllowedCharacters: allowed) ?? "_"
		if encoded.isEmpty || encoded.allSatisfy({ $0 == "." }) { return "%" + encoded }
		return String(encoded.prefix(120))
	}

	private func fileURL(_ ref: PluginAssetRef) -> URL {
		let scope = ref.pluginId.map { "plugins/" + Self.component($0) } ?? "host"
		let name = SHA256.hash(data: Data(ref.path.utf8)).map { String(format: "%02x", $0) }.joined()
		return directory.appending(path: scope, directoryHint: .isDirectory)
			.appending(path: Self.component(ref.revision), directoryHint: .isDirectory)
			.appending(path: name)
	}

	private func scopes(under folder: String) -> [String] {
		let names = (try? FileManager.default.contentsOfDirectory(atPath: directory.appending(path: folder).path)) ?? []
		return names.map { "\(folder)/\($0)" }
	}

	private func read(_ ref: PluginAssetRef) -> PluginAsset? {
		let url = fileURL(ref)
		guard let data = try? Data(contentsOf: url),
		      let mime = try? String(contentsOf: url.appendingPathExtension("mime"), encoding: .utf8)
		else { return nil }
		return PluginAsset(data: data, mimeType: mime)
	}

	/// The type goes first and the data last: a file with no type beside it is fetched again.
	private func store(_ asset: PluginAsset, for ref: PluginAssetRef) {
		let url = fileURL(ref)
		do {
			try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
			try Data(asset.mimeType.utf8).write(to: url.appendingPathExtension("mime"), options: .atomic)
			try asset.data.write(to: url, options: .atomic)
		} catch {
			// The page still gets the file; only the next load fetches it again.
		}
	}
}

/// The types a web view needs to be right for ES modules, styles, fonts and images; the desktop's
/// own answer decides for anything else.
nonisolated enum PluginMime {
	static func of(path: String) -> String? {
		let name = path.split(separator: "/").last.map(String.init) ?? path
		guard let dot = name.lastIndex(of: ".") else { return nil }
		switch name[name.index(after: dot)...].lowercased() {
		case "js", "mjs", "cjs": return "text/javascript"
		case "css": return "text/css"
		case "html", "htm": return "text/html"
		case "json", "map", "webmanifest": return "application/json"
		case "svg": return "image/svg+xml"
		case "png": return "image/png"
		case "jpg", "jpeg": return "image/jpeg"
		case "gif": return "image/gif"
		case "webp": return "image/webp"
		case "ico": return "image/x-icon"
		case "woff": return "font/woff"
		case "woff2": return "font/woff2"
		case "ttf": return "font/ttf"
		case "otf": return "font/otf"
		case "wasm": return "application/wasm"
		case "txt": return "text/plain"
		default: return nil
		}
	}
}
