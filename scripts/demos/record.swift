// An isolated AXU_CHECK build. Render only this window, never the actual
// desktop. The example is imported locally instead of calling a live agent.
import AppKit
import Combine

@MainActor var demoCompletedAction = ""
let demoPluginAction = PassthroughSubject<String, Never>()

@MainActor
func verifyDesktop(_ app: AxuDelegate) async {
    let ws = app.ws
    let root = URL(fileURLWithPath: ProcessInfo.processInfo.environment["AXU_CHECK_DIR"]!)
    let files = FileManager.default
    var status: Int32 = 0
    func pause(_ ms: Int) async throws { try await Task.sleep(for: .milliseconds(ms)) }
    func ready() async throws {
        try await pause(180)
        for _ in 0..<100 {
            if !ws.failure.isEmpty { throw AxuError(ws.failure) }
            if ws.snapshot != nil && !ws.busy { return }
            try await pause(100)
        }
        throw AxuError("演示进程没有就绪")
    }
    func pluginAction(_ name: String) async throws {
        demoCompletedAction = ""
        demoPluginAction.send(name)
        for _ in 0..<400 {
            try await pause(80)
            if demoCompletedAction == name {
                if name != "enable" && !ws.notice.isEmpty { throw AxuError(ws.notice) }
                return
            }
        }
        throw AxuError("没有等到插件操作完成 " + name)
    }
    func shot(_ key: String, _ wait: Int = 260) async throws {
        try await pause(wait)
        let v = app.window.contentView!
        v.layoutSubtreeIfNeeded()
        v.displayIfNeeded()
        guard let b = v.bitmapImageRepForCachingDisplay(in: v.bounds) else { throw AxuError("录制失败") }
        v.cacheDisplay(in: v.bounds, to: b)
        try b.representation(using: .png, properties: [:])!.write(to: root.appendingPathComponent(key + ".png"))
    }
    func draft(_ key: String, _ parts: [String]) async throws {
        for (i, chunk) in parts.enumerated() {
            ws.draft.text += chunk
            try await shot(key + String(i), 95)
        }
    }
    func focus(_ id: Int) async throws {
        let s = try await ws.link.call("focus", ["space": id], as: Space.self)
        try await ws.navigate(s)
    }
    do {
        try files.createDirectory(at: root, withIntermediateDirectories: true)
        try await ready()
        ws.present(nil)
        guard ws.snapshot?.system.hasKey == false, ws.snapshot?.weixin.connected == false,
            ws.snapshot?.history.isEmpty == true
        else { throw AxuError("演示必须使用空白测试库") }
        app.window.setContentSize(.init(width: 1010, height: 740))
        try await shot("home")
        ws.present(.build(nil, ""))
        try await shot("idea")
        var request = ""
        for (i, chunk) in ["做一个", "旅行记账", "插件。", "\n每笔开销", "自动分类，", "能查合计，", "也能撤销。"].enumerated() {
            request += chunk
            ws.present(.build(nil, request))
            try await shot("request" + String(i), 175)
        }
        let path = URL(fileURLWithPath: files.currentDirectoryPath).appendingPathComponent(
            "examples/travel-expenses")
        let sample = try await ws.link.call("importPlugin", ["path": path.path], as: PluginImport.self)
        try await ws.sync()
        ws.go(.plugins)
        try await shot("library")
        ws.present(.plugin(sample.slug))
        try await shot("review")
        try await pluginAction("preview")
        try await shot("preview")
        try await pluginAction("test")
        try await shot("tested")
        try await pluginAction("enable")
        try await ws.sync()
        guard ws.snapshot!.enabled.contains(where: { $0.slug == sample.slug }) else {
            throw AxuError("启用出错 " + ws.notice)
        }
        try await shot("enabled")
        ws.notice = ""
        ws.insert("记一笔，")
        try await shot("use")
        try await draft("money", ["船", "票 ", "28.5", " 元"])
        ws.send()
        try await ready()
        try await shot("paid")
        guard ws.snapshot!.history.last!.body.contains("28.50") else { throw AxuError("记账失败") }

        let trip = try await ws.link.call("createSpace", ["name": "海边两日", "type": "travel"], as: Space.self)
        try await ws.navigate(trip)
        ws.send(Draft(text: "计划 明天去看日出。"))
        try await ready()
        ws.send(Draft(text: "记下 候船厅有架钢琴。我把那首夜曲弹完了。"))
        try await ready()
        try await shot("plans")
        let photo = try Data(contentsOf: LocalRuntime.resources.appendingPathComponent("Art/coast.webp"))
        ws.draft = Draft(mode: .moment, picture: photo)
        try await shot("attach")
        try await draft("caption", ["走到", "海边，", "远处", "亮起了", "一座灯塔。"])
        ws.send()
        try await ready()
        try await shot("sent")
        ws.go(.memory)
        try await shot("memories")
        ws.present(.recap)
        try await shot("recap")
        ws.send(Draft(text: "把这次旅行整理成一本回忆册"), openDoc: true)
        try await ready()
        try await shot("book", 650)
        guard case .reader(let id) = ws.panel else { throw AxuError("没有生成回忆册") }
        let doc = try await ws.link.call("readDoc", ["id": id], as: Document.self)
        guard doc.sources?.count == 2 && doc.body?.contains("日出") == false else { throw AxuError("亲历混入计划") }
        ws.present(nil)
        try await focus(3)
        try await shot("code")
        try await draft("question", ["怎么", "给日历", "加一个", "周视图？"])
        ws.present(.level)
        try await shot("memory-scope")
        ws.change("context", ["space": 3, "thread": 1, "level": "single"], note: "接下来的问答使用「仅本条」", close: true)
        try await shot("single", 530)
        ws.notice = ""
        try await focus(trip.id)
        try await shot("trip")
        guard ws.snapshot!.level == .space && ws.draft.text.isEmpty else { throw AxuError("跨区草稿未隔离") }
        try await focus(3)
        try await shot("restored")
        guard ws.snapshot!.level == .single && ws.draft.text.contains("周视图") else { throw AxuError("草稿未恢复") }
        ws.present(.level)
        try await shot("scope")
        print("演示录制完成")
    } catch {
        print("录制中止", error.localizedDescription)
        status = 1
    }
    ws.link.stop()
    try? await pause(500)
    try? files.removeItem(at: LocalRuntime.home)
    exit(status)
}
