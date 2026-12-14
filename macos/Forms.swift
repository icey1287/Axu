import AppKit
import ServiceManagement
import SwiftUI

struct SpaceForm: View {
    @EnvironmentObject private var ws: Workspace
    @State private var name = ""
    @State private var type = "general"
    @FocusState private var focus: Bool
    var body: some View {
        VStack(alignment: .leading, spacing: 19) {
            Field("名字", hint: "例如 海边两日、练琴或实习。在微信里说「切到日常」就能切换。") {
                TextField("工作区名称", text: $name).textFieldStyle(.plain).fieldSurface().focused($focus).onSubmit(
                    save)
            }
            Field("用途", hint: type == "travel" ? "旅行模式会尝试把已经发生的事自动记作亲历。" : "工作区里可以再分成多段对话。") {
                Picker("", selection: $type) {
                    Text("日常").tag("general")
                    Text("旅行").tag("travel")
                    Text("开发").tag("code")
                }.labelsHidden().pickerStyle(.segmented)
            }
            FormButtons("创建并切换", disabled: name.trimmed.isEmpty, action: save)
        }.onAppear { focus = true }
    }
    func save() {
        guard !name.trimmed.isEmpty else { return }
        ws.perform {
            let s = try await ws.link.call("createSpace", ["name": name.trimmed, "type": type], as: Space.self)
            try await ws.navigate(s)
        }
    }
}
struct SearchForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var query = ""
    @State private var found: [SearchHit] = []
    @FocusState private var focus: Bool
    var rows: [SearchHit] {
        if query.trimmed.isEmpty {
            return state.threads.filter { !$0.title.isEmpty }.map {
                SearchHit(id: $0.id, space: $0.space, thread: $0.id, type: "chat", body: $0.title, at: $0.at)
            }
        }
        return found
    }
    var body: some View {
        VStack(spacing: 12) {
            HStack {
                Image(systemName: "magnifyingglass").foregroundStyle(Color.hint)
                TextField("在所有工作区搜索对话、记忆和作品", text: $query).textFieldStyle(.plain).focused($focus)
                    .onSubmit { if let first = rows.first { choose(first) } }
            }.fieldSurface()
            if rows.isEmpty {
                Text(query.trimmed.isEmpty ? "还没有历史对话" : "没有找到相关内容").captioned().frame(height: 112)
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 3) {
                        ForEach(rows, id: \.key) { hit in
                            Button {
                                choose(hit)
                            } label: {
                                HStack(spacing: 12) {
                                    if let s = state.spaces.first(where: { $0.id == hit.space }) {
                                        SpaceMark(space: s)
                                    }
                                    VStack(alignment: .leading, spacing: 5) {
                                        Text(hit.body).lineLimit(1).font(.system(size: 13.5))
                                        Text(
                                            state.spaceName(hit.space) + "  ·  "
                                                + (["chat": "对话", "memory": "记忆", "doc": "作品"][hit.type] ?? "")
                                        ).captioned()
                                    }
                                    Spacer()
                                    Text(hit.at.date.label("M月d日")).captioned()
                                }.padding(10)
                            }.buttonStyle(Hover())
                        }
                    }
                }.frame(height: min(CGFloat(rows.count) * 61, 336))
            }
        }.onAppear { focus = true }
            .task(id: query) {
                guard !query.trimmed.isEmpty else {
                    found = []
                    return
                }
                do {
                    try await Task.sleep(for: .milliseconds(120))
                    let reply = try await ws.link.call(
                        "search", ["q": String(query.trimmed.prefix(100))], as: Rows<SearchHit>.self)
                    if !Task.isCancelled { found = reply.rows }
                } catch { if !Task.isCancelled { ws.toast(error.localizedDescription) } }
            }
    }
    private func choose(_ hit: SearchHit) {
        ws.perform {
            var params: Params = ["space": hit.space]
            if let thread = hit.thread { params["thread"] = thread }
            let space = try await ws.link.call("focus", params, as: Space.self)
            try await ws.navigate(space, to: hit.type == "doc" ? .works : hit.type == "memory" ? .memory : .chat)
            if hit.type == "doc" { ws.present(.reader(hit.id)) }
            if hit.type == "memory" {
                let item = try await ws.link.call("readMemory", ["id": hit.id], as: Memory.self)
                ws.present(.memory(item, item.category, false))
            }
        }
    }
}
struct SettingsForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var name: String
    @State private var login = SMAppService.mainApp.status == .enabled
    @State private var showDetails = false
    init(state: Snapshot) {
        self.state = state
        _name = State(initialValue: state.system.name)
    }
    var body: some View {
        let info = state.system
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 12) {
                Text("怎么称呼你").font(.system(size: 13, weight: .medium))
                TextField("留空时使用默认问候", text: $name).textFieldStyle(.plain).fieldSurface()
            }
            VStack(spacing: 0) {
                setting("power", "登录时启动") {
                    Toggle("登录时启动", isOn: $login).labelsHidden().toggleStyle(.switch).tint(Color.leaf).controlSize(
                        .small
                    )
                    .onChange(of: login) { _, value in toggleLogin(value) }
                }
                Rule()
                link("bubble.left.and.bubble.right", "微信 ClawBot", state.weixin.connected ? "已连接" : "未连接") {
                    ws.present(.wechat)
                }
                Rule()
                link("folder", "当前项目目录", info.cwd) { ws.present(.project) }
                Rule()
                link("externaldrive", "本地数据", info.data) { ws.showFolder(info.data) }
                Rule()
                link("sparkles", "对话模型", info.modelReady ? info.modelLabel : "选择对话方式") {
                    ws.present(.models(false))
                }
                Rule()
                link("photo.on.rectangle", "图片与语音", info.media.label) { ws.present(.media) }
                Rule()
                link("desktopcomputer", "桌面任务", "开发与浏览器") { ws.present(.executors) }
                Rule()
                link("switch.2", "系统工具", toolStatus(info)) { ws.present(.tools) }
            }.surface(.white, radius: 13)
            DisclosureGroup("本机数据与模型", isExpanded: $showDetails) {
                VStack(alignment: .leading, spacing: 8) {
                    if info.modelReady {
                        Text(
                            "阿序会把当前消息和你选择的上下文发给 \(info.service)。查找和分析文件时，可能会发送文件名和相关文字。原图按「图片与语音」的设置处理。语音只发送转写文字。")
                    } else {
                        Text("尚未启用对话模型。你可以在本机记事、查找、使用离线插件、制作回忆册。")
                    }
                    if !info.router.isEmpty { Text("已启用 System One，可能向意图服务发送当前消息片段。") }
                    Text("数据保存在当前用户的本地目录，未另外加密。删除记忆不会移除已导出的文件、旧回复和其他应用中的历史。")
                    Text("关闭窗口后阿序继续在菜单栏运行。按 ⌘Q 完全退出。Mac 休眠或退出登录时无法即时处理消息。")
                }.captioned().padding(10).fixedSize(horizontal: false, vertical: true)
            }
            FormButtons("保存", disabled: name.utf16.count > 24) {
                ws.perform {
                    try await ws.link.act("settings", ["name": name.trimmed])
                    try await ws.sync()
                    ws.present(nil)
                    ws.toast("设置已保存")
                }
            }
        }
    }
    func toolStatus(_ info: AppInfo) -> String {
        let items = [
            info.web ? "网页读取" : nil, info.mac ? (info.terminal ? "本机与终端" : "本机访问") : nil,
        ]
        .compactMap {
            $0
        }
        return items.isEmpty ? "管理权限" : items.joined(separator: " · ")
    }
    func setting<C: View>(_ icon: String, _ title: String, @ViewBuilder detail: () -> C) -> some View {
        HStack(spacing: 11) {
            Image(systemName: icon).frame(width: 17).foregroundStyle(Color.hint)
            Text(title).font(.system(size: 13, weight: .medium)).fixedSize()
            Spacer(minLength: 2)
            detail()
        }.padding(.horizontal, 14).frame(height: 41)
    }
    func link(_ icon: String, _ title: String, _ value: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            setting(icon, title) {
                Text(value).captioned().lineLimit(1).truncationMode(.middle)
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.faint)
            }
        }.buttonStyle(Hover())
    }
    func toggleLogin(_ value: Bool) {
        if value == (SMAppService.mainApp.status == .enabled) { return }
        do {
            if value { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
            if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
        } catch { ws.toast("登录项未变更，请检查系统设置中的登录项权限。") }
        login = SMAppService.mainApp.status == .enabled
    }
}
struct ProjectForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var path: String
    init(state: Snapshot) {
        self.state = state
        _path = State(initialValue: state.system.custom ? state.system.cwd : "")
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 17) {
            Field("绑定已有项目", hint: "留空时使用独立目录，首次派发时自动创建。") {
                HStack {
                    TextField("Mac 上的项目路径", text: $path).textFieldStyle(.plain).fieldSurface()
                    Push("选取…") {
                        let panel = NSOpenPanel()
                        panel.canChooseFiles = false
                        panel.canChooseDirectories = true
                        panel.canCreateDirectories = true
                        if panel.runModal() == .OK, let url = panel.url { path = url.path }
                    }
                }
            }
            HintBlock {
                Text("当前目录").fontWeight(.medium)
                Text(state.system.cwd).font(.system(size: 12, design: .monospaced)).textSelection(.enabled)
                Text("已有目录的派发需要在 Mac 上确认。开新对话会使用新的桌面线程，开发插件另用独立目录。").captioned().fixedSize(
                    horizontal: false, vertical: true)
            }
            HStack {
                Quiet("访达中打开", "folder") { ws.revealProject(state.space) }
                FormButtons("保存目录") {
                    ws.change(
                        "project", ["space": state.space.id, "folder": path.trimmed], note: "目录已更新", close: true)
                }
            }
        }
    }
}
struct WeixinForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var wx: Weixin
    @State private var checked = false
    @State private var code = ""
    @State private var busy = false
    init(state: Snapshot) {
        self.state = state
        _wx = State(initialValue: state.weixin)
    }
    private var title: String {
        if wx.connected {
            return wx.state == "online" ? "微信已连接" : wx.state == "expired" ? "登录已过期" : "正在连接微信"
        }
        return ["scanned": "已扫码，请在微信确认", "verify": "输入微信上显示的数字", "wait": "用本人微信扫一扫", "loading": "正在获取二维码…"][
            wx.state] ?? "从微信继续对话"
    }
    private var hint: String {
        if !wx.reason.isEmpty { return wx.reason }
        if wx.connected { return wx.ready ? "当前工作区 · " + state.spaceName(wx.focus) : "请在微信发一条消息，建立回复上下文。" }
        return "在微信中启用 ClawBot 后扫码，请勿把二维码发给别人。"
    }
    private func act(_ op: String) {
        if busy { return }
        busy = true
        checked = false
        ws.perform {
            defer { busy = false }
            wx = try await ws.link.call("weixin", ["op": op, "code": code], as: Weixin.self)
            checked = op == "test"
            ws.refresh()
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            VStack(spacing: 12) {
                if let bytes = wx.qr.flatMap({ Data(base64Encoded: $0) }), let image = NSImage(data: bytes) {
                    Image(nsImage: image).resizable().interpolation(.none).frame(width: 216, height: 216)
                        .clipShape(RoundedRectangle(cornerRadius: 11))
                } else {
                    Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 40)).foregroundStyle(
                        Color(hex: 0x4ca56b))
                }
                Text(title).font(.system(size: 16, weight: .semibold))
                Text(hint).captioned().multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                if busy { ProgressView().controlSize(.small) }
                if !wx.connected {
                    if wx.state == "verify" {
                        HStack {
                            TextField("微信验证码", text: $code).textFieldStyle(.plain).fieldSurface()
                            Push("验证", primary: true) { act("verify") }
                        }
                    } else {
                        Push(wx.qr == nil ? "获取二维码" : "刷新二维码", primary: true) { act("pair") }.disabled(busy)
                    }
                }
                if wx.connected && wx.ready && wx.state != "expired" {
                    if checked {
                        Label("测试消息已发出，请在微信 ClawBot 查看。", systemImage: "checkmark.circle")
                            .captioned(.leaf)
                    } else {
                        Push("发送测试消息", icon: "paperplane", small: true) { act("test") }.disabled(busy)
                    }
                }
                if wx.pending > 0 { Push("重试 \(wx.pending) 条回执") { act("retry") } }
            }.padding(24).frame(maxWidth: .infinity).background(
                Color.cardTints[0], in: RoundedRectangle(cornerRadius: 16))
            Text(wx.connected ? "只接收绑定本人的私聊。提醒依赖微信有效的回复窗口，未送达的回执保留在本机。" : "凭据保存在本机。可以说「切到旅行手记」，或者问「你能做什么？」")
                .captioned().fixedSize(horizontal: false, vertical: true)
            if wx.connected {
                HStack {
                    Quiet("断开连接", "xmark.circle", tint: .clay) {
                        ws.confirm("断开与微信的连接？", "会清除登录状态和待发送的消息。") {
                            ws.change("weixin", ["op": "disconnect"], note: "已断开连接")
                        }
                    }
                    Spacer()
                    Push("完成", primary: true) { ws.present(nil) }
                }
            }
        }.task {
            while !Task.isCancelled {
                if !busy, let result = try? await ws.link.call("weixin", ["op": "status"], as: Weixin.self) {
                    if result.connected != wx.connected { ws.refresh() }
                    wx = result
                }
                try? await Task.sleep(for: .milliseconds(1700))
            }
        }
    }
}
struct HelpForm: View {
    @EnvironmentObject private var ws: Workspace
    let examples = [
        ("切换工作区", "切到旅行手记"), ("临时记一条", "这条记在日常，今天练琴 35 分钟 夜曲"),
        ("新建旅行空间", "新建一个旅行工作区，叫海边两日"), ("亲历", "记下，在候船厅弹了一首夜曲"),
        ("计划", "计划，明天去海边看日出"), ("共享偏好", "记住我喜欢安静的小店"),
        ("整理回忆册", "把这次旅行整理成一本回忆册"), ("找回话题", "接着聊候船厅"),
        ("联网查证", "请查一下 Swift 官网，看看最近发布了什么"),
        ("这台 Mac", "看看我电脑的配置和剩余空间"), ("找文件", "下载里最近有哪些文件？"),
        ("本机整理", "把下载里最近的五份 PDF 按大小整理成表，保存到文稿里的 PDF 清单.md"),
        ("本机分析", "看看下载里最大的五份文件，把清单存进文稿"),
        ("委托开发", "让 Codex 给这个项目增加深色模式"),
        ("加新功能", "帮我加一个功能，记录实习投递进度"), ("插件列表", "有哪些插件？"),
        ("每日统计", "每天晚上九点告诉我这周练了多久"), ("查看更多", "你能做什么？"),
    ]
    var body: some View {
        VStack(alignment: .leading, spacing: 1) {
            ForEach(examples, id: \.0) { pair in
                Button {
                    ws.insert(pair.1)
                } label: {
                    HStack(spacing: 12) {
                        Text(pair.0).captioned().frame(width: 96, alignment: .leading)
                        Text(pair.1).font(.system(size: 13))
                        Spacer()
                        Image(systemName: "arrow.up.right").font(.caption).foregroundStyle(Color.hint)
                    }.padding(.horizontal, 7).padding(.vertical, 7)
                }.buttonStyle(Hover())
            }
        }
    }
}
