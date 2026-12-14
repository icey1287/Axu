#if AXU_CHECK
    import SwiftUI
    import AppKit
    import PDFKit

    @MainActor
    func verifyDesktop(_ app: AxuDelegate) async {
        let ws = app.ws
        let folder = URL(fileURLWithPath: ProcessInfo.processInfo.environment["AXU_CHECK_DIR"]!, isDirectory: true)
        let fm = FileManager.default
        let pid = LocalRuntime.home
        var status: Int32 = 0
        func pause(_ ms: Int = 320) async throws { try await Task.sleep(for: .milliseconds(ms)) }
        func check(_ condition: Bool, _ reason: String) throws { if !condition { throw AxuError(reason) } }
        func capture(_ name: String) async throws {
            try await pause(380)
            let view = app.window.contentView!
            view.layoutSubtreeIfNeeded()
            view.displayIfNeeded()
            guard let bitmap = view.bitmapImageRepForCachingDisplay(in: view.bounds) else {
                throw AxuError("无法创建图像")
            }
            view.cacheDisplay(in: view.bounds, to: bitmap)
            try bitmap.representation(using: .png, properties: [:])!.write(
                to: folder.appendingPathComponent("\(name).png"))
            print(name, Int(view.bounds.width), Int(view.bounds.height))
        }
        func settled() async throws {
            for _ in 0..<150 {
                if ws.snapshot != nil && !ws.busy {
                    try await pause(100)
                    return
                }
                if !ws.failure.isEmpty { throw AxuError(ws.failure) }
                try await pause(80)
            }
            throw AxuError("本机进程没有就绪")
        }
        func say(_ text: String) async throws {
            ws.send(Draft(text: text))
            try await pause(100)
            try await settled()
            try check(ws.snapshot?.history.last?.meta.error != true, "消息处理失败")
        }
        do {
            try fm.createDirectory(at: folder, withIntermediateDirectories: true)
            try fm.createDirectory(at: pid, withIntermediateDirectories: true)
            let peer = try String(contentsOfFile: "test/fixtures/chat-peer.mjs", encoding: .utf8)
            let preamble =
                "#!" + (try LocalRuntime.node("main")).executableURL!.path + "\nconst behavior = 'normal'\n"
            let fixture = pid.appendingPathComponent("fixture-CODEX.mjs")
            try check(
                fm.createFile(
                    atPath: fixture.path, contents: Data((preamble + peer).utf8),
                    attributes: [.posixPermissions: 0o700]), "未能设置后台测试工具")
            try await settled()
            try check(ws.snapshot?.system.hasKey == false, "测试不应读取真实密钥")
            guard case .models(true) = ws.panel else { throw AxuError("首次运行没有引导") }
            try await pause(520)
            try await capture("welcome")
            ws.present(nil)
            try await pause()
            try await ws.sync()
            try check(ws.snapshot?.system.needsSetup == false, "跳过设置没有保存")
            let existing = try await ws.link.call("inspectAgent", ["agent": "codex"], as: AgentInfo.self)
            try check(existing.status == "available" && !existing.models.isEmpty, "后台工具检测未通过")
            try await ws.link.act("saveModels", ["backend": "codex", "intent": NSNull()])
            try await ws.sync()
            try check(
                ws.snapshot?.system.modelReady == true && ws.snapshot?.system.hasKey == false, "仅配置 Agent 未就绪")
            let computer = try await ws.link.call("chat", ["space": 3, "text": "/电脑"], as: Reply.self)
            try check(computer.body.contains("辅助功能"), "窗口操作权限检查没有收到响应")
            let msg = try await ws.link.call("chat", ["space": 3, "text": "来弹一首曲子"], as: Reply.self)
            try check(msg.body == "收到，来弹一首曲子", "无密钥后台聊天失败")
            try await ws.sync()
            try check(ws.snapshot?.jobs.isEmpty == true, "主对话触发了桌面任务")
            try await say("我平时不吃香菜。")
            guard let learned = ws.snapshot?.memories.first(where: { $0.category == .learned }) else {
                throw AxuError("没能从普通对话记下偏好")
            }
            ws.go(.memory)
            try await capture("learned")
            ws.present(.memory(learned, .learned, false))
            try await capture("learned-edit")
            ws.present(nil)
            try await ws.link.act("memory", ["id": learned.id, "delete": true])
            ws.go(.chat)
            try await ws.link.act("clearModels")
            try await ws.sync()
            try await capture("home")
            ws.present(.level)
            try await capture("level")
            ws.present(nil)
            try await ws.link.act("context", ["space": 1, "thread": 1, "level": "single"])
            try await ws.sync()
            try check(ws.snapshot?.level == .single, "未能切换记忆范围")
            try await ws.link.act("context", ["space": 1, "thread": 1, "level": "space"])
            try await ws.sync()
            ws.focusToken += 1
            try await pause(220)
            guard let editor = app.window.firstResponder as? NSTextView else { throw AxuError("消息框没有获得输入焦点") }
            editor.insertText("待发送草稿", replacementRange: NSRange(location: NSNotFound, length: 0))
            try await pause(140)
            try check(ws.draft.text == "待发送草稿", "文字未进入对应对话的草稿")
            app.window.performClose(nil)
            try await pause(240)
            try check(!app.window.isVisible && ws.link.ready, "关闭窗口时不应停止服务")
            app.statusPressed()
            try await pause(300)
            try check(app.popover.isShown, "未能打开菜单栏快速输入")
            app.popover.performClose(nil)
            app.show()
            try await pause(240)
            try check((app.window.firstResponder as? NSTextView)?.string == "待发送草稿", "恢复窗口后丢失了草稿")
            ws.draft = Draft()
            try await pause(120)
            app.window.setContentSize(.init(width: 930, height: 650))
            try await capture("compact")
            app.window.setContentSize(.init(width: 1170, height: 795))
            let sample = URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent(
                "examples/travel-expenses")
            let imported = try await ws.link.call("importPlugin", ["path": sample.path], as: PluginImport.self)
            try check(imported.slug == "travel-expenses" && !imported.existing, "选择文件夹导入失败")
            let package = try await ws.link.call("exportPlugin", ["hash": imported.hash], as: FileReply.self)
            let dest = pid.appendingPathComponent(package.name)
            try Data(base64Encoded: package.base64)!.write(to: dest)
            let repeated = try await ws.link.call("importPlugin", ["path": dest.path], as: PluginImport.self)
            try check(repeated.hash == imported.hash && repeated.existing, "插件包往返后指纹改变")
            try await ws.sync()
            ws.go(.plugins)
            try await capture("plugins")
            ws.present(.plugin("travel-expenses"))
            try await capture("review")
            ws.present(nil)
            let plugin = ws.snapshot!.plugins.first { $0.slug == "travel-expenses" }!
            try await ws.link.act("plugin", ["action": "enable", "slug": plugin.slug, "hash": plugin.hash!])
            let space = try await ws.link.call("createSpace", ["name": "海边两日", "type": "travel"], as: Space.self)
            try await ws.navigate(space)
            try await pause(200)
            guard let box = app.window.firstResponder as? NSTextView else { throw AxuError("未聚焦") }
            box.insertText("记一笔，船票 28.5 元", replacementRange: NSRange(location: NSNotFound, length: 0))
            guard
                let key = NSEvent.keyEvent(
                    with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
                    windowNumber: app.window.windowNumber, context: nil, characters: "\r",
                    charactersIgnoringModifiers: "\r", isARepeat: false, keyCode: 36)
            else { throw AxuError("按键初始化失败") }
            box.keyDown(with: key)
            try await pause(200)
            try await settled()
            try check(ws.snapshot?.history.last?.body.contains("28.50") == true, "原生键盘回车未执行插件")
            try await say("再记一笔，咖啡 8.35 元")
            try check(ws.snapshot?.history.last?.body.contains("36.85 元") == true, "插件合计异常")
            try await capture("chat")
            guard let field = (app.window.firstResponder as? NSTextView)?.enclosingScrollView,
                let content = app.window.contentView
            else { throw AxuError("失去会话输入焦点") }
            let middle = field.convert(NSPoint(x: field.bounds.midX, y: field.bounds.midY), to: content).y
            let distance = content.isFlipped ? content.bounds.height - middle : middle
            try check(distance < 165, "单行输入框占用了过多消息空间")
            try await say("计划 明天去海边散步")
            try await say("记下 候船厅有架钢琴。我把那首夜曲弹完了。")
            let bytes = try Data(contentsOf: LocalRuntime.resources.appendingPathComponent("Art/coast.webp"))
            let reply = try await ws.link.call(
                "chat", ["space": space.id, "text": "记下 黄昏走到海边，远处有一座灯塔。", "image": bytes.base64EncodedString()],
                as: Reply.self)
            try check(reply.meta.memory != nil, "照片未写入")
            try await ws.sync()
            ws.go(.memory)
            try await capture("memory")
            try await say("把这次旅行整理成一本回忆册")
            let doc = try await ws.link.call("readDoc", ["id": ws.snapshot!.docs.first!.id], as: Document.self)
            try check(doc.sources?.count == 2 && doc.body?.contains("明天") == false, "回忆册的已发生事件不准确")
            let small = folder.appendingPathComponent("journal.pdf")
            try await ws.renderBook(doc, to: small)
            let pdf = PDFDocument(url: small)
            try check(
                pdf?.pageCount == 2 && pdf?.string?.contains("夜曲") == true
                    && pdf?.string?.contains("明天") == false, "PDF 没有按时间还原照片和原话")
            let prose = String(repeating: "小巷很安静。进门，靠窗坐下。街上的光映在茶汤里。", count: 67)
            let extra = Memory(
                id: 8001, space: space.id, photo: nil, kind: "moment", body: prose + "手记最后一句",
                at: doc.at + 86_400_000)
            let stress = Document(
                id: doc.id, space: doc.space, title: "沿着老城去看海，从清晨到黄昏的一段漫长旅行", kind: "recap", at: doc.at,
                intro: nil, body: "换了几次车，终于看见了海。\n\n一段自己写的前记。", sources: (doc.sources ?? []) + [extra])
            let long = folder.appendingPathComponent("long-journal.pdf")
            try await ws.renderBook(stress, to: long)
            let book = PDFDocument(url: long)
            try check(
                (book?.pageCount ?? 0) > 4
                    && book?.string?.replacingOccurrences(of: "\n", with: "").contains("手记最后一句") == true,
                "长文本分页不完整")
            print("Selectable PDF ✓", book?.pageCount ?? 0)
            let downloads = pid.appendingPathComponent("Downloads")
            try fm.createDirectory(at: downloads, withIntermediateDirectories: true)
            try fm.copyItem(at: small, to: downloads.appendingPathComponent("海边手记.pdf"))
            let list = try await ws.link.call("chat", ["space": 3, "text": "下载里最近有哪些文件？"], as: Reply.self)
            try check(list.meta.files?.first?.name == "海边手记.pdf", "找不到临时下载目录里的手记")
            let read = try await ws.link.call("chat", ["space": 3, "text": "读一下第一份"], as: Reply.self)
            try check(read.meta.actions == ["阅读文件"] && read.body.contains("夜曲"), "通过会话读取 PDF 失败")
            try await ws.link.act("tool", ["key": "mac", "enabled": false])
            try await ws.sync()
            try check(ws.snapshot?.system.mac == false, "本机访问开关未生效")
            try await ws.link.act("tool", ["key": "mac", "enabled": true])
            try await ws.sync()
            try check(ws.snapshot?.system.mac == true, "恢复本机访问失败")
            try check(ws.snapshot?.system.terminal == true, "终端与文件工具应默认开启")
            try await ws.link.act("tool", ["key": "terminal", "enabled": false])
            try await ws.sync()
            try check(ws.snapshot?.system.terminal == false, "关闭终端与文件操作失败")
            try await ws.link.act("tool", ["key": "terminal", "enabled": true])
            try await ws.sync()
            print("Mac tools, terminal & PDF conversation ✓")
            ws.present(.reader(doc.id))
            try await capture("reader")
            ws.go(.works)
            try await capture("works")
            ws.go(.automation)
            try await ws.link.act(
                "subscribe",
                [
                    "space": ws.snapshot!.space.id, "thread": ws.snapshot!.space.thread, "type": "goal",
                    "prompt": "对比两个公开来源，只在有新公告时告诉我", "clock": "09:00", "cadence": "weekdays",
                ])
            try await ws.sync()
            guard let item = ws.snapshot?.goals.first else { throw CocoaError(.fileReadUnknown) }
            try await ws.link.act("subscription", ["type": "goal", "id": item.id, "action": "pause"])
            try await ws.sync()
            try check(ws.snapshot?.goals.first?.state == "paused", "定时任务没有暂停")
            try await capture("goals")
            ws.present(.editSchedule(item))
            try await capture("goal-editor")
            try await ws.link.act("subscription", ["type": "goal", "id": item.id, "action": "delete"])
            try await ws.sync()
            ws.present(.subscription(true))
            try await capture("subscription")
            ws.go(.tasks)
            if ws.snapshot?.system.codex == true {
                try await say("帮我加一个功能，每周把书摘整理成阅读卡片")
                try check(ws.snapshot?.jobs.last?.status == "pending", "派工未等待确认")
                ws.go(.tasks)
                try await capture("jobs")
                try await ws.link.act("job", ["id": ws.snapshot!.jobs.last!.id, "action": "cancel"])
            }
            ws.go(.chat)
            ws.present(.settings)
            try await capture("settings")
            ws.present(.media)
            try await capture("media")
            ws.present(nil)
            try await ws.link.act("mediaSettings", ["mode": "device", "visionModel": ""])
            try await ws.sync()
            try check(ws.snapshot?.system.media.mode == "device", "本机识别设置未生效")
            let scene = try Data(contentsOf: folder.appendingPathComponent("goal-editor.png"))
            let seen = try await ws.link.call(
                "chat", ["space": 3, "text": "读图，图里写了什么？", "image": scene.base64EncodedString()], as: Reply.self)
            try check(seen.body.contains("保存修改"), "App 内的本机文字识别没有返回截图文字")
            try await ws.link.act("mediaSettings", ["mode": "ask", "visionModel": ""])
            let sampleText = pid.appendingPathComponent("读书会笔记.md")
            try Data("下一次见面是周日的下午。".utf8).write(to: sampleText)
            try check(ws.acceptAttachment(sampleText), "未能载入附件")
            ws.draft.text = "下次见面约在什么时候？"
            try await capture("attachment")
            ws.draft = Draft()
            ws.present(.tools)
            try await capture("tools")
            ws.present(.executors)
            try await capture("executors")
            ws.present(nil)
            var service = ServiceDraft(
                base: "https://chat.example/v1", model: "test-model", savedAt: nil, key: "test-only")
            try await ws.link.act("saveModels", ["backend": "api", "chat": service.params, "intent": NSNull()])
            try await ws.sync()
            try check(ws.snapshot?.system.hasKey == true && ws.snapshot?.system.router == "", "独立意图判断应默认关闭")
            service.changeAddress("https://new.example/v1")
            try check(service.key.isEmpty, "更换地址时保留了输入的密钥")
            ws.present(.models(false))
            try await capture("models")
            ws.present(nil)
            let intent: Params = [
                "base": "https://intent.example", "model": "intern-decision-4b", "key": "mock-secret",
            ]
            try await ws.link.act(
                "saveModels",
                [
                    "backend": "api", "chat": ["base": "https://chat.example/v1", "model": "test-model"],
                    "intent": intent,
                ])
            try await ws.sync()
            try check(
                ws.snapshot?.system.hasRouterKey == true && ws.snapshot?.system.router == "intern-decision-4b",
                "独立意图判断没有保存")
            ws.present(.models(false))
            try await capture("advanced")
            ws.present(nil)
            let local: Params = ["base": "http://localhost:11434/v1", "model": "local-model", "key": ""]
            try await ws.link.act("saveModels", ["backend": "local", "chat": local, "intent": NSNull()])
            try await ws.sync()
            try check(ws.snapshot?.system.backend == "local" && ws.snapshot?.system.hasKey == false, "本地服务错误保留密钥")
            ws.present(.models(false))
            try await capture("local-models")
            ws.present(nil)
            try await ws.link.act("clearModels")
            try await ws.sync()
            ws.present(.wechat)
            try await capture("wechat")
            ws.present(nil)
            try check(ws.snapshot?.plugins.contains { $0.manifest?.converter != nil } == false, "主应用夹带文件转换插件")
            ws.present(.editor(nil, "多行记录\n" + String(repeating: "这是一段很长的正文。", count: 120), false))
            try await capture("editor")
            ws.present(.memory(nil, .moment, false))
            try await capture("note")
            ws.present(.build(nil, "写一个按工作区管理每周阅读记录的插件。"))
            try await capture("build")
            ws.present(.help)
            app.window.setContentSize(.init(width: 860, height: 610))
            try await capture("guide")
            print("Native UI verification passed")
        } catch {
            print("Native UI failed", error.localizedDescription)
            status = 1
        }
        ws.link.stop()
        try? await pause(450)
        try? fm.removeItem(at: pid)
        exit(status)
    }
#endif
