import XCTest
import CoreGraphics
import CoreLocation
import ImageIO
import UniformTypeIdentifiers
@testable import LiveLensStudio

final class WorkbenchTests: XCTestCase {
    private func temporaryFolder() throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        return folder
    }

    func testByteRanges() {
        XCTAssertEqual(WebResource.range(nil, size: 0), 0..<0)
        XCTAssertEqual(WebResource.range(nil, size: 10), 0..<10)
        XCTAssertEqual(WebResource.range("bytes=0-1", size: 10), 0..<2)
        XCTAssertEqual(WebResource.range("bytes=3-3", size: 10), 3..<4)
        XCTAssertEqual(WebResource.range("bytes=7-", size: 10), 7..<10)
        XCTAssertEqual(WebResource.range("BYTES=-4", size: 10), 6..<10)
        XCTAssertEqual(WebResource.range("bytes=-200", size: 10), 0..<10)
        XCTAssertEqual(WebResource.range("bytes=9-9223372036854775807", size: 10), 9..<10)
        XCTAssertNil(WebResource.range("bytes=0-", size: 0))
        for bad in ["bytes=10-", "bytes=7-6", "bytes=0-1,5-7", "bytes=-0", "bytes=-",
                    "rows=0-1", "bytes=+1-2", "bytes=1--", "bytes=999999999999999999999-"] {
            XCTAssertNil(WebResource.range(bad, size: 10), bad)
        }
    }

    func testHTTPResponses() throws {
        let url = try XCTUnwrap(URL(string: "livelens://media/test/motion.MOV"))
        let (partial, span) = try WebResource.response(url: url, header: "bytes=0-1", size: 900)
        XCTAssertEqual(partial.statusCode, 206)
        XCTAssertEqual(span, 0..<2)
        XCTAssertEqual(partial.value(forHTTPHeaderField: "Content-Range"), "bytes 0-1/900")
        XCTAssertEqual(partial.value(forHTTPHeaderField: "Accept-Ranges"), "bytes")
        XCTAssertEqual(partial.value(forHTTPHeaderField: "Content-Length"), "2")
        XCTAssertEqual(partial.value(forHTTPHeaderField: "Content-Type"), "video/quicktime")
        XCTAssertEqual(partial.value(forHTTPHeaderField: "Access-Control-Allow-Origin"), "*")
        let (invalid, _) = try WebResource.response(url: url, header: "bytes=900-", size: 900)
        XCTAssertEqual(invalid.statusCode, 416)
        XCTAssertEqual(invalid.value(forHTTPHeaderField: "Content-Range"), "bytes */900")
        XCTAssertEqual(try WebResource.response(url: url, header: nil, size: 900).0.statusCode, 200)
        XCTAssertEqual(try WebResource.response(url: url, header: nil, size: 900, options: true).0.statusCode, 204)
    }

    func testMIME() {
        let types = ["html":"text/html", "js":"application/javascript", "mjs":"application/javascript",
                     "css":"text/css", "webp":"image/webp", "JPG":"image/jpeg", "MOV":"video/quicktime",
                     "svg":"image/svg+xml", "png":"image/png", "binary":"application/octet-stream"]
        for (ext, value) in types { XCTAssertEqual(WebResource.mime(ext), value) }
    }

    func testBundledWorkbenchAndMediaIsolation() throws {
        let storage = WorkbenchStorage(root: try temporaryFolder())
        for path in ["index.html", "native.js", "app.js", "gear.js", "places.js", "vendor/leaflet.js"] {
            let url = try XCTUnwrap(URL(string: "livelens://app/\(path)"))
            let file = try storage.file(for: url)
            XCTAssertTrue(FileManager.default.fileExists(atPath: file.path), path)
        }
        for path in ["media/bad/photo.JPG", "media/\(UUID().uuidString)/secret", "app/%2e%2e/Info.plist",
                     "app/../Info.plist", "unknown/app.js", "app/vendor%2F..%2Fetc"] {
            let url = try XCTUnwrap(URL(string: "livelens://\(path)"))
            XCTAssertThrowsError(try storage.file(for: url))
        }
    }

    func testReadingAndReleasingOneOfTwoResources() async throws {
        let storage = WorkbenchStorage(root: try temporaryFolder())
        let prefix = "livelens://media/\(UUID().uuidString)/"
        let jpg = prefix + "photo.JPG", mov = prefix + "motion.MOV"
        let image = try storage.file(for: XCTUnwrap(URL(string: jpg)))
        let movie = try storage.file(for: XCTUnwrap(URL(string: mov)))
        let directory = movie.deletingLastPathComponent()
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try Data([1,2,3,4]).write(to: image)
        try Data([5,6]).write(to: movie)
        let value = try await storage.readMedia(jpg, offset: 1, length: 2)
        XCTAssertEqual(Data(base64Encoded: value), Data([2,3]))
        try await storage.releaseMedia(jpg)
        XCTAssertTrue(FileManager.default.fileExists(atPath: movie.path))
        try await storage.releaseMedia(mov)
        XCTAssertFalse(FileManager.default.fileExists(atPath: directory.path))
    }

    func testUploadOrderLengthsAndCleanup() throws {
        let folder = try temporaryFolder()
        let pair = try [UploadItem(name: "图.JPG", size: 5), UploadItem(name: "图.MOV", size: 2)]
        let session = try UploadSession(root: folder, items: pair, share: false)
        XCTAssertThrowsError(try session.append(index: 1, offset: 0, data: Data([9])))
        XCTAssertEqual(try session.append(index: 0, offset: 0, data: Data([1,2])), 2)
        XCTAssertThrowsError(try session.append(index: 0, offset: 0, data: Data([1])))
        XCTAssertThrowsError(try session.verify())
        XCTAssertEqual(try session.append(index: 0, offset: 2, data: Data([3,4,5])), 5)
        XCTAssertThrowsError(try session.append(index: 1, offset: 0, data: Data([6,7,8])))
        try session.append(index: 1, offset: 0, data: Data([6,7]))
        try session.verify()
        XCTAssertEqual(try Data(contentsOf: session.urls[0]), Data([1,2,3,4,5]))
        XCTAssertEqual(try Data(contentsOf: session.urls[1]), Data([6,7]))
        try FileManager.default.removeItem(at: session.urls[1])
        XCTAssertThrowsError(try session.verify())
        session.cleanUp()
        session.cleanUp()
        XCTAssertFalse(FileManager.default.fileExists(atPath: session.directory.path))
    }

    func testAbortAndMalformedChunkDisposeSessions() async throws {
        let storage = WorkbenchStorage(root: try temporaryFolder())
        let saver = LivePhotoSaver(storage: storage)
        let item = try UploadItem(name: "A.JPG", size: 4)
        let id = try await saver.beginUpload([item], share: false)
        _ = try await saver.appendChunk(id: id, index: 0, offset: 0, encoded: "AQI=")
        await saver.abortUpload(id: id)
        XCTAssertFalse(FileManager.default.fileExists(atPath: storage.uploads.appendingPathComponent(id).path))
        let second = try await saver.beginUpload([item], share: false)
        do {
            _ = try await saver.appendChunk(id: second, index: 0, offset: 0, encoded: "not-base64")
            XCTFail("Corrupt input must fail")
        } catch {
            XCTAssertFalse(FileManager.default.fileExists(atPath: storage.uploads.appendingPathComponent(second).path))
        }
    }

    func testInvalidFilesAndIncompletePair() throws {
        XCTAssertThrowsError(try UploadItem(name: "../A.JPG", size: 2))
        XCTAssertThrowsError(try UploadItem(name: "A.JPG", size: 0))
        let folder = try temporaryFolder()
        let photo = try UploadItem(name: "A.JPG", size: 1)
        let clip = try UploadItem(name: "B.MOV", size: 1)
        XCTAssertThrowsError(try UploadSession(root: folder, items: [clip], share: false))
        XCTAssertThrowsError(try UploadSession(root: folder, items: [photo, clip], share: false))
    }

    func testPhotoDateAndLocation() throws {
        let details = try AssetDetails(message: [
            "creationDate": "2024-04-29T19:52:19+09:00", "latitude": 35.6717, "longitude": 139.765
        ])
        XCTAssertEqual(try XCTUnwrap(details.location).coordinate.latitude, 35.6717, accuracy: 0.000001)
        XCTAssertEqual(ISO8601DateFormatter().string(from: try XCTUnwrap(details.date)), "2024-04-29T10:52:19Z")
    }

    func testHEICTranscodePreservesCaptureMetadata() throws {
        let input = try XCTUnwrap(Bundle(for: WorkbenchTests.self).url(forResource: "fixture", withExtension: "heic"))
        let output = try temporaryFolder().appendingPathComponent("photo.JPG")
        let source = try XCTUnwrap(CGImageSourceCreateWithURL(input as CFURL, nil))
        let original = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [String: Any])
        _ = try AlbumImporter.makeJPEG(from: input, to: output)
        let image = try XCTUnwrap(CGImageSourceCreateWithURL(output as CFURL, nil))
        let type = try XCTUnwrap(CGImageSourceGetType(image))
        XCTAssertEqual(type as String, UTType.jpeg.identifier)
        let props = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(image, 0, nil) as? [String: Any])
        for key in [kCGImagePropertyPixelWidth, kCGImagePropertyPixelHeight, kCGImagePropertyOrientation] {
            XCTAssertEqual(props[key as String] as? Int ?? 1, original[key as String] as? Int ?? 1)
        }
        let exif = try XCTUnwrap(props[kCGImagePropertyExifDictionary as String] as? [String: Any])
        XCTAssertEqual(exif[kCGImagePropertyExifDateTimeOriginal as String] as? String, "2024:04:29 19:52:19")
        let gps = try XCTUnwrap(props[kCGImagePropertyGPSDictionary as String] as? [String: Any])
        let lat = try XCTUnwrap(gps[kCGImagePropertyGPSLatitude as String] as? Double)
        let lon = try XCTUnwrap(gps[kCGImagePropertyGPSLongitude as String] as? Double)
        XCTAssertEqual(lat, 35.6717, accuracy: 0.00001)
        XCTAssertEqual(lon, 139.765, accuracy: 0.00001)
    }

    func testJPEGPassThrough() throws {
        let folder = try temporaryFolder()
        let original = folder.appendingPathComponent("source")
        let converted = folder.appendingPathComponent("photo.JPG")
        let context = try XCTUnwrap(CGContext(data: nil, width: 32, height: 16, bitsPerComponent: 8,
                                             bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                             bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        let image = try XCTUnwrap(context.makeImage())
        let dest = try XCTUnwrap(CGImageDestinationCreateWithURL(
            original as CFURL, UTType.jpeg.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(dest, image, nil)
        XCTAssertTrue(CGImageDestinationFinalize(dest))
        let bytes = try Data(contentsOf: original)
        XCTAssertEqual(try AlbumImporter.makeJPEG(from: original, to: converted), "JPG")
        XCTAssertEqual(try Data(contentsOf: converted), bytes)
    }
}
