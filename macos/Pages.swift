import AppKit
import ApplicationServices
import SwiftUI

struct PageLayout<Actions: View, Body: View>: View {
    let title, subtitle: String
    let actions: Actions
    let content: Body
    init(
        _ title: String, _ subtitle: String, @ViewBuilder actions: () -> Actions, @ViewBuilder content: () -> Body
    ) {
        self.title = title
        self.subtitle = subtitle
        self.actions = actions()
        self.content = content()
    }
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(alignment: .center, spacing: 18) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(title).font(.song(30))
                        Text(subtitle).captioned().fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                    HStack(spacing: 9) { actions }
                }
                content
            }.frame(maxWidth: 920, alignment: .leading).padding(.horizontal, 37).padding(.top, 24).padding(
                .bottom, 54
            )
            .frame(maxWidth: .infinity)
        }
    }
}
struct Chips: View {
    let choices: [String]
    @Binding var value: Int
    var body: some View {
        HStack(spacing: 3) {
            ForEach(choices.indices, id: \.self) { i in
                Button {
                    value = i
                } label: {
                    Text(choices[i]).font(.system(size: 12.5, weight: value == i ? .medium : .regular))
                        .foregroundStyle(value == i ? Color.ink : .hint)
                        .padding(.horizontal, 13).frame(height: 28)
                        .background(value == i ? Color.white : .clear, in: RoundedRectangle(cornerRadius: 7))
                }.buttonStyle(.plain).fixedSize()
            }
        }.padding(3).background(Color.soft, in: RoundedRectangle(cornerRadius: 10))
    }
}
struct MemoryPage: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var filter = 0
    @State private var search = ""
    var rows: [Memory] {
        state.memories.filter {
            (filter == 0 || $0.category == Category.allCases[filter - 1])
                && (search.isEmpty || $0.body.localizedCaseInsensitiveContains(search))
        }
    }
    var body: some View {
        PageLayout("记忆库", "记录留在「\(state.space.name)」，只有个人偏好会跨工作区共享。") {
            if !state.moments.isEmpty { Push("生成回忆册", icon: "sparkles") { ws.present(.recap) } }
            Push("记一笔", icon: "plus", primary: true) { ws.present(.memory(nil, .moment, false)) }
        } content: {
            HStack(spacing: 12) {
                Image(systemName: "sparkles").foregroundStyle(Color.burnt).font(.system(size: 17))
                VStack(alignment: .leading, spacing: 5) {
                    Text("主动记忆").font(.system(size: 14, weight: .medium))
                    Text(state.learning ? "从平时的聊天里记下偏好、习惯和近况。仅在这个工作区使用。" : "已暂停。以下记录会保留，不再自动学习和引用。").captioned()
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                Toggle(
                    "主动记忆",
                    isOn: Binding(
                        get: { state.learning },
                        set: { enabled in
                            ws.change(
                                "learning", ["space": state.space.id, "enabled": enabled],
                                note: enabled ? "主动记忆已开启" : "主动记忆已暂停")
                        })
                ).labelsHidden().toggleStyle(.switch).tint(Color.leaf).controlSize(.small)
            }.padding(15).surface(Color.cardTints[3], radius: 14)
            ViewThatFits(in: .horizontal) {
                HStack {
                    chips
                    Spacer()
                    searchBox
                }
                VStack(alignment: .leading, spacing: 9) {
                    chips
                    searchBox
                }
            }
            if rows.isEmpty && filter > 0 && Category.allCases[filter - 1] == .learned {
                EmptyState("从平时的一句话开始", "比如「我每周六都去骑行」。换个话题再聊周末安排时，阿序也能想起它。", art: 0) {
                    Quiet("去聊聊", "bubble.left", tint: .burnt) { ws.go(.chat) }
                }
            } else if rows.isEmpty {
                EmptyState(state.memories.isEmpty ? "记下一个值得回想的瞬间" : "没找到符合条件的记录", "保存当时的原话和照片，把计划与亲历分开。", art: 0) {
                    Push("添加记录") {
                        ws.present(.memory(nil, filter == 0 ? .moment : Category.allCases[filter - 1], false))
                    }
                }
            } else {
                memoryRows
            }
        }
    }
    private var chips: some View {
        Chips(choices: ["全部"] + Category.allCases.map(\.label), value: $filter)
    }
    private var searchBox: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(Color.hint)
            TextField("筛选记忆", text: $search).textFieldStyle(.plain)
        }.padding(.horizontal, 10).frame(width: 166, height: 33).surface(.white, radius: 10)
    }
    private var memoryRows: some View {
        let groups = Dictionary(grouping: rows, by: { $0.at.date.label("yyyy-MM-dd") })
        return LazyVStack(alignment: .leading, spacing: 11) {
            ForEach(groups.keys.sorted(by: >), id: \.self) { date in
                if let group = groups[date], let first = group.first {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(first.at.date.label("M月d日")).font(.system(size: 16, weight: .semibold))
                        Text(first.at.date.label("yyyy · EEEE")).captioned()
                    }.padding(.top, 5)
                    ForEach(group) { m in row(m) }
                }
            }
        }
    }
    private func row(_ m: Memory) -> some View {
        let tone: Color =
            m.kind == "profile" ? .burnt : m.kind == "plan" ? .dusk : m.kind == "moment" ? .leaf : .hint
        return HStack(alignment: .top, spacing: 13) {
            Text(m.at.date.label("HH:mm")).monospacedDigit().captioned().padding(.top, 18)
            Circle().fill(Color(hex: 0xd2ae8b)).frame(width: 6, height: 6).padding(.top, 23)
            HStack(spacing: 13) {
                Button {
                    ws.present(.memory(m, m.category, false))
                } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        Label(
                            m.category == .learned ? m.learnedName + " · " + m.sourceName : m.category.label,
                            systemImage: m.category.icon
                        ).font(
                            .system(size: 12, weight: .medium)
                        ).foregroundStyle(tone)
                        Text(m.body).font(.system(size: 14)).lineSpacing(5).lineLimit(5).multilineTextAlignment(
                            .leading
                        ).fixedSize(horizontal: false, vertical: true)
                    }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                }.buttonStyle(.plain)
                if let photo = m.photo {
                    Button {
                        ws.present(.photo(photo))
                    } label: {
                        LocalPhoto(id: photo, crop: true).frame(width: 87, height: 69).clipShape(
                            RoundedRectangle(cornerRadius: 10))
                    }.buttonStyle(.plain)
                }
                DotButton("chevron.right", "编辑记忆", size: 12) { ws.present(.memory(m, m.category, false)) }
            }.padding(.leading, 17).padding(.trailing, 8).padding(.vertical, 14).surface()
        }
    }
}
struct WorksPage: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    var body: some View {
        PageLayout("作品集", "「\(state.space.name)」里的文档、回忆册和插件生成的文件都保存在这台 Mac 上。") {
            let converters = state.plugins.filter { $0.enabled && !$0.changed && $0.installed?.converter != nil }
            if converters.count == 1, let item = converters.first {
                Push(item.name, icon: item.installed?.converter?.audio == true ? "waveform" : "doc.badge.plus") {
                    ws.present(.plugin(item.slug))
                }
            } else if !converters.isEmpty {
                Menu("转换文件") {
                    ForEach(converters) { item in Button(item.name) { ws.present(.plugin(item.slug)) } }
                }.fixedSize()
            }
            Push("新建文档", icon: "plus", primary: true) { ws.present(.editor(nil, "", false)) }
        } content: {
            if state.docs.isEmpty && state.artifacts.isEmpty {
                Rule()
                EmptyState("让对话留下作品", "让阿序起草一篇文档，或把亲历和照片整理成回忆册。") {
                    Push("整理回忆册", icon: "book") { ws.present(.recap) }
                    Push("帮我起草", icon: "sparkles") { ws.present(.editor(nil, "", true)) }
                }
            } else {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 238), spacing: 14)], spacing: 14) {
                    ForEach(state.docs) { d in
                        Button {
                            ws.present(.reader(d.id))
                        } label: {
                            VStack(alignment: .leading, spacing: 11) {
                                HStack {
                                    Image(systemName: d.isRecap ? "camera" : "doc.text")
                                    Pill(d.isRecap ? "回忆册" : "文档", d.isRecap ? .leaf : .hint)
                                    Spacer()
                                    Image(systemName: "arrow.up.right").font(.caption).foregroundStyle(Color.hint)
                                }
                                Text(d.title).font(.song(19)).lineLimit(2)
                                Text(d.intro?.replacingOccurrences(of: "#", with: "") ?? "").captioned().lineLimit(
                                    3
                                ).multilineTextAlignment(.leading)
                                Spacer(minLength: 0)
                                Text(d.at.date.label("yyyy-MM-dd   HH:mm")).captioned()
                            }.frame(maxWidth: .infinity, alignment: .leading).frame(height: 156).padding(18)
                                .surface(d.isRecap ? .cardTints[0] : .white)
                        }.buttonStyle(Lift())
                    }
                    ForEach(state.artifacts) { m in
                        VStack(alignment: .leading, spacing: 11) {
                            HStack {
                                Image(systemName: "doc.badge.checkmark")
                                Pill(m.label, .burnt)
                            }
                            Text(m.title).font(.song(19)).lineLimit(2)
                            Text(m.summary.isEmpty ? m.at.date.label("yyyy-MM-dd   HH:mm") : m.summary).captioned()
                                .lineLimit(2)
                            Spacer()
                            HStack {
                                Push("导出", icon: "square.and.arrow.down", small: true) {
                                    ws.export("exportArtifact", id: m.id)
                                }
                                Spacer()
                                DotButton("trash", "删除作品") {
                                    ws.confirm("删除这件作品？", m.title) {
                                        ws.change("removeArtifact", ["id": m.id])
                                    }
                                }
                            }
                        }.frame(maxWidth: .infinity, alignment: .leading).frame(height: 156).padding(18).surface(
                            .cardTints[3])
                    }
                }
            }
        }
    }
}
struct PluginMark: View {
    let slug: String
    var icon: String {
        [
            "practice": "pianokeys", "collection": "bookmark", "brief": "envelope", "web": "globe",
            "mac": "macbook", "terminal": "terminal",
        ]["\(slug)"] ?? "puzzlepiece.extension"
    }
    var body: some View {
        let color: Color =
            slug == "practice" ? .burnt : ["collection", "web"].contains(slug) ? .leaf : .dusk
        Image(systemName: icon).font(.system(size: 17)).foregroundStyle(color)
            .frame(width: 38, height: 38).background(color.opacity(0.10), in: RoundedRectangle(cornerRadius: 11))
    }
}
struct PluginsPage: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var selection = 0
    private var plugins: [ExtensionInfo] {
        state.plugins.filter { selection == 0 || (selection == 1 && $0.enabled) || (selection == 2 && $0.changed) }
            .sorted { a, b in
                if a.bundled != b.bundled { return !a.bundled }
                return a.slug < b.slug
            }
    }
    var body: some View {
        PageLayout("插件", "说出需要的功能，让 Codex Desktop 开发。试用后再决定是否启用。") {
            Push("导入", icon: "square.and.arrow.down") { ws.importPlugin() }
            Push("开发新插件", icon: "puzzlepiece.extension", primary: true) { ws.present(.build(nil, "")) }
        } content: {
            HStack(spacing: 14) {
                Spot(n: 2)
                VStack(alignment: .leading, spacing: 5) {
                    Text("少一个趁手的工具？").font(.system(size: 15.5, weight: .semibold))
                    Text("试着说「帮我加一个功能，随时记录旅行开销，按天做小计」。").captioned().fixedSize(horizontal: false, vertical: true)
                }
                Spacer()
                Push("试试这个想法", icon: "arrow.up.right", small: true) {
                    ws.present(.build(nil, "随手记录旅行中的人民币开支，按天分类统计，支持撤销和查看总额。"))
                }
            }.padding(.horizontal, 17).padding(.vertical, 12).background(
                Color(hex: 0xf3f1e9), in: RoundedRectangle(cornerRadius: 16))
            HStack {
                Chips(choices: ["全部", "已启用", "待审阅"], value: $selection)
                Spacer()
                Quiet("插件目录", "folder") { ws.showFolder(state.system.pluginPath) }
                DotButton("arrow.clockwise", "重新扫描插件") {
                    ws.refresh()
                    ws.toast("已重新扫描插件目录")
                }
            }
            if plugins.isEmpty { EmptyState("这里暂时没有插件", "可到全部插件中选择，或委托开发。", symbol: "puzzlepiece.extension") {} }
            LazyVGrid(
                columns: [GridItem(.adaptive(minimum: 258, maximum: 465), spacing: 14)], alignment: .leading,
                spacing: 14
            ) {
                ForEach(plugins) { p in card(p) }
            }
            VStack(alignment: .leading, spacing: 12) {
                Text("系统工具").font(.system(size: 16, weight: .semibold))
                SystemTools(info: state.system)
            }.padding(.top, 10)
        }
    }
    private func card(_ item: ExtensionInfo) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                PluginMark(slug: item.slug)
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.name).font(.system(size: 15, weight: .semibold)).lineLimit(1)
                    let version = item.installed?.version ?? item.manifest?.version
                    Text((item.bundled ? "内置" : "本机") + (version.map { "  ·  v" + $0 } ?? "")).font(
                        .system(size: 11.5)
                    ).foregroundStyle(Color.hint)
                }
                Spacer(minLength: 1)
                Pill(item.status, item.changed ? .burnt : item.enabled ? .leaf : .hint)
            }
            Text(item.error ?? item.manifest?.description ?? "").captioned().lineLimit(3).fixedSize(
                horizontal: false, vertical: true)
            Spacer(minLength: 0)
            HStack {
                if let m = item.installed, item.enabled {
                    if let format = m.converter {
                        Quiet("生成 " + format.label, "arrow.up.right", tint: .burnt) {
                            ws.present(.plugin(item.slug))
                        }
                    } else {
                        Quiet("在对话中使用", "arrow.up.right", tint: .burnt) { ws.insert(m.starter) }
                    }
                }
                Spacer()
                Push(item.changed ? "试跑与审阅" : "管理", icon: "chevron.right", small: true) {
                    ws.present(.plugin(item.slug))
                }
            }
        }.frame(height: 143).padding(17).surface()
    }
}

struct SystemTools: View {
    @EnvironmentObject private var ws: Workspace
    let info: AppInfo
    var examples = false
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Rule()
            tool(
                "web", "网页读取",
                info.chrome ? "搜索公开资料、打开原文、读取 RSS 和检查订阅更新。" : "可读取公开网页和 RSS。需要运行网页脚本时，请安装 Google Chrome。",
                info.web, example: "帮我查一下 Swift 官网最近发布了什么")
            Rule()
            tool(
                "mac", "本机文件与应用",
                "查看文件和操作窗口。输入「/电脑」检查辅助功能权限。确认后，指定窗口的文字和控件会交给对话模型。",
                info.mac, example: "下载里最近有哪些文件？")
            if info.mac {
                Quiet("检查窗口操作权限", "hand.raised", tint: .burnt) {
                    let key = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
                    if AXIsProcessTrustedWithOptions([key: true] as CFDictionary) {
                        ws.toast("辅助功能已就绪")
                    } else {
                        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
                    }
                }
            }
            Rule()
            tool(
                "terminal", "终端与文件操作",
                info.mac
                    ? "在后台运行命令、查询应用数据、创建文件。相关结果会交给对话模型。覆盖、移到废纸篓或对外发送前，阿序会先问你。" : "开启「本机文件与应用」后可使用终端、创建文件和准备发送。",
                info.terminal && info.mac, example: "把下载里最大的五份文件整理成清单，存进文稿"
            )
            .disabled(!info.mac)
        }
    }
    private func tool(_ key: String, _ title: String, _ caption: String, _ on: Bool, example: String? = nil)
        -> some View
    {
        HStack(spacing: 12) {
            PluginMark(slug: key)
            VStack(alignment: .leading, spacing: 4) {
                Text(title).font(.system(size: 14, weight: .medium))
                Text(caption).captioned().fixedSize(horizontal: false, vertical: true)
                if examples, on, let example {
                    Quiet(example, "arrow.up.right", tint: .burnt) { ws.insert(example) }
                        .help("带到对话里试试")
                }
            }
            Spacer()
            Toggle(title, isOn: Binding(get: { on }, set: { ws.setTool(key, $0) })).labelsHidden().toggleStyle(
                .switch
            ).tint(Color.leaf).controlSize(.small)
        }
    }
}

struct JobsPage: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var selection = 0
    var jobs: [Job] { state.jobs.filter { selection == 0 || (selection == 1 ? $0.active : !$0.active) } }
    var body: some View {
        PageLayout("桌面任务", "所有工作区的派工和进度。回执会回到发起任务的对话。") {
            Push("项目目录", icon: "folder") { ws.present(.project) }
            Push("派发任务", icon: "plus", primary: true) { ws.insert(mode: .codex) }
        } content: {
            HStack(spacing: 14) {
                connection(
                    "Codex Desktop", "chevron.left.forwardslash.chevron.right",
                    state.system.codex ? "已检测到" : "未检测到", .project)
                connection("Antigravity", "triangle", state.system.agy ? "已连接" : "待连接", .settings)
            }
            Chips(choices: ["全部", "待处理", "已结束"], value: $selection)
            if jobs.isEmpty {
                EmptyState("桌面上的开发伙伴", "先确认开发需求和目录。下次在同一对话中派发，阿序会沿用桌面会话。", art: 2) {
                    Push("开发新插件", icon: "puzzlepiece.extension") { ws.present(.build(nil, "")) }
                }
            } else {
                LazyVStack(spacing: 13) {
                    ForEach(jobs) { job in
                        VStack(alignment: .leading, spacing: 13) {
                            HStack {
                                Pill(job.name, .dusk)
                                Quiet("回到「" + state.spaceName(job.space) + "」的原对话", "arrow.up.right") {
                                    ws.focus(job.space, thread: job.thread)
                                }
                                Spacer()
                                Text(job.at.date.label("MM-dd HH:mm")).captioned()
                            }
                            Text(job.prompt).font(.system(size: 15, weight: .medium)).lineLimit(5).lineSpacing(4)
                                .textSelection(.enabled)
                            if let path = job.cwd, job.plugin == nil {
                                Text(path).font(.system(size: 11.5, design: .monospaced)).foregroundStyle(
                                    Color.hint
                                ).textSelection(.enabled)
                            }
                            if job.status == "running" {
                                Text(job.phase == "started" ? "桌面已接管。若长时间没有变化，请检查对应的授权提示。" : "正在等待桌面应用接单…")
                                    .captioned()
                            }
                            if let result = job.result, !result.isEmpty {
                                DisclosureGroup("查看回执") { MarkdownText(result, size: 13).padding(10) }
                            }
                            JobActions(job: job)
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(18).surface()
                    }
                }
            }
        }
    }
    private func connection(_ name: String, _ icon: String, _ status: String, _ route: Panel) -> some View {
        Button {
            ws.present(route)
        } label: {
            HStack {
                Image(systemName: icon)
                Text(name).fontWeight(.medium)
                Spacer()
                Text(status).captioned()
                Image(systemName: "chevron.right").font(.caption).foregroundStyle(Color.hint)
            }.padding(15).surface()
        }.buttonStyle(Lift())
    }
}
struct AutomationPage: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var running = Set<String>()
    var items: [Schedule] { (state.goals + state.watches + state.routines).sorted { $0.clock < $1.clock } }
    var body: some View {
        PageLayout("自动化", "按 Mac 本地时间运行，唤醒后自动补跑。结果送回原对话。") {
            Push("新建自动化", icon: "plus", primary: true) { ws.present(.subscription(false)) }
        } content: {
            if items.isEmpty {
                Rule()
                EmptyState("每天，帮你看一眼", "交代一个长期任务、关注网页变化，或让插件按时运行。", art: 1) {
                    Push("定时运行插件", icon: "clock") { ws.present(.subscription(true)) }
                }
            } else {
                LazyVStack(spacing: 14) { ForEach(items, id: \.key) { item in card(item) } }
            }
        }
    }
    private func action(_ item: Schedule, _ op: String) {
        running.insert(item.key)
        ws.perform {
            defer { running.remove(item.key) }
            try await ws.link.act("subscription", ["id": item.id, "type": item.type, "action": op])
            try await ws.sync()
            if op == "run" { ws.toast("运行结束，可查看最新结果") }
        }
    }
    private func card(_ item: Schedule) -> some View {
        let p = state.plugins.first(where: { $0.slug == item.slug })
        let unavailable = item.type == "goal" ? false : item.slug == nil ? !state.system.web : p?.enabled != true
        let busy = item.state == "running" || running.contains(item.key)
        let prompt = item.prompt ?? ((p?.name ?? "插件") + "   " + (item.input ?? ""))
        return VStack(alignment: .leading, spacing: 12) {
            HStack {
                Pill(item.timing, .burnt)

                Quiet(state.spaceName(item.space), "arrow.up.right") { ws.focus(item.space, thread: item.thread) }
                if item.wx { Pill("微信提醒", .leaf) }
                Spacer()
                if busy {
                    if let progress = item.progress { Text(progress).captioned(.hint) }
                    ProgressView().controlSize(.small)
                } else if item.state == "finished" {
                    Pill("已完成", .leaf)
                } else if item.state == "cancelled" {
                    Pill("已取消")
                } else if item.state == "attention" {
                    Pill("请检查结果", .clay)
                } else if item.state == "retry" {
                    Pill("等待重试", .clay)
                } else if unavailable {
                    Pill("工具已停用")
                } else if item.enabled == 0 {
                    Pill("暂停中")
                } else if item.state == "failed" {
                    Pill("检查失败", .clay)
                } else {
                    Pill(item.state == "unchanged" ? "无变化" : "已启用", .leaf)
                }
            }
            Text(prompt).font(.system(size: 15, weight: .medium)).lineSpacing(5)
            if item.type == "goal", let due = item.retry ?? item.due, item.enabled == 1, !busy {
                Text("下次运行   " + due.date.label("MM-dd  HH:mm")).captioned(.hint)
            }
            if let url = item.url, let ref = URL(string: url), ref.scheme == "https" {
                Link(url, destination: ref).captioned(.burnt).lineLimit(2)
            }
            if let result = item.result {
                DisclosureGroup("最近一次结果 · " + (item.checked?.date.label("MM-dd  HH:mm") ?? item.lastDay ?? "手动执行"))
                {
                    MarkdownText(result, size: 13.5).padding(12)
                }
            }
            if item.type == "goal" { GoalHistory(item: item) }
            HStack {
                if item.state != "cancelled" {
                    Push("立即运行", icon: "play", small: true) { action(item, "run") }.disabled(unavailable || busy)
                    Push(item.enabled == 1 ? "暂停" : "恢复", small: true) {
                        action(item, item.enabled == 1 ? "pause" : "resume")
                    }
                    if item.type == "goal" {
                        Quiet("修改", "slider.horizontal.3") { ws.present(.editSchedule(item)) }.disabled(busy)
                    }
                }
                Spacer()
                DotButton("trash", "删除自动化") {
                    ws.confirm("删除这条自动化？", "之前的回执会保留在原来的对话里。") { action(item, "delete") }
                }
            }
        }.padding(18).surface()
    }
}

private struct GoalHistory: View {
    @EnvironmentObject private var ws: Workspace
    let item: Schedule
    @State private var open = false
    @State private var runs: [GoalRun] = []
    @State private var error = ""
    var body: some View {
        DisclosureGroup("运行记录", isExpanded: $open) {
            VStack(alignment: .leading, spacing: 9) {
                if !error.isEmpty {
                    Text(error).captioned(.clay)
                } else if runs.isEmpty {
                    Text("还没有运行记录").captioned(.hint)
                }
                ForEach(runs) { run in
                    DisclosureGroup {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(run.steps.enumerated()), id: \.offset) { _, step in
                                Text(step.label + " · " + step.detail).captioned(.hint)
                            }
                            if let result = run.result { MarkdownText(result, size: 13).textSelection(.enabled) }
                        }.frame(maxWidth: .infinity, alignment: .leading).padding(9)
                    } label: {
                        HStack {
                            Text(run.started.date.label("MM-dd  HH:mm"))
                            Text(run.label)
                            if run.attempts > 1 { Text("尝试 \(run.attempts) 次").captioned(.hint) }
                        }
                    }
                }
            }.frame(maxWidth: .infinity, alignment: .leading).padding(.vertical, 6)
        }.font(.system(size: 13.5))
            .task(id: "\(open) \(item.id) \(item.state ?? "") \(item.checked ?? 0) \(item.progress ?? "")") {
                guard open else { return }
                do {
                    let value = try await ws.link.call("goalHistory", ["id": item.id], as: [GoalRun].self)
                    guard !Task.isCancelled else { return }
                    runs = value
                    error = ""
                } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
            }
    }
}
