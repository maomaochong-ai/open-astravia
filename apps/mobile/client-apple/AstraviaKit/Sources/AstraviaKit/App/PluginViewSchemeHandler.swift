import Foundation
import WebKit
import os

private let log = Logger(subsystem: "com.astravia.mobile", category: "plugin-view")

/// Answers the plugin view page's requests for `astravia-view://app/...` from the desktop's files
/// (ADR-0173): the host page under `/host/<version>/` and a plugin's files under
/// `/plugins/<id>/<revision>/`. Every file comes through `PluginAssetCache`, so it is on disk after the
/// first load and several requests for one file share one fetch.
public final class PluginViewSchemeHandler: NSObject, WKURLSchemeHandler {
	public static let scheme = "astravia-view"

	/// The cache is looked up at each request: pairing another desktop replaces it.
	private let cache: () -> PluginAssetCache
	/// Requests WebKit has not stopped. A task WebKit stopped must not be answered: it raises.
	private var running: [ObjectIdentifier: Task<Void, Never>] = [:]

	public init(cache: @escaping () -> PluginAssetCache) {
		self.cache = cache
	}

	/// The page's URL for a host version.
	public static func hostPage(_ hostVersion: String) -> URL? {
		var components = URLComponents()
		components.scheme = scheme
		components.host = "app"
		components.path = "/host/\(hostVersion)/index.html"
		return components.url
	}

	public func webView(_ webView: WKWebView, start urlSchemeTask: any WKURLSchemeTask) {
		let id = ObjectIdentifier(urlSchemeTask as AnyObject)
		guard let url = urlSchemeTask.request.url, let ref = PluginAssetRef(urlPath: url.path) else {
			finish(urlSchemeTask, status: 404, body: Data())
			return
		}
		running[id] = Task { [weak self] in
			guard let self else { return }
			defer { running[id] = nil }
			do {
				let asset = try await cache().asset(ref)
				try Task.checkCancellation()
				finish(urlSchemeTask, status: 200, body: asset.data, mimeType: asset.mimeType)
			} catch {
				// WebKit stopped the request while it was fetched: answering it now would raise.
				guard !Task.isCancelled else { return }
				let failure = PluginViewError.from(error)
				log.error("\(ref.path, privacy: .public) failed: \(failure.message, privacy: .public)")
				// A missing file is the page's to handle; any other failure fails the load, so the card can say so.
				if failure == .notFound {
					finish(urlSchemeTask, status: 404, body: Data())
				} else {
					urlSchemeTask.didFailWithError(URLError(.cannotLoadFromNetwork))
				}
			}
		}
	}

	public func webView(_ webView: WKWebView, stop urlSchemeTask: any WKURLSchemeTask) {
		running.removeValue(forKey: ObjectIdentifier(urlSchemeTask as AnyObject))?.cancel()
	}

	private func finish(_ task: any WKURLSchemeTask, status: Int, body: Data, mimeType: String = "text/plain") {
		let textual = mimeType.hasPrefix("text/") || mimeType == "application/json" || mimeType == "image/svg+xml"
		let headers = [
			"Content-Type": textual ? "\(mimeType); charset=utf-8" : mimeType,
			"Content-Length": String(body.count),
			"Cache-Control": "no-store",
		]
		guard let url = task.request.url, let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else {
			task.didFailWithError(URLError(.badServerResponse))
			return
		}
		task.didReceive(response)
		task.didReceive(body)
		task.didFinish()
	}
}
