import SwiftUI
import WebKit
import UIKit

@MainActor
struct WebWorkbenchView: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator(storage: WorkbenchStorage()) }

    func makeUIView(context: Context) -> WKWebView {
        let coordinator = context.coordinator
        let configuration = WKWebViewConfiguration()
        configuration.allowsInlineMediaPlayback = true
        configuration.mediaTypesRequiringUserActionForPlayback = []
        configuration.allowsPictureInPictureMediaPlayback = false
        configuration.applicationNameForUserAgent = "LiveLensStudio/1.0 (github.com/ghamarporrahimy-cell/livelens-studio)"
        configuration.setURLSchemeHandler(BundleSchemeHandler(storage: coordinator.storage), forURLScheme: "livelens")
        let content = configuration.userContentController
        content.addScriptMessageHandler(coordinator, contentWorld: .page, name: "liveLens")
        let bridge = """
        if (location.protocol === 'livelens:' && location.host === 'app') {
          Object.defineProperty(window,'LiveLensNative',{value:Object.freeze({
            version:1, request:message=>window.webkit.messageHandlers.liveLens.postMessage(message)
          })});
          document.addEventListener('DOMContentLoaded',()=>{
            const viewport=document.querySelector('meta[name=viewport]');
            if(viewport) viewport.content='width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover';
          },{once:true});
        }
        """
        content.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let view = WKWebView(frame: .zero, configuration: configuration)
        let color = UIColor(named: "LaunchBackground") ?? .black
        view.isOpaque = false
        view.backgroundColor = color
        view.scrollView.backgroundColor = color
        view.underPageBackgroundColor = color
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.pinchGestureRecognizer?.isEnabled = false
        view.allowsBackForwardNavigationGestures = false
        view.navigationDelegate = coordinator
        view.uiDelegate = coordinator
        coordinator.view = view
        coordinator.load()
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "liveLens", contentWorld: .page)
        uiView.stopLoading()
        coordinator.discardQueue()
    }

    @MainActor
    final class Coordinator: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
        let storage: WorkbenchStorage
        private let picker: PhotoPickerBridge
        private let saver: LivePhotoSaver
        weak var view: WKWebView?

        init(storage: WorkbenchStorage) {
            self.storage = storage
            picker = PhotoPickerBridge(storage: storage)
            saver = LivePhotoSaver(storage: storage)
        }

        func load() {
            guard let url = URL(string: "livelens://app/index.html") else { return }
            view?.load(URLRequest(url: url))
        }

        func discardQueue() {
            // In-flight Photos changes own their files until their own completion.
            Task { [saver, storage] in
                await saver.abortUpload()
                try? FileManager.default.removeItem(at: storage.imports)
            }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            discardQueue()
            load()
        }

        private func isWorkbench(_ url: URL?) -> Bool {
            guard let url else { return false }
            return url.scheme == "livelens" && url.host == "app" && url.path == "/index.html"
                && url.user == nil && url.password == nil && url.port == nil
        }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction)
            async -> WKNavigationActionPolicy {
            let url = navigationAction.request.url
            if navigationAction.targetFrame?.isMainFrame == true, isWorkbench(url) { return .allow }
            if navigationAction.navigationType == .linkActivated, let url,
               url.scheme == "https" || url.scheme == "http" {
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
            return .cancel
        }

        private func presenter() throws -> UIViewController {
            guard let parent = view?.window?.rootViewController, parent.presentedViewController == nil else {
                throw WorkbenchError("请先关闭当前系统窗口，再试一次。")
            }
            return parent
        }

        func userContentController(_ userContentController: WKUserContentController,
                                   didReceive message: WKScriptMessage,
                                   replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
            guard message.name == "liveLens", message.frameInfo.isMainFrame, message.webView === view,
                  isWorkbench(view?.url), let body = message.body as? [String: Any] else {
                replyHandler(nil, "非法消息来源")
                return
            }
            Task {
                do {
                    let response = try await handle(body)
                    replyHandler(response, nil)
                } catch {
                    if let id = body["uploadId"] as? String { await saver.abortUpload(id: id) }
                    replyHandler(["ok": false, "error": error.localizedDescription], nil)
                }
            }
        }

        private func handle(_ body: [String: Any]) async throws -> [String: Any] {
            let invalid = WorkbenchError("原生工作台请求无效，请更新应用。")
            func string(_ key: String) throws -> String {
                guard let value = body[key] as? String, !value.isEmpty else { throw invalid }
                return value
            }
            func number(_ key: String) throws -> Int {
                guard let value = body[key] as? Int else { throw invalid }
                return value
            }
            switch try string("action") {
            case "pickPhotos":
                return try await picker.pick(from: presenter())
            case "releaseMedia":
                try await storage.releaseMedia(string("url"))
                return ["ok": true]
            case "readMedia":
                let data = try await storage.readMedia(string("url"), offset: number("offset"), length: number("length"))
                return ["ok": true, "data": data]
            case "beginUpload":
                guard let list = body["files"] as? [[String: Any]], (1...2).contains(list.count),
                      let share = body["share"] as? Bool else { throw invalid }
                let items = try list.map { row -> UploadItem in
                    guard let name = row["name"] as? String, let size = row["size"] as? Int else { throw invalid }
                    return try UploadItem(name: name, size: size)
                }
                let id = try await saver.beginUpload(items, share: share)
                return ["ok": true, "uploadId": id]
            case "appendChunk":
                let offset = try await saver.appendChunk(id: string("uploadId"), index: number("index"),
                                                         offset: number("offset"), encoded: string("data"))
                return ["ok": true, "offset": offset]
            case "commitSave":
                let id = try await saver.commitSave(id: string("uploadId"), details: AssetDetails(message: body))
                return ["ok": true, "localIdentifier": id]
            case "abortUpload":
                let id = try string("uploadId")
                await saver.abortUpload(id: id)
                return ["ok": true]
            case "commitShare":
                let completed = try await saver.commitShare(id: string("uploadId")) { url in
                    try await self.share(url)
                }
                return ["ok": true, "completed": completed]
            default:
                throw invalid
            }
        }

        private func share(_ file: URL) async throws -> Bool {
            let parent = try presenter()
            let controller = UIActivityViewController(activityItems: [file], applicationActivities: nil)
            controller.popoverPresentationController?.sourceView = parent.view
            controller.popoverPresentationController?.sourceRect = CGRect(
                x: parent.view.bounds.midX, y: parent.view.bounds.midY, width: 1, height: 1
            )
            return try await withCheckedThrowingContinuation { callback in
                controller.completionWithItemsHandler = { _, completed, _, error in
                    if let error { callback.resume(throwing: error) }
                    else { callback.resume(returning: completed) }
                }
                parent.present(controller, animated: true)
            }
        }

        private func showDialog(_ message: String, confirm: Bool) async -> Bool {
            guard let parent = try? presenter() else { return false }
            return await withCheckedContinuation { callback in
                let dialog = UIAlertController(title: "实况镜头", message: message, preferredStyle: .alert)
                if confirm {
                    dialog.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in callback.resume(returning: false) })
                }
                dialog.addAction(UIAlertAction(title: "确定", style: .default) { _ in callback.resume(returning: true) })
                parent.present(dialog, animated: true)
            }
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo) async {
            _ = await showDialog(message, confirm: false)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo) async -> Bool {
            await showDialog(message, confirm: true)
        }
    }
}
