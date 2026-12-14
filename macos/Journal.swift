import AppKit
import SwiftUI

struct NoteForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    let memory: Memory?
    @State private var kind: Category
    @State private var bodyText: String
    @State private var when: Date
    @State private var image: Data?
    @State private var space: Int
    @State private var saving = false
    @State private var detail: MemoryDetail?
    @State private var clearMedia = false
    init(state: Snapshot, memory: Memory?, category: Category, trip: Bool) {
        self.state = state
        self.memory = memory
        _kind = State(initialValue: category)
        _bodyText = State(initialValue: memory?.body ?? "")
        _when = State(initialValue: memory?.at.date ?? .now)
        let target =
            trip && state.space.type != "travel" ? state.spaces.first(where: { $0.type == "travel" })?.id : nil
        _space = State(initialValue: memory?.space ?? target ?? state.space.id)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            Picker("类型", selection: $kind) {
                ForEach(Category.allCases.filter { $0 != .learned || memory?.category == .learned }) { k in
                    Text(k.label).tag(k)
                }
            }.labelsHidden().pickerStyle(.segmented)
            Text(kind.hint).captioned()
            if let memory, memory.category == .learned {
                DisclosureGroup(
                    "来自" + memory.sourceName + (detail?.category == "inference" ? " · 根据多次记录推测" : " · 查看原话")
                ) {
                    if let rows = detail?.evidence {
                        ForEach(rows) { item in
                            Text(item.at.date.label("M月d日") + "　" + item.body).captioned().lineLimit(2)
                        }
                    } else {
                        Text(detail?.sourceText ?? "正在读取原话…").captioned().lineLimit(5).textSelection(.enabled)
                    }
                }.font(.system(size: 13)).tint(Color.burnt).task(id: memory.id) {
                    detail = try? await ws.link.call("readMemory", ["id": memory.id], as: MemoryDetail.self)
                }
            }
            MultiInput(text: $bodyText, hint: kind == .moment ? "候船厅有架钢琴，琴凳有点矮…" : "写点什么…")
            if let memory, let thumb = memory.photo {
                LocalPhoto(id: thumb).frame(maxHeight: 85).clipShape(RoundedRectangle(cornerRadius: 9))
                    .task(id: memory.id) {
                        detail = try? await ws.link.call("readMemory", ["id": memory.id], as: MemoryDetail.self)
                    }
                if let text = detail?.mediaText, !text.isEmpty {
                    DisclosureGroup("照片的识别结果") {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(text).captioned().textSelection(.enabled).fixedSize(
                                horizontal: false, vertical: true)
                            Toggle("保存时清除识别结果，保留照片和配文", isOn: $clearMedia).toggleStyle(.checkbox)
                        }.padding(.top, 6)
                    }.font(.system(size: 13)).tint(Color.burnt)
                }
            } else if let image, let img = NSImage(data: image) {
                HStack {
                    Image(nsImage: img).resizable().scaledToFit().frame(maxHeight: 85).clipShape(
                        RoundedRectangle(cornerRadius: 9))
                    DotButton("xmark.circle", "移除照片") { self.image = nil }
                }
            } else if memory == nil && kind != .profile {
                Quiet("添加一张照片", "photo.badge.plus") { ws.chooseImage { image = $0 } }
            }
            HStack(spacing: 16) {
                if memory == nil {
                    Field("工作区") {
                        Picker("", selection: $space) { ForEach(state.spaces) { s in Text(s.name).tag(s.id) } }
                            .labelsHidden()
                    }
                }
                Field("记录时间") {
                    DatePicker("记录时间", selection: $when, displayedComponents: [.date, .hourAndMinute])
                        .labelsHidden()
                }
            }
            HStack {
                if let m = memory {
                    Quiet("删除", "trash", tint: .clay) {
                        ws.confirm(
                            "删除这条记忆？",
                            m.category == .learned
                                ? "阿序将不再引用这条记忆，保留原聊天和亲历记录。" : "原始记录、图片和对应输入会被移除。旧回复、已生成的作品和已导出的文件可能仍包含相关文字。"
                        ) { ws.forget(m.id) }
                    }
                }
                FormButtons(
                    memory == nil ? "存入记忆" : "保存修改",
                    disabled: saving || (bodyText.trimmed.isEmpty && image == nil) || bodyText.utf16.count > 11500,
                    action: save)
            }
        }
    }
    func save() {
        guard !saving else { return }
        saving = true
        ws.perform {
            defer { saving = false }
            if let m = memory {
                try await ws.link.act(
                    "memory",
                    ["id": m.id, "kind": kind.rawValue, "body": bodyText, "at": when.ms, "clearMedia": clearMedia])
                try await ws.sync()
                ws.present(nil)
                ws.toast("记忆已更新")
            } else {
                var values: Params = [
                    "space": space,
                    "text": bodyText.trimmed.isEmpty ? "一张照片" : bodyText.trimmed,
                    "mode": "moment", "recordKind": kind.rawValue,
                    "at": when.ms,
                ]
                if let image { values["image"] = image.base64EncodedString() }
                if space == state.space.id { values["thread"] = state.space.thread }
                let result = try await ws.link.call("chat", values, as: Reply.self)
                guard result.meta.memory != nil else { throw AxuError(result.body) }
                if space != state.space.id {
                    let s = try await ws.link.call("focus", ["space": space], as: Space.self)
                    try await ws.navigate(s, to: .memory)
                } else {
                    try await ws.sync()
                }
                ws.present(nil)
                ws.toast("已存入「" + state.spaceName(space) + "」")
            }
        }
    }
}
struct RecapForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var from: Date
    @State private var until: Date
    @State private var filter = false
    @State private var polish = false
    init(state: Snapshot) {
        self.state = state
        _from = State(initialValue: state.moments.last?.at.date ?? .now)
        _until = State(initialValue: state.moments.first?.at.date ?? .now)
    }
    private var start: Int { Calendar.current.startOfDay(for: from).ms }
    private var end: Int {
        (Calendar.current.date(byAdding: .day, value: 1, to: Calendar.current.startOfDay(for: until)) ?? until).ms
            - 1
    }
    var body: some View {
        if state.moments.isEmpty {
            EmptyState("先记下一段亲历", "写下原话，或者留下一张照片。", art: 0) {
                Push("去记录", primary: true) { ws.present(.memory(nil, .moment, false)) }
            }
        } else {
            let entries = state.moments.filter { !filter || (Int($0.at) >= start && Int($0.at) <= end) }
            VStack(alignment: .leading, spacing: 17) {
                Toggle("限定日期范围", isOn: $filter)
                if filter {
                    HStack {
                        DatePicker("从", selection: $from, displayedComponents: .date)
                        Spacer()
                        DatePicker("到", selection: $until, displayedComponents: .date)
                    }
                }
                HintBlock {
                    Text("\(entries.count) 段亲历  ·  \(entries.filter{$0.photo != nil}.count) 张照片").font(
                        .system(size: 15.5, weight: .semibold))
                    Text("默认在本机按时间整理原话，计划和攻略不计入。").captioned()
                }
                Toggle("另附一段 AI 润色稿", isOn: $polish).disabled(!state.system.modelReady)
                if polish { Text("发送选中的亲历文字，照片留在本机。生成的细节需要对照原话核对。").captioned(.burnt) }
                FormButtons("开始整理", disabled: entries.isEmpty) {
                    var values: Params = filter ? ["range": ["from": start, "to": end]] : [:]
                    values["mode"] = "recap"
                    values["polish"] = polish
                    ws.send(Draft(text: polish ? "帮我整理并润色回忆册" : "帮我整理回忆册"), extra: values, openDoc: true)
                }
            }
        }
    }
}
struct Editor: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    let doc: Document?
    @State private var title: String
    @State private var text: String
    @State private var generated: Bool
    @State private var saving = false
    @FocusState private var editingTitle: Bool
    init(state: Snapshot, doc: Document?, initial: String, ai: Bool) {
        self.state = state
        self.doc = doc
        _title = State(initialValue: doc?.title ?? "")
        _text = State(initialValue: doc?.body ?? initial)
        _generated = State(initialValue: ai)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            if doc == nil {
                Picker("创作方式", selection: $generated) {
                    Text("自己写").tag(false)
                    Text("请阿序起草").tag(true)
                }.pickerStyle(.segmented).labelsHidden()
            }
            if !generated {
                Field("标题") {
                    TextField("未命名文档", text: $title).textFieldStyle(.plain).fieldSurface().focused($editingTitle)
                }
            }
            Field(generated ? "创作要求" : "正文 · 支持 Markdown") {
                MultiInput(
                    text: $text, hint: generated ? "为周末的两天一夜做一份攻略…" : "从这里开始…", height: generated ? 150 : 240,
                    mono: !generated)
            }
            FormButtons(
                generated ? "开始起草" : "保存作品",
                disabled: saving || text.trimmed.isEmpty || (!generated && title.trimmed.isEmpty), action: save)
        }
    }
    func save() {
        if generated {
            ws.send(Draft(text: text, mode: .document), openDoc: true)
            return
        }
        if saving { return }
        saving = true
        ws.perform {
            defer { saving = false }
            var p: Params = ["title": title, "body": text]
            let id: Int
            if let doc {
                id = doc.id
                p["id"] = id
                try await ws.link.act("doc", p)
            } else {
                p["space"] = state.space.id
                let value = try await ws.link.call("doc", p, as: NewID.self)
                id = value.id
            }
            try await ws.sync()
            ws.present(.reader(id))
        }
    }
}
struct Reader: View {
    @EnvironmentObject private var ws: Workspace
    let id: Int
    @State private var doc: Document?
    @State private var failure = ""
    @State private var exporting = false
    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            if let doc {
                HStack(spacing: 9) {
                    Push("编辑", icon: "pencil", small: true) { ws.present(.editor(doc, "", false)) }
                    Push("导出 Markdown", icon: "square.and.arrow.down", small: true) {
                        ws.export("exportDoc", id: id)
                    }
                    if doc.isRecap {
                        Push("原图与文字", icon: "archivebox", small: true) {
                            ws.export("exportDoc", id: id, zip: true)
                        }
                        Push(exporting ? "正在排版…" : "导出 PDF", icon: "book", primary: true, small: true) {
                            exporting = true
                            ws.perform {
                                defer { exporting = false }
                                try await ws.exportBook(doc)
                            }
                        }.disabled(exporting)
                    }
                    Spacer()
                    DotButton("trash", "删除作品") {
                        ws.confirm("删除作品？", "会保留原始记忆和聊天记录。") {
                            ws.change("doc", ["id": id, "delete": true], note: "已删除作品")
                        }
                    }
                }
                Rule()
                MarkdownText(
                    (doc.body ?? "").replacingOccurrences(of: "^# .+\\n", with: "", options: .regularExpression),
                    size: 15)
                if let items = doc.sources, !items.isEmpty {
                    Rule().padding(.vertical, 7)
                    Text("当时的片段").font(.song(22))
                    ForEach(items) { m in
                        HStack(alignment: .top, spacing: 14) {
                            Color(hex: 0xe9dccc).frame(width: 2)
                            VStack(alignment: .leading, spacing: 8) {
                                Text(m.at.date.label("yyyy年M月d日   HH:mm")).captioned(.burnt)
                                if let image = m.photo {
                                    LocalPhoto(id: image).frame(maxHeight: 350).clipShape(
                                        RoundedRectangle(cornerRadius: 12))
                                }
                                Text(m.body).lineSpacing(5).textSelection(.enabled).fixedSize(
                                    horizontal: false, vertical: true)
                            }
                        }.fixedSize(horizontal: false, vertical: true)
                    }
                }
            } else if !failure.isEmpty {
                Text(failure).captioned(.clay)
            } else {
                ProgressView().controlSize(.small)
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
            .task(id: id) {
                if doc == nil {
                    do { doc = try await ws.link.call("readDoc", ["id": id], as: Document.self) } catch {
                        failure = error.localizedDescription
                    }
                }
            }
    }
}
struct AutomationForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    let item: Schedule?
    @State private var kind: String
    @State private var cadence: String
    @State private var interval: Double
    private var isPlugin: Bool { kind == "plugin" }
    @State private var url = ""
    @State private var prompt = ""
    @State private var clock = Calendar.current.date(bySettingHour: 9, minute: 0, second: 0, of: .now) ?? .now
    @State private var selected: String
    @State private var wx = false
    @State private var saving = false
    init(state: Snapshot, plugin: Bool, item: Schedule? = nil) {
        self.state = state
        self.item = item
        _kind = State(initialValue: plugin ? "plugin" : "goal")
        let frequency = item?.cadence ?? "daily"
        _cadence = State(initialValue: frequency.hasPrefix("interval") ? "interval" : frequency)
        _interval = State(initialValue: Double(frequency.dropFirst(8)) ?? 60)
        if let item {
            _prompt = State(initialValue: item.prompt ?? "")
            _wx = State(initialValue: item.wx)
            if let due = item.due { _clock = State(initialValue: due.date) }
        }
        _selected = State(initialValue: state.enabled.first?.slug ?? "")
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 17) {
            if item == nil {
                Picker("类型", selection: $kind) {
                    Text("交代任务").tag("goal")
                    Text("关注网页").tag("watch")
                    Text("定时运行插件").tag("plugin")
                }.labelsHidden().pickerStyle(.segmented).onChange(of: kind) { _, _ in prompt = "" }
            }
            if kind == "goal" {
                Field("希望我做什么？", hint: "按时调用对话模型和工具。跟踪到新变化时再提醒你。") {
                    MultiInput(text: $prompt, hint: "例如，查看两家机构的公开公告，对比本周新增项目，附上原文链接。", height: 92)
                }
                HStack {
                    Picker("频率", selection: $cadence) {
                        ForEach(Schedule.frequencies, id: \.0) { f in Text(f.1).tag(f.0) }
                        Text("按间隔").tag("interval")
                    }
                    if cadence == "interval" {
                        Stepper("每 \(Int(interval)) 分钟", value: $interval, in: 5...9999, step: 5)
                    } else {
                        DatePicker(
                            "执行时间", selection: $clock,
                            displayedComponents: cadence == "once" ? [.date, .hourAndMinute] : .hourAndMinute
                        ).labelsHidden()
                    }
                }
            } else if isPlugin {
                Field("插件") {
                    Picker("插件", selection: $selected) {
                        ForEach(state.enabled) { p in
                            if let m = p.installed { Text(m.name).tag(p.slug) }
                        }
                    }.labelsHidden().frame(maxWidth: .infinity)
                }
                Field("命令参数", hint: "按已授予的权限真实执行，包括写入操作。") {
                    TextField("参数可留空，例如 本周", text: $prompt).textFieldStyle(.plain).fieldSurface()
                }
            } else {
                Field("网页或 RSS", hint: state.system.web ? "只读取公开的 HTTPS 页面，访问受限时会说明。" : "先在插件页打开网页读取。") {
                    TextField("https://…", text: $url).textFieldStyle(.plain).fieldSurface()
                }
                Field("希望留意哪些变化？") {
                    MultiInput(text: $prompt, hint: "例如，只总结新增的实习岗位，保留职位名和链接。", height: 64)
                }
            }
            if kind != "goal" { DatePicker("每天执行时间", selection: $clock, displayedComponents: .hourAndMinute) }
            if item == nil {
                Toggle(state.weixin.connected ? "同时发送到微信" : "连接微信后可以开启提醒", isOn: $wx).disabled(
                    !state.weixin.connected)
            }
            FormButtons(
                item == nil ? "创建自动化" : "保存修改",
                disabled: saving
                    || (kind == "goal"
                        ? prompt.trimmed.isEmpty || (cadence == "once" && clock <= Date.now)
                        : isPlugin ? selected.isEmpty : url.trimmed.isEmpty || !state.system.web),
                action: save)
        }
    }
    func save() {
        guard !saving else { return }
        saving = true
        ws.perform {
            defer { saving = false }
            var p = state.space.params
            p["type"] = kind
            p["wx"] = wx
            p["clock"] = clock.label("HH:mm")
            p["url"] = url.trimmed
            p["slug"] = selected
            p["text"] = prompt.trimmed
            p["prompt"] = prompt.trimmed.isEmpty ? "总结新增内容并保留原链接" : prompt.trimmed
            if kind == "goal" {
                p["cadence"] = cadence == "interval" ? "interval" + String(Int(interval)) : cadence
                if cadence == "once" { p["due"] = Int(clock.timeIntervalSince1970 * 1000) }
            }
            if let item { p["id"] = item.id }
            try await ws.link.act(item == nil ? "subscribe" : "updateGoal", p)
            try await ws.sync()
            ws.go(.automation)
            ws.toast(item == nil ? "已创建自动化" : "已更新任务")
        }
    }
}
