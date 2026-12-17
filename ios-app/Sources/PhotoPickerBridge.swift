import PhotosUI
import Photos
import UniformTypeIdentifiers
import ImageIO
import UIKit

@MainActor
final class PhotoPickerBridge: NSObject, PHPickerViewControllerDelegate {
    private var continuation: CheckedContinuation<[PHPickerResult], Never>?
    private var picking = false
    private let storage: WorkbenchStorage

    init(storage: WorkbenchStorage) { self.storage = storage }

    func pick(from parent: UIViewController) async throws -> [String: Any] {
        guard !picking, parent.presentedViewController == nil else {
            throw WorkbenchError("请先关闭当前窗口，然后重新导入。")
        }
        picking = true
        defer { picking = false }
        var configuration = PHPickerConfiguration(photoLibrary: .shared())
        configuration.selectionLimit = 0
        configuration.selection = .ordered
        configuration.preferredAssetRepresentationMode = .current
        configuration.filter = .any(of: [.livePhotos, .images])
        let picker = PHPickerViewController(configuration: configuration)
        picker.modalPresentationStyle = .fullScreen
        picker.delegate = self
        let results = await withCheckedContinuation { callback in
            continuation = callback
            parent.present(picker, animated: true)
        }

        var access = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        if access == .notDetermined, results.contains(where: { $0.assetIdentifier != nil }) {
            access = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
        }
        var items = [[String: Any]]()
        var errors = [String]()
        // Keep only the URLs after each item. Avoid overlapping full-resolution
        // HEIF conversions even when hundreds of assets are selected.
        for (index, result) in results.enumerated() {
            do {
                let item = try await AlbumImporter.extract(result, access: access, storage: storage)
                items.append(item)
            } catch {
                errors.append("第 \(index + 1) 张 · \(error.localizedDescription)")
            }
        }
        return ["ok": true, "items": items, "errors": errors]
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let callback = continuation
        continuation = nil
        picker.dismiss(animated: true) { callback?.resume(returning: results) }
    }
}

// Non-actor async functions run on the cooperative executor, away from UIKit.
enum AlbumImporter {
    static func extract(_ result: PHPickerResult, access: PHAuthorizationStatus,
                        storage: WorkbenchStorage) async throws -> [String: Any] {
        let manager = FileManager.default
        let token = UUID().uuidString
        let folder = storage.imports.appendingPathComponent(token, isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        let raw = folder.appendingPathComponent("original")
        let jpg = folder.appendingPathComponent("photo.JPG")
        let mov = folder.appendingPathComponent("motion.MOV")
        do {
            let provider = result.itemProvider
            var name = provider.suggestedName ?? "IMG_\(token.prefix(8))"
            let expectsLive = provider.canLoadObject(ofClass: PHLivePhoto.self)
                || provider.hasItemConformingToTypeIdentifier(UTType.livePhoto.identifier)
            let asset = result.assetIdentifier.flatMap { identifier -> PHAsset? in
                guard access == .authorized || access == .limited else { return nil }
                return PHAsset.fetchAssets(withLocalIdentifiers: [identifier], options: nil).firstObject
            }
            var live = false
            if let asset {
                let resources = PHAssetResource.assetResources(for: asset)
                let pair = try choose(resources, requiresVideo: expectsLive || asset.mediaSubtypes.contains(.photoLive))
                name = pair.0.originalFilename
                try await write(pair.0, to: raw)
                if let movie = pair.1 {
                    try await write(movie, to: mov)
                    live = true
                }
            } else if expectsLive {
                // PHPicker selections can lie outside limited library access.
                // Keep the provider's PHLivePhoto alive while exporting both resources.
                let photo = try await livePhoto(from: provider)
                defer { withExtendedLifetime(photo) {} }
                let pair = try choose(PHAssetResource.assetResources(for: photo), requiresVideo: true)
                guard let movie = pair.1 else { throw missingMovie }
                name = pair.0.originalFilename
                try await write(pair.0, to: raw)
                try await write(movie, to: mov)
                live = true
            } else {
                try await copyImage(from: provider, to: raw)
            }

            let format = try autoreleasepool { try makeJPEG(from: raw, to: jpg) }
            if manager.fileExists(atPath: raw.path) { try manager.removeItem(at: raw) }
            let prefix = "livelens://media/\(token)/"
            var item: [String: Any] = [
                "name": (name as NSString).lastPathComponent,
                "originalFormat": format,
                "jpgUrl": prefix + jpg.lastPathComponent,
                "jpgSize": try size(of: jpg),
                "isLive": live
            ]
            if live {
                item["movUrl"] = prefix + mov.lastPathComponent
                item["movSize"] = try size(of: mov)
            }
            return item
        } catch {
            try? manager.removeItem(at: folder)
            throw error
        }
    }

    private static var missingMovie: WorkbenchError {
        WorkbenchError("未取到实况配对视频。请从 iCloud 下载原片、允许访问该照片后重试，或从文件导入 JPG 和 MOV。")
    }

    private static func choose(_ resources: [PHAssetResource], requiresVideo: Bool)
        throws -> (PHAssetResource, PHAssetResource?) {
        let photo = resources.first { $0.type == .photo }
        let full = resources.first { $0.type == .fullSizePhoto }
        let movie = resources.first { $0.type == .pairedVideo }
        let fullMovie = resources.first { $0.type == .fullSizePairedVideo }
        // Prefer an intact original pair to an edited version. Never combine
        // different generations of a photo and its video.
        if let photo, let movie { return (photo, movie) }
        if let full, let fullMovie { return (full, fullMovie) }
        if requiresVideo || movie != nil || fullMovie != nil { throw missingMovie }
        guard let image = photo ?? full else { throw WorkbenchError("无法取得静态照片资源。") }
        return (image, nil)
    }

    private static func size(of file: URL) throws -> Int {
        guard let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize, size > 0 else {
            throw WorkbenchError("原片为空，请确认已下载完整的 iCloud 资源。")
        }
        return size
    }

    private static func write(_ resource: PHAssetResource, to url: URL) async throws {
        let options = PHAssetResourceRequestOptions()
        options.isNetworkAccessAllowed = true
        try await withCheckedThrowingContinuation { (callback: CheckedContinuation<Void, Error>) in
            PHAssetResourceManager.default().writeData(for: resource, toFile: url, options: options) { error in
                if let error { callback.resume(throwing: error) }
                else { callback.resume() }
            }
        }
    }

    private static func livePhoto(from provider: NSItemProvider) async throws -> PHLivePhoto {
        try await withCheckedThrowingContinuation { callback in
            _ = provider.loadObject(ofClass: PHLivePhoto.self) { object, error in
                if let photo = object as? PHLivePhoto { callback.resume(returning: photo) }
                else { callback.resume(throwing: error ?? missingMovie) }
            }
        }
    }

    private static func copyImage(from provider: NSItemProvider, to url: URL) async throws {
        let type = provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: .image) == true }
            ?? UTType.image.identifier
        try await withCheckedThrowingContinuation { (callback: CheckedContinuation<Void, Error>) in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type) { file, error in
                do {
                    // NSItemProvider removes its temporary URL as soon as this handler returns.
                    guard let file else { throw error ?? WorkbenchError("无法读取选择的图片。") }
                    try FileManager.default.copyItem(at: file, to: url)
                    callback.resume()
                } catch { callback.resume(throwing: error) }
            }
        }
    }

    static func makeJPEG(from raw: URL, to destination: URL) throws -> String {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(raw as CFURL, options),
              let identifier = CGImageSourceGetType(source), CGImageSourceGetCount(source) > 0 else {
            throw WorkbenchError("无法解码原图。")
        }
        let type = UTType(identifier as String)
        if type == .jpeg {
            try FileManager.default.moveItem(at: raw, to: destination)
            return "JPG"
        }
        let index = CGImageSourceGetPrimaryImageIndex(source)
        guard let output = CGImageDestinationCreateWithURL(destination as CFURL, UTType.jpeg.identifier as CFString, 1, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, index, nil) as? [String: Any] else {
            throw WorkbenchError("无法读取原图属性或创建 JPEG。")
        }
        // No thumbnail or orientation transform. ImageIO copies the native EXIF,
        // GPS, TIFF and orientation dictionaries into the full-size JPEG.
        var settings = properties
        settings[kCGImageDestinationLossyCompressionQuality as String] = 0.95
        CGImageDestinationAddImageFromSource(output, source, index, settings as CFDictionary)
        guard CGImageDestinationFinalize(output) else { throw WorkbenchError("无法将原图转换为 JPEG。") }
        return type?.preferredFilenameExtension?.uppercased() ?? (identifier as String)
    }
}
