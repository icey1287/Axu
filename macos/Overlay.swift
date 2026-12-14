import AppKit
import SwiftUI

struct Overlay: View {
    @EnvironmentObject private var ws: Workspace
    let panel: Panel
    let state: Snapshot
    @State private var bodyHeight: CGFloat = 230
    var header: (String, String, String, CGFloat) {
        switch panel {
        case .space: return ("新建工作区", "square.stack.3d.up", "每个工作区有独立的对话、记忆、插件数据和项目目录。", 480)
        case .search: return ("搜索", "magnifyingglass", "", 550)
        case .history: return ("历史对话", "clock.arrow.circlepath", "", 550)
        case .models(let first):
            return (first ? "你好，我是阿序" : "对话模型", "sparkles", "", 612)
        case .executors: return ("桌面任务", "desktopcomputer", "当前工作区 · " + state.space.name, 530)
        case .media: return ("图片与语音", "photo.on.rectangle", "微信和 Mac 共用这些设置。", 525)
        case .tools: return ("系统工具", "switch.2", "微信和 Mac 共用这些设置，改动立即生效。", 560)
        case .settings: return ("设置", "slider.horizontal.3", "", 560)
        case .project: return ("项目目录", "folder", "当前工作区 · " + state.space.name, 520)
        case .wechat: return ("微信 ClawBot", "bubble.left.and.bubble.right", "Mac 主动连接腾讯 iLink，无需公网服务器。", 450)
        case .help: return ("一句话开始", "questionmark.circle", "选一句试试。在微信里也可以这样说。", 585)
        case let .memory(item, _, travel):
            return (item != nil ? "编辑记忆" : travel ? "记录旅途" : "记一笔", "book.closed", "", 510)
        case .recap: return ("生成回忆册", "book", "只整理「\(state.space.name)」里实际发生过的记录，按当时的日期和照片串起来。", 490)
        case .photo: return ("照片", "photo", "", 680)
        case .plugin(let slug):
            let item = state.plugins.first { $0.slug == slug }
            return (
                item?.name ?? "插件", "puzzlepiece.extension", item?.error ?? item?.manifest?.description ?? "", 585
            )
        case .build(let slug, _):
            return (
                slug == nil ? "开发新插件" : "继续开发插件", "puzzlepiece.extension",
                "描述想怎么用它。Codex Desktop 生成候选版本，沙箱测试通过后，由你决定是否启用。", 515
            )
        case .editSchedule: return ("修改任务", "clock", "保留原工作区、话题和回执入口。", 500)
        case .subscription: return ("新建自动化", "clock", "在「\(state.space.name)」执行，结果会回到此刻的对话。", 500)
        case .reader(let id): return (state.docs.first { $0.id == id }?.title ?? "作品", "doc.text", "", 730)
        case .editor(let doc, _, _): return (doc == nil ? "新建文档" : "编辑作品", "doc.text", "", 615)
        case .context: return ("这次回答的依据", "book.closed", "这里列出当时提供给模型的资料。点击查看当前内容，已删除的条目不再显示。", 550)
        case .level: return ("对话上下文", "square.stack.3d.up", "选择在「" + state.space.name + "」的这段对话中，阿序能参考哪些内容。", 505)
        case .confirm(let title, let detail, _): return (title, "exclamationmark.triangle", detail, 435)
        }
    }
    private var maximumHeight: CGFloat {
        if case .models = panel { return bodyHeight + 146 }
        return bodyHeight + (header.2.isEmpty ? 70 : 136)
    }
    var body: some View {
        GeometryReader { geometry in
            ZStack {
                Color(hex: 0x31332e).opacity(0.27).contentShape(Rectangle()).onTapGesture { ws.present(nil) }
                VStack(alignment: .leading, spacing: 0) {
                    HStack(alignment: .top, spacing: 12) {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 10) {
                                Image(systemName: header.1).font(.system(size: 18))
                                Text(header.0).font(.system(size: 19, weight: .semibold)).lineLimit(2)
                            }
                            if !header.2.isEmpty {
                                Text(header.2).captioned().fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        Spacer(minLength: 0)
                        DotButton("xmark", "关闭") { ws.present(nil) }.keyboardShortcut(.cancelAction)
                    }.padding(.horizontal, 25).padding(.top, 23).padding(.bottom, 18)
                    if case .models = panel {
                        content.onPreferenceChange(DialogHeight.self) { size in
                            if size > 0 && abs(bodyHeight - size) > 0.5 { bodyHeight = ceil(size) }
                        }
                    } else {
                        ScrollView {
                            content.frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.horizontal, 25).padding(.bottom, 24)
                                .background(
                                    GeometryReader { proxy in
                                        Color.clear.preference(key: DialogHeight.self, value: proxy.size.height)
                                    })
                        }
                        .onPreferenceChange(DialogHeight.self) { size in
                            if size > 0 && abs(bodyHeight - size) > 0.5 { bodyHeight = ceil(size) }
                        }
                        .frame(maxHeight: bodyHeight)
                        .scrollBounceBehavior(.basedOnSize)
                    }
                }.frame(width: min(geometry.size.width - 45, header.3))
                    .frame(maxHeight: min(maximumHeight, geometry.size.height - 76))
                    .clipShape(RoundedRectangle(cornerRadius: 20))
                    .background(
                        RoundedRectangle(cornerRadius: 20).fill(.white).shadow(
                            color: .black.opacity(0.13), radius: 30, y: 12))
            }.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
    @ViewBuilder var content: some View {
        switch panel {
        case .space: SpaceForm()
        case .history, .search: SearchForm(state: state)
        case .models(let first): ModelForm(info: state.system, welcome: first)
        case .executors: ExecutorsForm(state: state)
        case .media: MediaSettings(info: state.system)
        case .tools: SystemTools(info: state.system, examples: true)
        case .settings: SettingsForm(state: state)
        case .project: ProjectForm(state: state)
        case .wechat: WeixinForm(state: state)
        case .help: HelpForm()
        case let .memory(item, kind, trip): NoteForm(state: state, memory: item, category: kind, trip: trip)
        case .recap: RecapForm(state: state)
        case .photo(let id):
            LocalPhoto(id: id).frame(maxWidth: .infinity, maxHeight: 452).clipShape(
                RoundedRectangle(cornerRadius: 12))
        case .plugin(let slug):
            if let item = state.plugins.first(where: { $0.slug == slug }) {
                if let converter = item.manifest?.converter {
                    FilePluginReview(item: item, format: converter, space: state.space)
                } else {
                    PluginReview(item: item)
                }
            } else {
                Text("候选文件暂未就绪。可稍后在插件页重新扫描。").captioned()
            }
        case .build(let slug, let text): BuildForm(slug: slug, initial: text)
        case .editSchedule(let item): AutomationForm(state: state, plugin: false, item: item)
        case .subscription(let plugin): AutomationForm(state: state, plugin: plugin)
        case .reader(let id): Reader(id: id)
        case .editor(let doc, let body, let ai): Editor(state: state, doc: doc, initial: body, ai: ai)
        case .context(let meta): ResponseSources(state: state, meta: meta)
        case .level: ContextForm(state: state)
        case .confirm(_, _, let action):
            FormButtons("确认") {
                ws.present(nil)
                action()
            }
        }
    }
}
struct DialogHeight: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) { value = max(value, nextValue()) }
}
struct Field<Content: View>: View {
    var title: String
    var hint: String?
    let content: Content
    init(_ title: String, hint: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.hint = hint
        self.content = content()
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(title).font(.system(size: 13, weight: .medium))
            content
            if let hint { Text(hint).captioned().fixedSize(horizontal: false, vertical: true) }
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}
struct FormButtons: View {
    @EnvironmentObject private var ws: Workspace
    let label: String
    let disabled: Bool
    let action: () -> Void
    init(_ label: String, disabled: Bool = false, action: @escaping () -> Void) {
        self.label = label
        self.disabled = disabled
        self.action = action
    }
    var body: some View {
        HStack(spacing: 9) {
            Spacer(minLength: 0)
            Push("取消") { ws.present(nil) }
            Push(label, primary: true, action).keyboardShortcut(.return, modifiers: .command).disabled(disabled)
                .help("⌘ Return")
        }.padding(.top, 3)
    }
}
struct MultiInput: View {
    @Binding var text: String
    var hint: String
    var height: CGFloat = 108
    var mono = false
    @FocusState var focused: Bool
    var body: some View {
        ZStack(alignment: .topLeading) {
            if text.isEmpty {
                Text(hint).foregroundStyle(Color.faint).padding(.horizontal, 5).padding(.top, 1).allowsHitTesting(
                    false)
            }
            TextEditor(text: $text).scrollContentBackground(.hidden).focused($focused)
                .font(mono ? .system(size: 13.5, design: .monospaced) : .system(size: 14))
                .lineSpacing(4).onAppear { DispatchQueue.main.async { focused = true } }
        }.frame(height: height).fieldSurface()
    }
}
struct HintBlock<Body: View>: View {
    let content: Body
    init(@ViewBuilder body: () -> Body) { content = body() }
    var body: some View {
        VStack(alignment: .leading, spacing: 8) { content }.frame(maxWidth: .infinity, alignment: .leading)
            .padding(14)
            .background(Color(hex: 0xf7f6f1), in: RoundedRectangle(cornerRadius: 12))
    }
}
extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}
struct BuildForm: View {
    @EnvironmentObject private var ws: Workspace
    var slug: String?
    @State private var text: String
    init(slug: String?, initial: String) {
        self.slug = slug
        _text = State(initialValue: initial)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            Field(slug == nil ? "想让阿序多做什么？" : "希望怎样调整？") {
                MultiInput(text: $text, hint: "例如，把每周读过的文章整理成读书周报，保留链接和我的感想。", height: 118)
            }
            if slug == nil {
                HStack {
                    ForEach(
                        [
                            ("旅行账本", "记录旅行开销，自动分类，按天统计并支持撤销。"), ("单词卡片", "把每天记下的英语单词做成抽认卡。"),
                            ("实习进度", "管理实习投递进度和面试日程。"),
                        ], id: \.0
                    ) { pair in
                        Button {
                            text = pair.1
                        } label: {
                            Pill(pair.0, .burnt)
                        }.buttonStyle(.plain)
                    }
                }
            }
            Label("发送需求和插件规范，更新时附上当前插件源码。", systemImage: "checkmark.shield").captioned()
            FormButtons("准备开发", disabled: text.trimmed.isEmpty || text.utf16.count > 5000) {
                ws.send(Draft(text: text.trimmed, mode: .plugin), extra: slug.map { ["updatePlugin": $0] } ?? [:])
            }
        }
    }
}
struct PluginReview: View {
    @EnvironmentObject private var ws: Workspace
    let item: ExtensionInfo
    @State private var input = ""
    @State private var result: Trial?
    @State private var code = ""
    @State private var running = false
    @State private var details = ""
    @State private var fingerprint = ""
    init(item: ExtensionInfo) {
        self.item = item
        _input = State(initialValue: item.manifest?.example ?? "")
        _fingerprint = State(initialValue: item.hash ?? "")
    }
    private func run(_ op: String) {
        guard !running else { return }
        running = true
        details = ""
        let p: Params = ["action": op, "slug": item.slug, "hash": fingerprint, "input": input]
        ws.perform {
            defer {
                running = false
                #if AXU_DEMO
                    demoCompletedAction = op
                #endif
            }
            switch op {
            case "source":
                if !code.isEmpty {
                    code = ""
                    return
                }
                let src = try await ws.link.call("pluginSource", ["hash": fingerprint], as: PluginCode.self)
                let encoder = JSONEncoder()
                encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
                code = String(decoding: try encoder.encode(src.manifest), as: UTF8.self) + "\n\n" + src.code
            case "test":
                let res = try await ws.link.call("plugin", p, as: Count.self)
                details = "已通过 \(res.count) 个测试用例"
            case "preview":
                result = try await ws.link.call("plugin", p, as: Trial.self)
            default:
                try await ws.link.act("plugin", p)
                try await ws.sync()
                ws.present(nil)
                ws.toast(
                    op == "enable" ? "已启用「\(item.name)」，可以直接在对话中使用。" : op == "disable" ? "已停用" : "已切回上一版，原有数据保留。")
            }
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            if let m = item.manifest {
                HStack {
                    PluginMark(slug: item.slug)
                    Pill(item.bundled ? "内置插件" : "本机插件", .burnt)
                    Pill("v" + m.version)
                    if let live = item.installed {
                        Pill((item.enabled ? "正在用 " : "已停用 ") + "v" + live.version, .leaf)
                    }
                    Spacer()

                }
                HintBlock {
                    Text("此版本可以做什么").font(.system(size: 13, weight: .semibold))
                    RuntimeNotice(manifest: m)
                    Text(
                        item.permissionLabels.isEmpty ? "无需额外权限" : item.permissionLabels.joined(separator: "  ·  ")
                    ).captioned(.ink)
                    Text("可以说「" + m.illustration + "」").captioned()
                    if let domains = m.domains, !domains.isEmpty {
                        Text("允许访问  " + domains.joined(separator: "、")).captioned(.burnt)
                    }
                    if m.permissions?.contains("model") == true { Text("允许向对话模型发送文字。").captioned(.burnt) }
                    if m.permissions?.contains("web") == true {
                        Text("插件可把参数放入获准域名的请求，请核对源码和数据范围。").captioned(.burnt)
                    }
                }
                if let problem = item.error { Text(problem).captioned(.clay) }
                if !fingerprint.isEmpty {
                    HStack(spacing: 10) {
                        Quiet(code.isEmpty ? "审阅源码" : "收起源码", "chevron.left.forwardslash.chevron.right") {
                            run("source")
                        }
                        Quiet("运行 \(m.tests?.count ?? 0) 个用例", "play") { run("test") }
                        if running { ProgressView().controlSize(.small) }
                        Spacer()
                        Quiet("导出插件", "square.and.arrow.up") {
                            ws.export("exportPlugin", params: ["hash": fingerprint])
                        }.help("只导出清单和脚本，不包含个人记录")
                    }
                    if !details.isEmpty { Text(details).captioned(.leaf) }
                    if !code.isEmpty {
                        ScrollView([.vertical, .horizontal]) {
                            Text(verbatim: code).font(.system(size: 12, design: .monospaced)).textSelection(
                                .enabled
                            ).padding(10)
                        }
                        .frame(height: 210).surface(.paper, radius: 9)
                    }
                    Field("试用", hint: "用临时数据试一试，这里的操作不会留下记录。") {
                        HStack {
                            TextField("想试着输入什么？", text: $input).textFieldStyle(.plain).fieldSurface().onSubmit {
                                run("preview")
                            }
                            Push("试一试") { run("preview") }
                        }
                    }
                    if let result {
                        HintBlock {
                            MarkdownText(result.body, size: 13.5)
                            let p = result.preview
                            Text("模拟写入   存储 \(p.state)   笔记 \(p.notes)   作品 \(p.docs)   请求 \(p.requests)")
                                .captioned()
                        }
                    }
                }
            }
            if item.manifest == nil { Text(item.error ?? "尚未找到有效插件。").captioned(.clay) }
            if item.hash != nil && fingerprint != item.hash { Text("文件已经更新，请关闭后重新审阅。").captioned(.clay) }
            HStack {
                if !item.bundled, !fingerprint.isEmpty {
                    let hash = fingerprint
                    DotButton("trash", "卸载插件") {
                        ws.confirm("卸载「" + item.name + "」？", "会移除插件源码、依赖、存储和相关定时设置，保留已经生成的作品。") {
                            ws.change(
                                "plugin", ["action": "uninstall", "slug": item.slug, "hash": hash], note: "插件已卸载")
                        }
                    }
                }
                if !item.bundled { Quiet("让 Codex 修改", "square.and.pencil") { ws.present(.build(item.slug, "")) } }
                if item.previous { Quiet("回退", "arrow.uturn.backward") { run("rollback") } }
                Spacer()
                if item.enabled { Push("停用") { run("disable") } }
                if (item.changed || !item.enabled) && item.hash != nil {
                    Push(item.active != nil && item.changed ? "启用新版" : "启用", primary: true) { run("enable") }
                        .disabled(item.hash != fingerprint)
                } else if let m = item.installed, item.enabled {
                    Push("使用插件", primary: true) { ws.insert(m.starter) }
                }
            }
        }.disabled(running)
            #if AXU_DEMO
                .onReceive(demoPluginAction) { op in run(op) }
            #endif
    }
}
