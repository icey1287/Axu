import AppKit
import SwiftUI

private final class MessageBox: NSTextView {
    var submit: (() -> Void)?
    var pasteImage: ((Data) -> Void)?
    override func keyDown(with event: NSEvent) {
        let send = event.keyCode == 36 || event.keyCode == 76
        if send && !hasMarkedText() && !event.modifierFlags.contains(.shift)
            && !event.modifierFlags.contains(.option)
        {
            submit?()
        } else {
            super.keyDown(with: event)
        }
    }
    override func paste(_ sender: Any?) {
        let board = NSPasteboard.general
        if let bytes = board.data(forType: .png), let pasteImage {
            pasteImage(bytes)
            return
        }
        super.pasteAsPlainText(sender)
    }
}
private struct MessageEditor: NSViewRepresentable {
    @Binding var text: String
    let large: Bool
    let token: Int
    let blocked: Bool
    let submit: () -> Void
    let paste: (Data) -> Void
    @Binding var height: CGFloat
    final class Coordinator: NSObject, NSTextViewDelegate {
        var parent: MessageEditor
        var focusToken = -1
        init(_ parent: MessageEditor) { self.parent = parent }
        func textDidChange(_ notification: Notification) {
            guard let view = notification.object as? MessageBox, !view.hasMarkedText() else { return }
            parent.text = view.string
            resize(view)
        }
        func resize(_ view: NSTextView) {
            guard let layout = view.layoutManager, let container = view.textContainer else { return }
            layout.ensureLayout(for: container)
            let h = min(154, ceil(layout.usedRect(for: container).height) + 6)
            if abs(parent.height - h) > 1 { DispatchQueue.main.async { [weak self] in self?.parent.height = h } }
        }
    }
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        let view = MessageBox(frame: .zero)
        view.isVerticallyResizable = true
        view.isHorizontallyResizable = false
        view.autoresizingMask = [.width]
        view.textContainer?.widthTracksTextView = true
        view.textContainer?.lineFragmentPadding = 1
        view.textContainerInset = NSSize(width: 0, height: 2)
        view.isRichText = false
        view.allowsUndo = true
        view.drawsBackground = false
        view.textColor = NSColor(calibratedRed: 0.20, green: 0.21, blue: 0.18, alpha: 1)
        view.font = .systemFont(ofSize: large ? 15.5 : 15)
        view.insertionPointColor = NSColor.controlAccentColor
        view.isAutomaticQuoteSubstitutionEnabled = false
        view.isAutomaticDashSubstitutionEnabled = false
        view.isAutomaticTextReplacementEnabled = false
        view.isContinuousSpellCheckingEnabled = false
        view.setAccessibilityLabel("消息")
        view.delegate = context.coordinator
        scroll.documentView = view
        return scroll
    }
    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? MessageBox else { return }
        let coordinator = context.coordinator
        coordinator.parent = self
        view.submit = submit
        view.pasteImage = paste
        view.isEditable = !blocked
        if view.string != text && !view.hasMarkedText() {
            view.string = text
            view.setSelectedRange(NSRange(location: text.utf16.count, length: 0))
            coordinator.resize(view)
        }
        if token != coordinator.focusToken && !blocked {
            coordinator.focusToken = token
            DispatchQueue.main.async { [weak view] in
                if let view, view.isEditable { view.window?.makeFirstResponder(view) }
            }
        }
    }
}

struct Composer: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    var large = false
    @State private var height: CGFloat = 24
    @State private var over = false
    private var empty: Bool {
        ws.draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && ws.draft.picture == nil
            && ws.draft.attachment == nil
    }
    private var hint: String {
        if let file = ws.draft.attachment { return file.audio ? "想听写，还是提炼录音要点？" : "想了解这份文档的什么内容？" }
        guard ws.draft.picture != nil else { return ws.draft.mode.placeholder }
        return ws.draft.mode == .moment ? "为照片写一句话…" : "问问照片里的细节，或写下这一刻…"
    }
    var suggestions: [(String, String)] {
        guard ws.draft.mode == .auto, ws.draft.text == "/" else { return [] }
        return [("记下，", "记一件事"), ("帮我做个插件，", "做个插件"), ("写一份", "写文档"), ("你能做什么？", "更多用法")]
    }
    private func attach(_ data: Data) {
        guard data.count <= 8 * 1024 * 1024 else {
            ws.toast("照片超过 8 MB。")
            return
        }
        ws.draft.picture = data
        ws.draft.attachment = nil
        if ws.draft.mode != .moment { ws.draft.mode = .auto }
        ws.focusToken += 1
    }
    var body: some View {
        VStack(alignment: .leading, spacing: large ? 13 : 9) {
            if let pic = ws.draft.picture, let img = NSImage(data: pic) {
                HStack {
                    Image(nsImage: img).resizable().scaledToFill().frame(width: 72, height: 64).clipShape(
                        RoundedRectangle(cornerRadius: 9))
                    DotButton("xmark.circle.fill", "移除照片") {
                        ws.draft.picture = nil
                        ws.draft.mode = .auto
                    }
                }
            }
            if let file = ws.draft.attachment {
                HStack(spacing: 10) {
                    Image(systemName: file.audio ? "waveform" : "doc.text").foregroundStyle(Color.burnt)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(file.name).font(.system(size: 13, weight: .medium)).lineLimit(1).truncationMode(
                            .middle)
                        Text(file.audio ? "在本机转为文字" : "在本机提取文字").captioned()
                    }
                    Spacer()
                    DotButton("xmark.circle.fill", "移除附件") { ws.draft.attachment = nil }
                }.padding(11).background(Color.soft, in: RoundedRectangle(cornerRadius: 11))
            }
            ZStack(alignment: .topLeading) {
                if ws.draft.text.isEmpty {
                    Text(hint)
                        .font(.system(size: large ? 15.5 : 15)).foregroundStyle(Color(hex: 0x9c9e94)).padding(
                            .top, 3
                        ).padding(.leading, 1)
                        .allowsHitTesting(false)
                }
                MessageEditor(
                    text: Binding(get: { ws.draft.text }, set: { ws.draft.text = $0 }), large: large,
                    token: ws.focusToken, blocked: ws.panel != nil, submit: { ws.send() }, paste: attach,
                    height: $height
                )
                .frame(height: max(large ? 52 : 28, height))
            }.padding(.horizontal, 4)
            if !suggestions.isEmpty {
                HStack(spacing: 5) {
                    ForEach(suggestions, id: \.0) { cmd in
                        Button {
                            ws.insert(cmd.0)
                        } label: {
                            HStack(spacing: 5) {
                                Text(cmd.1).foregroundStyle(Color.burnt).lineLimit(1)
                            }.font(.system(size: 12)).padding(6).background(
                                Color.soft, in: RoundedRectangle(cornerRadius: 7))
                        }.buttonStyle(.plain)
                    }
                }
            }
            HStack(spacing: 5) {
                DotButton("photo.badge.plus", "添加照片", size: 16) { ws.chooseImage(attach) }
                DotButton("paperclip", "添加文档或录音", size: 16) { ws.chooseAttachment() }
                Menu {
                    ForEach(state.enabled) { p in
                        if let m = p.installed {
                            Button(m.name) { ws.insert(m.starter) }
                        }
                    }
                    Divider()
                    Button("开发新插件…") { ws.present(.build(nil, "")) }
                    Button("管理插件") { ws.go(.plugins) }
                } label: {
                    Image(systemName: "puzzlepiece.extension").font(.system(size: 16)).foregroundStyle(Color.hint)
                        .frame(width: 27, height: 29)
                }.menuIndicator(.hidden).menuStyle(.borderlessButton).fixedSize().help("使用插件")
                Color.edge.frame(width: 1, height: 15).padding(.horizontal, 7)
                Menu {
                    ForEach(Mode.allCases) { mode in
                        Button {
                            ws.draft.mode = mode
                            ws.focusToken += 1
                        } label: {
                            Label(mode.name, systemImage: ws.draft.mode == mode ? "checkmark" : mode.symbol)
                        }.disabled(
                            mode != .auto
                                && (ws.draft.attachment != nil || (ws.draft.picture != nil && mode != .moment)))
                    }
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: ws.draft.mode.symbol)
                        Text(ws.draft.mode.name)
                        Image(systemName: "chevron.down").font(.system(size: 10))
                    }.padding(.horizontal, 4).foregroundStyle(
                        ws.draft.mode == .auto ? Color(hex: 0x606458) : .burnt)
                }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("选择处理方式")
                Spacer()
                if ws.draft.mode == .auto || ws.draft.mode == .document {
                    Quiet(state.level.name, state.level.icon, tint: state.level == .space ? .hint : .burnt) {
                        ws.present(.level)
                    }.help("选择对话能参考的内容")
                    Color.clear.frame(width: 3, height: 1)
                }
                if ws.draft.text.utf16.count > 10800 { Text("\(ws.draft.text.utf16.count) / 12000").captioned() }
                Button {
                    if ws.busy { ws.stop() } else { ws.send() }
                } label: {
                    Image(systemName: ws.busy ? "stop.fill" : "arrow.up")
                        .font(.system(size: ws.busy ? 12 : 17, weight: .semibold)).foregroundStyle(.white)
                        .frame(width: 34, height: 34).background(
                            ws.busy ? Color.ink : (empty ? Color(hex: 0xe99a5c) : Color.ember), in: Circle())
                }.buttonStyle(Lift()).help(ws.busy ? "停止生成" : "发送").accessibilityLabel(ws.busy ? "停止生成" : "发送")
            }
        }
        .padding(.horizontal, 16).padding(.top, large ? 19 : 15).padding(.bottom, 13)
        .background(
            RoundedRectangle(cornerRadius: 19).fill(.white).shadow(
                color: Color(hex: 0x6d4e29).opacity(0.065), radius: 13, y: 6)
        )
        .overlay(RoundedRectangle(cornerRadius: 19).stroke(over ? Color.ember : Color(hex: 0xe1e0d8)))
        .dropDestination(for: URL.self) { urls, _ in
            guard urls.count == 1, let url = urls.first, url.isFileURL else {
                ws.toast("请一次拖入一份附件。")
                return false
            }
            if ["jpg", "jpeg", "png", "webp", "heic", "heif"].contains(url.pathExtension.lowercased()) {
                return ws.loadPhoto(url, attach)
            }
            return ws.acceptAttachment(url)
        } isTargeted: {
            over = $0
        }
    }
}

struct Conversation: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    var body: some View {
        if state.history.isEmpty && !ws.busy {
            Home(state: state)
        } else {
            VStack(spacing: 0) {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 16) {
                            if state.more && ws.limit < 2000 {
                                Quiet("加载更早的消息", "arrow.up") {
                                    ws.limit += 80
                                    ws.refresh()
                                }.frame(maxWidth: .infinity)
                            }
                            ForEach(Array(state.history.enumerated()), id: \.element.id) { i, line in
                                if i == 0
                                    || !Calendar.current.isDate(
                                        line.at.date, inSameDayAs: state.history[i - 1].at.date)
                                {
                                    HStack(spacing: 12) {
                                        Rule()
                                        Text(line.at.date.label("M月d日")).captioned().fixedSize()
                                        Rule()
                                    }.padding(.vertical, 5)
                                }
                                Bubble(line: line, state: state)
                            }
                            if let draft = ws.pending[state.space.key], state.history.last?.role != "user" {
                                UserBalloon(
                                    text: draft.attachment.map { "附件 · " + $0.name + "\n" + draft.text }
                                        ?? draft.text, picture: draft.picture)
                            }
                            if ws.busy {
                                HStack(alignment: .top, spacing: 12) {
                                    Mascot(size: 27)
                                    if let text = ws.previews[state.space.key], !text.isEmpty {
                                        Text(verbatim: text).font(.system(size: 14.5)).lineSpacing(5)
                                            .fixedSize(horizontal: false, vertical: true).padding(.top, 4)
                                    } else {
                                        ProgressView().controlSize(.small).padding(.top, 6)
                                        Text("正在处理…").captioned().padding(.top, 6)
                                    }
                                }
                            }
                            Color.clear.frame(height: 2).id("end")
                        }
                        .frame(maxWidth: 800).padding(.horizontal, 36).padding(.vertical, 15).frame(
                            maxWidth: .infinity)
                    }
                    .defaultScrollAnchor(.bottom)
                    .onChange(of: state.history.last?.id, initial: true) { _, _ in
                        DispatchQueue.main.async { proxy.scrollTo("end", anchor: .bottom) }
                    }
                    .onChange(of: ws.previews[state.space.key]?.count) { _, _ in
                        DispatchQueue.main.async { proxy.scrollTo("end", anchor: .bottom) }
                    }
                    .onChange(of: ws.busy) { _, _ in
                        DispatchQueue.main.async { proxy.scrollTo("end", anchor: .bottom) }
                    }
                }
                VStack(spacing: 9) {
                    Composer(state: state)
                    HStack {
                        Button {
                            ws.present(.models(false))
                        } label: {
                            Label(state.system.modelLabel, systemImage: "sparkles").lineLimit(1)
                                .foregroundStyle(state.system.modelReady ? Color.hint : Color.burnt)
                        }.buttonStyle(.plain).help("选择对话模型")
                        Text("· " + state.space.name).lineLimit(1)
                        Spacer()
                        Text("⇧ Return 换行")
                    }.font(.system(size: 11.5)).foregroundStyle(Color.faint).padding(.horizontal, 9)
                }.frame(maxWidth: 800).padding(.horizontal, 36).padding(.top, 8).padding(.bottom, 14)
            }
        }
    }
}
private struct UserBalloon: View {
    @EnvironmentObject private var ws: Workspace
    let text: String
    var picture: Data?
    var photo: Int?
    var body: some View {
        HStack {
            Spacer(minLength: 75)
            VStack(alignment: .leading, spacing: 8) {
                if let photo {
                    Button {
                        ws.present(.photo(photo))
                    } label: {
                        LocalPhoto(id: photo).frame(maxWidth: 235, maxHeight: 185).clipShape(
                            RoundedRectangle(cornerRadius: 10))
                    }.buttonStyle(.plain)
                } else if let picture, let img = NSImage(data: picture) {
                    Image(nsImage: img).resizable().scaledToFit().frame(maxWidth: 235, maxHeight: 185)
                }
                if !text.isEmpty {
                    Text(text).textSelection(.enabled).lineSpacing(6).font(.system(size: 14.5)).fixedSize(
                        horizontal: false, vertical: true)
                }
            }.padding(.horizontal, 16).padding(.vertical, 12).background(
                Color(hex: 0xf1eee5), in: RoundedRectangle(cornerRadius: 16))
        }
    }
}
private struct Bubble: View {
    @EnvironmentObject private var ws: Workspace
    let line: ChatLine
    let state: Snapshot
    @State private var hover = false
    private var canKeep: Bool {
        line.role == "user" && line.photo == nil && line.meta.local != true && line.meta.learned == nil
            && line.body != "[已删除的记录]"
    }
    private var learned: [Memory] {
        guard line.meta.learned != nil else { return [] }
        return state.memories.filter { $0.source == line.id && $0.category == .learned }
    }
    private func keep(_ category: Category) {
        var params = state.space.params
        params["id"] = line.id
        params["kind"] = category.rawValue
        let action = { ws.change("rememberMessage", params, note: "已保存为" + category.label) }
        if category == .profile {
            ws.confirm("保存为个人偏好？", "其他工作区也能参考这句话。可以在记忆库编辑或删除。", action)
        } else {
            action()
        }
    }
    var body: some View {
        let meta = line.meta
        let user = line.role == "user"
        VStack(alignment: user ? .trailing : .leading, spacing: 0) {
            if user {
                UserBalloon(text: line.body, photo: line.photo)
                if !learned.isEmpty {
                    ForEach(learned) { item in
                        Quiet("记下了 · " + String(item.body.prefix(24)), "sparkles", tint: .leaf) {
                            ws.present(.memory(item, item.category, false))
                        }.padding(.top, 5)
                    }
                } else if let memory = state.memories.first(where: { $0.id == meta.memory }) {
                    Quiet("已记为" + memory.category.label, memory.category.icon, tint: .leaf) {
                        ws.present(.memory(memory, memory.category, false))
                    }.padding(.top, 5)
                }
            } else {
                HStack(alignment: .top, spacing: 12) {
                    Mascot(size: 27)
                    VStack(alignment: .leading, spacing: 9) {
                        HStack(spacing: 10) {
                            Text("阿序").font(.system(size: 13.5, weight: .semibold))
                            if meta.background == true { Pill("后台回执", .dusk) }
                            if meta.plugin != nil { Pill("插件", .burnt) }
                            Text(line.at.date.label("HH:mm")).font(.system(size: 11.5)).foregroundStyle(
                                Color.faint)
                        }.padding(.top, 4)
                        if let steps = meta.steps, steps.count > 1 || steps.first?.status == "failed" {
                            DisclosureGroup {
                                ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                                    HStack {
                                        Text("\(index + 1)  " + step.label)
                                        Spacer()
                                        Text(step.detail).foregroundStyle(
                                            step.status == "failed" ? Color.burnt : Color.hint)
                                    }
                                }
                            } label: {
                                Text(
                                    "执行了 \(steps.count) 步"
                                        + (steps.contains { $0.status == "failed" } ? " · \(steps.filter { $0.status == "failed" }.count) 步未成功" : ""))
                            }.font(.system(size: 12, weight: .medium)).foregroundStyle(Color.leaf)
                        } else if let steps = meta.actions, !steps.isEmpty {
                            Label(steps.joined(separator: "  ›  "), systemImage: "checkmark.circle")
                                .font(.system(size: 12, weight: .medium)).foregroundStyle(Color.leaf)
                                .accessibilityLabel("已完成" + steps.joined(separator: "，"))
                        }
                        if let kind = meta.confirmation {
                            Text(verbatim: line.body).foregroundStyle(Color.ink).textSelection(.enabled)
                            if meta.via == "mac", state.history.last?.id == line.id,
                                Date().timeIntervalSince(line.at.date) < 900,
                                let title = ["overwrite": "确认覆盖", "delete": "移到废纸篓", "send": "确认发送"][kind]
                            {
                                HStack(spacing: 12) {
                                    Push(
                                        title,
                                        icon: kind == "send"
                                            ? "paperplane" : kind == "delete" ? "trash" : "checkmark",
                                        primary: true, small: true
                                    ) {
                                        ws.send(Draft(text: title))
                                    }
                                    Quiet("取消", "xmark", tint: .hint) { ws.send(Draft(text: "取消")) }
                                }.padding(.top, 4).disabled(ws.busy)
                            }
                        } else {
                            MarkdownText(line.body).foregroundStyle(meta.error == true ? Color.clay : Color.ink)
                        }
                        if let job = state.jobs.first(where: { $0.id == meta.job }),
                            job.active || meta.background == true
                        {
                            JobActions(job: job)
                        }
                        if let m = state.memories.first(where: { $0.id == meta.memory }) {
                            Quiet(m.category.label + " · 查看记录", m.category.icon, tint: .leaf) {
                                ws.present(.memory(m, m.category, false))
                            }
                        }
                        if let doc = state.docs.first(where: { $0.id == meta.doc }) {
                            Push("打开《" + doc.title + "》", icon: "doc.text", small: true) {
                                ws.present(.reader(doc.id))
                            }
                        }
                        if let files = meta.files, !files.isEmpty, state.system.mac {
                            DisclosureGroup("在访达中查看（\(files.count)）") {
                                VStack(alignment: .leading, spacing: 5) {
                                    ForEach(Array(files.enumerated()), id: \.offset) { index, file in
                                        Quiet(file.name, "folder", tint: .dusk) {
                                            var args = state.space.params
                                            args["id"] = line.id
                                            args["index"] = index
                                            ws.change("revealResult", args)
                                        }.help(file.path)
                                    }
                                }.padding(.top, 4)
                            }.font(.system(size: 12.5)).foregroundStyle(Color.dusk)
                        }
                        if let links = meta.links {
                            ForEach(Array(links.prefix(6).enumerated()), id: \.offset) { _, item in
                                if let url = URL(string: item.url), url.scheme == "https" {
                                    Link(destination: url) {
                                        Label(item.title, systemImage: "arrow.up.right").lineLimit(1)
                                    }.font(.system(size: 12.5)).foregroundStyle(Color.burnt)
                                }
                            }
                        }
                        if let refs = meta.refs, !refs.isEmpty {
                            ForEach(state.memories.filter { refs.contains($0.id) }.prefix(4)) { m in
                                Quiet(m.category.label + " · " + String(m.body.prefix(38)), "link") {
                                    ws.present(.memory(m, m.category, false))
                                }
                            }
                        }
                    }
                }
            }
            HStack(spacing: 2) {
                if user {
                    Spacer()
                    Text((meta.via == "wechat" ? "微信 · " : "") + line.at.date.label("HH:mm")).captioned()
                }
                DotButton("doc.on.doc", "复制消息", size: 12) { ws.copy(line.body) }
                if !user {
                    DotButton("folder.badge.plus", "保存为作品", size: 12) {
                        ws.present(.editor(nil, line.body, false))
                    }
                    if let count = meta.historyCount, let level = meta.level {
                        let sources = (meta.context?.count ?? 0) + (meta.documents?.count ?? 0)
                        let usage = [
                            count > 0 ? "\(count / 2) 轮历史" : nil,
                            sources > 0 ? "\(sources) 份资料" : nil
                        ].compactMap { $0 }.joined(separator: " · ")
                        Quiet(usage.isEmpty ? level.name : usage, level.icon) {
                            ws.present(.context(meta))
                        }
                    } else if let refs = meta.context, !refs.isEmpty {
                        Quiet("参考了 \(refs.count) 条记忆") { ws.present(.context(meta)) }
                    }
                }
            }.padding(.leading, user ? 0 : 34).opacity(hover || !user ? 1 : 0)
        }.onHover { hover = $0 }
            .contextMenu {
                Button("复制") { ws.copy(line.body) }
                if canKeep {
                    Button("存为本区笔记") { keep(.note) }
                    Button("存为个人偏好…") { keep(.profile) }
                }
                Button("保存为作品") { ws.present(.editor(nil, line.body, false)) }
            }
    }
}
struct JobActions: View {
    @EnvironmentObject private var ws: Workspace
    let job: Job
    var body: some View {
        HStack(spacing: 8) {
            if job.status == "pending" { Push("开始", primary: true, small: true) { ws.job(job, "approve") } }
            if ["pending", "queued"].contains(job.status) { Push("取消", small: true) { ws.job(job, "cancel") } }
            if job.external != nil || (job.agent == "agy" && job.status == "handed") {
                Push("打开桌面对话", icon: "arrow.up.forward", small: true) { ws.job(job, "open") }
            }
            if job.status == "running" { Quiet("停止跟踪") { ws.job(job, "detach") } }
            if let slug = job.plugin, job.status == "done" {
                Push("审阅插件", icon: "puzzlepiece.extension", small: true) { ws.present(.plugin(slug)) }
            }
            if let slug = job.plugin, job.status == "failed" || job.status == "interrupted" {
                Push("继续修改", icon: "square.and.pencil", small: true) {
                    let current = ws.snapshot?.plugins.contains(where: { $0.slug == slug }) == true
                    ws.present(
                        .build(
                            current ? slug : nil,
                            "上次的要求是「" + String(job.prompt.prefix(250)) + "」。请修复并返回完整版本。" + (job.result ?? "")))
                }
            }
            Pill(job.statusLabel, job.status == "failed" ? .clay : job.active ? .burnt : .leaf)
        }
    }
}
