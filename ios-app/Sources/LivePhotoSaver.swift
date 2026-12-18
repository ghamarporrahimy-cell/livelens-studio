import Foundation
import Photos
import CoreLocation

struct UploadItem {
    let name: String
    let size: Int

    init(name: String, size: Int) throws {
        guard size > 0, name.utf8.count <= 240, !name.hasPrefix("."),
              !name.contains("/"), !name.contains("\\"),
              name.rangeOfCharacter(from: .controlCharacters) == nil else {
            throw WorkbenchError("文件名或文件长度无效。")
        }
        self.name = name
        self.size = size
    }
}

// All mutations are serialized by LivePhotoSaver. A session owns its folder
// until Photos or the system share sheet signals completion.
final class UploadSession {
    let id: String
    let directory: URL
    let urls: [URL]
    let share: Bool
    private let items: [UploadItem]
    private var handles = [FileHandle]()
    private var current = 0
    private var written = 0
    private var cleaned = false

    init(root: URL, items: [UploadItem], share: Bool) throws {
        let suffixes = items.map { ($0.name as NSString).pathExtension.uppercased() }
        if share {
            guard suffixes.count == 1, ["JPG", "MOV", "ZIP"].contains(suffixes[0]) else {
                throw WorkbenchError("请选择一个 JPG、MOV 或 ZIP 文件。")
            }
        } else {
            guard suffixes == ["JPG"] || suffixes == ["JPG", "MOV"],
                  items.count == 1 || (items[0].name as NSString).deletingPathExtension
                    == (items[1].name as NSString).deletingPathExtension else {
                throw WorkbenchError("需要单张 JPG 或同名 JPG 与 MOV。")
            }
        }
        let identifier = UUID().uuidString
        let folder = root.appendingPathComponent(identifier, isDirectory: true)
        self.id = identifier
        self.directory = folder
        self.urls = items.map { folder.appendingPathComponent($0.name) }
        self.items = items
        self.share = share
        let manager = FileManager.default
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        do {
            for url in urls {
                guard manager.createFile(atPath: url.path, contents: nil) else {
                    throw WorkbenchError("无法创建临时文件，请检查剩余空间。")
                }
                handles.append(try FileHandle(forWritingTo: url))
            }
        } catch {
            cleanUp()
            throw error
        }
    }

    @discardableResult
    func append(index: Int, offset: Int, data: Data) throws -> Int {
        guard !cleaned, index == current, index < items.count, offset == written,
              (1...1_048_576).contains(data.count), data.count <= items[index].size-written else {
            throw WorkbenchError("分块顺序或长度不正确。")
        }
        try handles[index].write(contentsOf: data)
        written += data.count
        let acknowledged = written
        if written == items[index].size {
            try handles[index].close()
            current += 1
            written = 0
        }
        return acknowledged
    }

    func verify() throws {
        guard !cleaned, current == items.count else { throw WorkbenchError("文件尚未传输完成。") }
        let manager = FileManager.default
        for (url, item) in zip(urls, items) {
            let attributes = try manager.attributesOfItem(atPath: url.path)
            let type = attributes[.type] as? FileAttributeType
            let fileSize = (attributes[.size] as? NSNumber)?.intValue
            guard type == .typeRegular, fileSize == item.size, item.size > 0 else {
                throw WorkbenchError("\(item.name) 文件不存在或长度不正确。")
            }
        }
    }

    func cleanUp() {
        guard !cleaned else { return }
        cleaned = true
        for handle in handles.dropFirst(current) { try? handle.close() }
        handles.removeAll()
        try? FileManager.default.removeItem(at: directory)
    }

    deinit { cleanUp() }
}

struct AssetDetails {
    let date: Date?
    let location: CLLocation?

    init(message: [String: Any]) throws {
        if let timestamp = message["creationDate"] as? String {
            guard let date = ISO8601DateFormatter().date(from: timestamp) else {
                throw WorkbenchError("无法解析拍摄时间。")
            }
            self.date = date
        } else { date = nil }
        if let lat = message["latitude"] as? Double, let lon = message["longitude"] as? Double {
            guard (-90...90).contains(lat), (-180...180).contains(lon) else {
                throw WorkbenchError("拍摄地点超出范围。")
            }
            location = CLLocation(latitude: lat, longitude: lon)
        } else { location = nil }
    }
}

actor LivePhotoSaver {
    private let root: URL
    private var current: UploadSession?

    init(storage: WorkbenchStorage) { root = storage.uploads }

    func beginUpload(_ items: [UploadItem], share: Bool) throws -> String {
        guard current == nil else { throw WorkbenchError("请先完成当前保存。") }
        let session = try UploadSession(root: root, items: items, share: share)
        current = session
        return session.id
    }

    func appendChunk(id: String, index: Int, offset: Int, encoded: String) throws -> Int {
        let session = try lookup(id)
        do {
            guard encoded.utf8.count <= 1_398_104, let data = Data(base64Encoded: encoded) else {
                throw WorkbenchError("文件分块编码无效。")
            }
            return try session.append(index: index, offset: offset, data: data)
        } catch {
            abortUpload(id: id)
            throw error
        }
    }

    func abortUpload(id: String? = nil) {
        guard id == nil || current?.id == id else { return }
        current?.cleanUp()
        current = nil
    }

    private func lookup(_ id: String) throws -> UploadSession {
        guard let session = current, session.id == id else { throw WorkbenchError("保存会话已失效。") }
        return session
    }

    private func take(_ id: String, share: Bool) throws -> UploadSession {
        let session = try lookup(id)
        current = nil
        do {
            guard session.share == share else { throw WorkbenchError("保存类型不一致。") }
            try session.verify()
            return session
        } catch {
            session.cleanUp()
            throw error
        }
    }

    func commitShare(id: String, present: @MainActor (URL) async throws -> Bool) async throws -> Bool {
        let session = try take(id, share: true)
        defer { session.cleanUp() }
        return try await present(session.urls[0])
    }

    // The Photos change block runs once. Its completion runs after it returns.
    // Keep the result in a box to avoid mutating a captured local variable.
    private final class CreationResult: @unchecked Sendable {
        var identifier: String?
    }

    func commitSave(id: String, details: AssetDetails) async throws -> String {
        let session = try take(id, share: false)
        defer { session.cleanUp() }
        var access = PHPhotoLibrary.authorizationStatus(for: .addOnly)
        if access == .notDetermined {
            access = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
        }
        guard access == .authorized || access == .limited else {
            throw WorkbenchError("没有添加照片的权限。请在系统设置中允许「实况镜头」添加照片。")
        }
        try session.verify()
        let jpgURL = session.urls[0]
        let movURL = session.urls.count == 2 ? session.urls[1] : nil
        let result = CreationResult()
        do {
            try await PHPhotoLibrary.shared().performChanges {
                let request = PHAssetCreationRequest.forAsset()
                if let date = details.date { request.creationDate = date }
                if let location = details.location { request.location = location }

                let photoOptions = PHAssetResourceCreationOptions()
                photoOptions.shouldMoveFile = false
                photoOptions.originalFilename = jpgURL.lastPathComponent
                request.addResource(with: .photo, fileURL: jpgURL, options: photoOptions)
                if let movURL {
                    let videoOptions = PHAssetResourceCreationOptions()
                    videoOptions.shouldMoveFile = false
                    videoOptions.originalFilename = movURL.lastPathComponent
                    request.addResource(with: .pairedVideo, fileURL: movURL, options: videoOptions)
                }
                result.identifier = request.placeholderForCreatedAsset?.localIdentifier
            }
        } catch {
            let nsError = error as NSError
            throw WorkbenchError("相册写入失败（\(nsError.domain) \(nsError.code)）\(error.localizedDescription)")
        }
        guard let identifier = result.identifier else {
            throw WorkbenchError("系统已完成写入但未返回照片编号，请检查相册后再决定是否重试。")
        }
        return identifier
    }
}
