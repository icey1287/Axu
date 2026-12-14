import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor final class Workspace: ObservableObject {
    let link = CoreLink()
    @Published var snapshot: Snapshot?
    @Published var page = SectionID.chat
    @Published var panel: Panel?
    @Published var panelID = UUID()
    @Published var notice = ""
    @Published var failure = ""
    @Published var collapsed = false
    @Published var drafts: [String: Draft] = [:]
    @Published var pending: [String: Draft] = [:]
    @Published var previews: [String: String] = [:]
    @Published var focusToken = 0
    @Published var limit = 60
    private var target: Params = [:]
    private var sequence = 0
    private var appliedSequence = 0
    private var noticeTask: Task<Void, Never>?
    private var refreshing = false
    private var queued = false
    var isVisible = true
    var unseen = false
    var updateStatus: (() -> Void)?
    var openWindow: (() -> Void)?
    private let cache = NSCache<NSNumber, NSImage>()

    init() {
        cache.totalCostLimit = 24 * 1024 * 1024
        link.onReady = { [weak self] in
            self?.failure = ""
            self?.refresh()
        }
        link.onPreview = { [weak self] key, text in
            guard let self, self.isVisible, self.pending[key] != nil else { return }
            self.previews[key] = text
        }
        link.onChange = { [weak self] in
            if self?.isVisible == true {
                self?.refresh()
            } else {
                self?.unseen = true
                self?.updateStatus?()
            }
        }
        link.onFailure = { [weak self] error in self?.failure = error }
    }
    var key: String { snapshot?.space.key ?? "0" }
    var draft: Draft {
        get { drafts[key] ?? Draft() }
        set { drafts[key] = newValue }
    }
    var busy: Bool { pending[key] != nil || snapshot?.busy.contains(key) == true }
    func refresh() {
        if !link.ready { return }
        if refreshing {
            queued = true
            return
        }
        refreshing = true
        Task {
            defer {
                refreshing = false
                if queued {
                    queued = false
                    refresh()
                }
            }
            do { try await sync() } catch {
                if snapshot == nil {
                    failure = error.localizedDescription
                } else {
                    toast(error.localizedDescription)
                }
            }
        }
    }
    func sync() async throws {
        sequence += 1
        let nonce = sequence
        var params = target
        params["limit"] = limit
        let value = try await link.call("state", params, as: Snapshot.self)
        // Background refreshes can start while an explicit save is awaiting
        // its state. Apply in response order, excluding superseded destinations.
        guard nonce > appliedSequence,
            (target["space"] as? Int ?? value.space.id) == value.space.id,
            (target["thread"] as? Int ?? value.space.thread) == value.space.thread
        else { return }
        appliedSequence = nonce
        let first = snapshot == nil
        snapshot = value
        if first && value.system.needsSetup && panel == nil { present(.models(true)) }
        target = value.space.params
        failure = ""
        unseen = false
        updateStatus?()
    }
    func toast(_ text: String) {
        noticeTask?.cancel()
        notice = text
        noticeTask = Task { [weak self] in
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { self?.notice = "" }
        }
    }
    func perform(_ operation: @escaping @MainActor () async throws -> Void) {
        Task {
            do { try await operation() } catch { toast(error.localizedDescription) }
        }
    }
    func go(_ section: SectionID) {
        panel = nil
        page = section
        if section == .plugins || section == .tasks { refresh() }
    }
    func present(_ route: Panel?) {
        if case .models(true) = panel {
            perform { [self] in try await link.act("skipSetup") }
        }
        notice = ""
        panelID = UUID()
        panel = route
    }
    func confirm(_ question: String, _ detail: String, _ action: @escaping () -> Void) {
        present(.confirm(question, detail, action))
    }
    func change(_ method: String, _ values: Params = [:], note: String? = nil, close: Bool = false) {
        let start = panelID
        perform { [self] in
            try await link.act(method, values)
            if close && panelID == start { present(nil) }
            try await sync()
            if let note { toast(note) }
        }
    }
    func navigate(_ s: Space, to section: SectionID = .chat) async throws {
        limit = 60
        target = s.params
        try await sync()
        go(section)
        focusToken += 1
    }
    func focus(_ space: Int, thread: Int? = nil, fresh: Bool = false, to section: SectionID = .chat) {
        perform { [self] in
            var params: Params = ["space": space, "fresh": fresh]
            if let thread { params["thread"] = thread }
            let s = try await link.call("focus", params, as: Space.self)
            try await navigate(s, to: section)
        }
    }
    func insert(_ text: String = "", mode: Mode = .auto) {
        go(.chat)
        draft = Draft(text: text, mode: mode)
        focusToken += 1
    }
    func send(_ custom: Draft? = nil, extra: Params = [:], openDoc: Bool = false) {
        guard let s = snapshot?.space else { return }
        let value = custom ?? draft
        let text = value.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty || value.picture != nil || value.attachment != nil else { return }
        guard !busy else {
            toast("这段对话正在处理上一条消息")
            return
        }
        guard text.utf16.count <= 12000 else {
            toast("消息超过 12000 字，请分开发送。")
            return
        }
        let source = s.key
        var request = s.params.merging(extra) { _, new in new }
        request["text"] = text
        request["mode"] = extra["mode"] as? String ?? value.mode.rawValue
        if let image = value.picture { request["image"] = image.base64EncodedString() }
        if let file = value.attachment {
            request["attachment"] = ["name": file.name, "base64": file.bytes.base64EncodedString()]
        }
        pending[source] = value
        if custom == nil { drafts.removeValue(forKey: source) }
        go(.chat)
        focusToken += 1
        Task {
            defer {
                pending[source] = nil
                previews[source] = nil
            }
            do {
                let reply = try await link.call("chat", request, as: Reply.self)
                if key == source && reply.control == true {
                    target = ["space": reply.space, "thread": reply.thread]
                    limit = 60
                    toast(reply.body)
                } else if reply.once == true {
                    toast("已在对应工作区处理  " + String(reply.body.prefix(90)))
                }
                try await sync()
                if key == source, page == .chat, panel == nil, openDoc, let id = reply.meta.doc {
                    present(.reader(id))
                }
            } catch {
                if custom == nil && (drafts[source]?.text.isEmpty ?? true) { drafts[source] = value }
                toast(error.localizedDescription)
            }
        }
    }
    func loadPhoto(_ id: Int) async throws -> NSImage {
        let number = NSNumber(value: id)
        if let cached = cache.object(forKey: number) { return cached }
        let value = try await link.call("photo", ["id": id], as: FileReply.self)
        guard let bytes = Data(base64Encoded: value.base64), let image = NSImage(data: bytes) else {
            throw AxuError("照片读取失败")
        }
        cache.setObject(
            image, forKey: number, cost: max(bytes.count, Int(image.size.width * image.size.height * 4)))
        return image
    }
    func releaseImages() { cache.removeAllObjects() }
    func forget(_ id: Int) {
        cache.removeAllObjects()
        change("memory", ["id": id, "delete": true], note: "已删除记忆", close: true)
    }
    func export(_ method: String, id: Int, zip: Bool = false) {
        export(method, params: ["id": id, "zip": zip])
    }
    func importPlugin() {
        let dialog = NSOpenPanel()
        dialog.title = "导入阿序插件"
        dialog.message = "选择插件文件夹或 ZIP 包。导入后请先检查权限和源码。"
        dialog.prompt = "导入"
        dialog.canChooseDirectories = true
        dialog.canChooseFiles = true
        dialog.allowsMultipleSelection = false
        dialog.allowedContentTypes = [.zip, .folder]
        guard dialog.runModal() == .OK, let url = dialog.url else { return }
        perform { [self] in
            let info = try await link.call("importPlugin", ["path": url.path], as: PluginImport.self)
            try await sync()
            present(.plugin(info.slug))
            if info.existing { toast("已打开相同版本") }
        }
    }
    func export(_ method: String, params: Params) {
        perform { [self] in
            let item = try await link.call(method, params, as: FileReply.self)
            let dialog = NSSavePanel()
            dialog.nameFieldStringValue = item.name.replacingOccurrences(of: "/", with: "-").replacingOccurrences(
                of: ":", with: "-")
            dialog.canCreateDirectories = true
            guard dialog.runModal() == .OK, let url = dialog.url else { return }
            try await Task.detached {
                guard let bytes = Data(base64Encoded: item.base64) else { throw AxuError("无法解析文件") }
                try bytes.write(to: url, options: .atomic)
            }.value
            toast("已保存到 " + url.lastPathComponent)
        }
    }
    func copy(_ text: String) {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        toast("已复制")
    }
    func setTool(_ name: String, _ enabled: Bool) {
        change("tool", ["key": name, "enabled": enabled])
    }
    func stop() {
        if let s = snapshot?.space { change("stop", s.params) }
    }
    func job(_ item: Job, _ action: String) {
        let task = { [self] in change("job", ["id": item.id, "action": action]) }
        if action == "detach" {
            confirm("停止跟踪这项任务？", "已交给桌面的任务仍可能运行。要中止任务，请在对应的 Desktop 对话中停止。", task)
        } else {
            task()
        }
    }
    func revealProject(_ s: Space) {
        perform { [self] in
            let location = try await link.call("projectPath", ["space": s.id], as: PathReply.self)
            showFolder(location.path)
        }
    }
    func showFolder(_ path: String) {
        NSWorkspace.shared.open(URL(fileURLWithPath: path, isDirectory: true))
    }
    private static let attachments = Set([
        "pdf", "docx", "rtf", "md", "txt", "csv", "tsv", "json", "yaml", "yml", "xml", "html", "htm", "log", "srt",
        "vtt", "js", "ts", "py", "swift", "tex", "m4a", "mp3", "aiff", "aif", "wav", "flac", "aac", "caf", "silk",
    ])
    func chooseAttachment() {
        let dialog = NSOpenPanel()
        dialog.allowedContentTypes = Self.attachments.compactMap { UTType(filenameExtension: $0) }
        dialog.allowsMultipleSelection = false
        guard dialog.runModal() == .OK, let path = dialog.url else { return }
        acceptAttachment(path)
    }
    @discardableResult
    func acceptAttachment(_ path: URL) -> Bool {
        guard path.isFileURL, Self.attachments.contains(path.pathExtension.lowercased()),
            let attrs = try? path.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
            attrs.isRegularFile == true, let size = attrs.fileSize, size > 0, size <= 8 * 1024 * 1024,
            let data = try? Data(contentsOf: path), data.count <= 8 * 1024 * 1024
        else {
            toast("请选择 8 MB 以内的 PDF、Word、文本文件或录音。")
            return false
        }
        draft.attachment = DraftAttachment(name: path.lastPathComponent, bytes: data)
        draft.picture = nil
        draft.mode = .auto
        focusToken += 1
        return true
    }
    func chooseImage(_ receive: (Data) -> Void) {
        let dialog = NSOpenPanel()
        dialog.allowedContentTypes = [.jpeg, .png, .webP, .heic, .heif]
        dialog.allowsMultipleSelection = false
        guard dialog.runModal() == .OK, let path = dialog.url else { return }
        loadPhoto(path, receive)
    }
    @discardableResult
    func loadPhoto(_ path: URL, _ receive: (Data) -> Void) -> Bool {
        do {
            let info = try path.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
            guard (info.fileSize ?? 0) <= 32 * 1024 * 1024 else { throw AxuError("照片过大，请另选一张。") }
            let bytes = try Data(contentsOf: path)
            if [UTType.heic, UTType.heif].contains(where: { $0 == info.contentType })
                || bytes.count > 8 * 1024 * 1024
            {
                guard let bitmap = NSBitmapImageRep(data: bytes),
                    let jpg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.78]),
                    jpg.count <= 8 * 1024 * 1024
                else { throw AxuError("照片压缩后仍超过 8 MB，请换一张。") }
                receive(jpg)
            } else {
                receive(bytes)
            }
            return true
        } catch {
            toast(error.localizedDescription)
            return false
        }
    }
}
