import Foundation
import WebKit

struct WorkbenchError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

// Only UUID directories created by the picker can be served. Uploads use a
// separate subtree that is never reachable through the URL handler.
struct WorkbenchStorage {
    static let processRoot: URL = {
        let manager = FileManager.default
        let root = manager.temporaryDirectory.appendingPathComponent("LiveLensStudio", isDirectory: true)
        // Remove interrupted transfers from the preceding process only.
        try? manager.removeItem(at: root)
        return root
    }()

    let root: URL
    let site: URL?
    var imports: URL { root.appendingPathComponent("imports", isDirectory: true) }
    var uploads: URL { root.appendingPathComponent("uploads", isDirectory: true) }

    init(root: URL = WorkbenchStorage.processRoot.appendingPathComponent(UUID().uuidString, isDirectory: true),
         site: URL? = Bundle.main.url(forResource: "WebDist", withExtension: nil)) {
        self.root = root
        self.site = site
    }

    func file(for url: URL) throws -> URL {
        guard url.scheme == "livelens", url.user == nil, url.password == nil, url.port == nil,
              let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath,
              path.hasPrefix("/"), !path.contains("%"), !path.contains("\\") else {
            throw URLError(.badURL)
        }
        let parts = path.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !parts.contains(where: { $0.isEmpty || $0.hasPrefix(".") }) else { throw URLError(.badURL) }
        switch url.host {
        case "app":
            guard let site else { throw URLError(.fileDoesNotExist) }
            return parts.reduce(site) { $0.appendingPathComponent($1) }
        case "media":
            guard parts.count == 2, UUID(uuidString: parts[0])?.uuidString == parts[0],
                  ["photo.JPG", "motion.MOV"].contains(parts[1]) else { throw URLError(.noPermissionsToReadFile) }
            return imports.appendingPathComponent(parts[0]).appendingPathComponent(parts[1])
        default:
            throw URLError(.unsupportedURL)
        }
    }

    private func mediaFile(_ raw: String) throws -> URL {
        guard let url = URL(string: raw), url.host == "media" else { throw URLError(.badURL) }
        return try file(for: url)
    }

    func releaseMedia(_ raw: String) async throws {
        let url = try mediaFile(raw)
        let manager = FileManager.default
        try manager.removeItem(at: url)
        let parent = url.deletingLastPathComponent()
        if try manager.contentsOfDirectory(atPath: parent.path).isEmpty {
            try? manager.removeItem(at: parent)
        }
    }

    func readMedia(_ raw: String, offset: Int, length: Int) async throws -> String {
        guard offset >= 0, (1...1_048_576).contains(length) else { throw URLError(.badURL) }
        let handle = try FileHandle(forReadingFrom: mediaFile(raw))
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(offset))
        guard let data = try handle.read(upToCount: length), data.count == length else {
            throw URLError(.cannotDecodeContentData)
        }
        return data.base64EncodedString()
    }
}

enum WebResource {
    static func mime(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html"
        case "js", "mjs": return "application/javascript"
        case "css": return "text/css"
        case "svg": return "image/svg+xml"
        case "webp": return "image/webp"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "mov": return "video/quicktime"
        case "mp4": return "video/mp4"
        case "json", "map": return "application/json"
        case "txt": return "text/plain"
        default: return "application/octet-stream"
        }
    }

    // HTTP byte ranges include the upper bound. Internally all spans are half-open.
    static func range(_ header: String?, size: Int) -> Range<Int>? {
        guard size >= 0 else { return nil }
        guard let header else { return 0..<size }
        let value = header.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard size > 0, value.hasPrefix("bytes=") else { return nil }
        let pair = value.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        guard pair.count == 2 else { return nil }
        func number(_ part: Substring) -> Int? {
            guard part.utf8.allSatisfy({ (48...57).contains($0) }) else { return nil }
            return Int(part)
        }
        if pair[0].isEmpty {
            guard let n = number(pair[1]), n > 0 else { return nil }
            return (size - min(n, size))..<size
        }
        guard let first = number(pair[0]), first < size else { return nil }
        if pair[1].isEmpty { return first..<size }
        guard let last = number(pair[1]), last >= first else { return nil }
        return first..<(min(last, size-1) + 1)
    }

    static func response(url: URL, header: String?, size: Int, options: Bool = false)
        throws -> (HTTPURLResponse, Range<Int>) {
        let span = range(header, size: size)
        var headers = [
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
            "Access-Control-Allow-Headers": "Range, Content-Type",
            "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
            "Accept-Ranges": "bytes",
            "Content-Type": mime(url.pathExtension),
            "Cache-Control": "no-store",
            "Content-Length": String(options ? 0 : (span?.count ?? 0))
        ]
        let status: Int
        if options {
            status = 204
        } else if let span {
            status = header == nil ? 200 : 206
            if status == 206 { headers["Content-Range"] = "bytes \(span.lowerBound)-\(span.upperBound-1)/\(size)" }
        } else {
            status = 416
            headers["Content-Range"] = "bytes */\(size)"
        }
        guard let response = HTTPURLResponse(url: url, statusCode: status,
                                              httpVersion: "HTTP/1.1", headerFields: headers) else {
            throw URLError(.badServerResponse)
        }
        return (response, span ?? (0..<0))
    }
}

// One bounded read at a time. Never queue the rest of the file behind a slow
// WebKit consumer, and never invoke a scheme task after its stop callback.
private actor ResourceReader {
    private var handle: FileHandle?

    func open(_ file: URL) throws -> Int {
        let input = try FileHandle(forReadingFrom: file)
        handle = input
        guard let size = Int(exactly: try input.seekToEnd()) else { throw URLError(.dataLengthExceedsMaximum) }
        return size
    }

    func read(offset: Int, count: Int) throws -> Data {
        guard let handle else { throw URLError(.cannotOpenFile) }
        try handle.seek(toOffset: UInt64(offset))
        guard let bytes = try handle.read(upToCount: count), !bytes.isEmpty else {
            throw URLError(.cannotDecodeContentData)
        }
        return bytes
    }

    func close() { try? handle?.close(); handle = nil }
}

@MainActor
final class BundleSchemeHandler: NSObject, WKURLSchemeHandler {
    private let storage: WorkbenchStorage
    private var jobs = [ObjectIdentifier: Task<Void, Never>]()

    init(storage: WorkbenchStorage) { self.storage = storage }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        let key = ObjectIdentifier(urlSchemeTask)
        let request = urlSchemeTask.request
        jobs[key] = Task { [weak self, storage] in
            let reader = ResourceReader()
            do {
                try Task.checkCancellation()
                guard let url = request.url, let method = request.httpMethod,
                      ["GET", "HEAD", "OPTIONS"].contains(method) else { throw URLError(.badURL) }
                let file = try storage.file(for: url)
                let size = try await reader.open(file)
                let (response, span) = try WebResource.response(
                    url: url, header: request.value(forHTTPHeaderField: "Range"),
                    size: size, options: method == "OPTIONS"
                )
                try Task.checkCancellation()
                urlSchemeTask.didReceive(response)
                var offset = span.lowerBound
                while method == "GET", offset < span.upperBound {
                    try Task.checkCancellation()
                    let data = try await reader.read(offset: offset, count: min(256 * 1024, span.upperBound-offset))
                    try Task.checkCancellation()
                    urlSchemeTask.didReceive(data)
                    offset += data.count
                }
                if !Task.isCancelled { urlSchemeTask.didFinish() }
            } catch {
                if !Task.isCancelled { urlSchemeTask.didFailWithError(error) }
            }
            self?.jobs[key] = nil
            await reader.close()
        }
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        jobs.removeValue(forKey: ObjectIdentifier(urlSchemeTask))?.cancel()
    }
}
