import SwiftUI

private enum ChatSource: String, CaseIterable, Identifiable {
    case agent, api, local, offline
    var id: Self { self }
    var label: String {
        switch self {
        case .agent: return "使用已有 Agent"
        case .api: return "模型 API"
        case .local: return "本地模型"
        case .offline: return "暂时离线"
        }
    }
}

// Keys are never read back from the core. Omitting a key specifically means
// "reuse this role's credential at the same endpoint".
struct ServiceDraft: Equatable {
    var base, model: String
    let savedAt: String?
    var key = ""
    var reusesKey: Bool { savedAt == base.trimmed && key.isEmpty }
    var ready: Bool { !base.trimmed.isEmpty && !model.trimmed.isEmpty }
    var params: Params {
        var data: Params = ["base": base, "model": model]
        if !reusesKey { data["key"] = key }
        return data
    }
    mutating func changeAddress(_ address: String) {
        if base != address { key = "" }
        base = address
    }
    mutating func choose(_ provider: Provider?) {
        changeAddress(provider?.base ?? "")
        model = provider?.model ?? ""
    }
}

struct ModelForm: View {
    @EnvironmentObject private var ws: Workspace
    let info: AppInfo
    let welcome: Bool
    @State private var source: ChatSource
    @State private var remote: ServiceDraft
    @State private var local: ServiceDraft
    @State private var intent: ServiceDraft
    @State private var useIntent: Bool
    @State private var expanded = false
    @State private var agent: String
    @State private var agentModel: String
    @State private var agents: [AgentInfo] = []
    @State private var saving = false
    @State private var problem = ""
    @State private var formHeight: CGFloat = 420

    init(info: AppInfo, welcome: Bool) {
        self.info = info
        self.welcome = welcome
        let current = ChatSource(rawValue: info.backend) ?? .agent
        _source = State(initialValue: welcome || current == .offline ? .agent : current)
        _agent = State(initialValue: current == .agent ? info.backend : "")
        _agentModel = State(initialValue: info.agentModel)
        let saved = ServiceDraft(base: info.base, model: info.model, savedAt: info.hasKey ? info.base : nil)
        let isLocal = ["localhost", "127.0.0.1", "::1", "[::1]"].contains(URL(string: info.base)?.host ?? "")
        func preset(_ local: Bool) -> ServiceDraft {
            let item = info.providers.first { ($0.local ?? false) == local }
            return ServiceDraft(base: item?.base ?? "", model: item?.model ?? "", savedAt: nil)
        }
        _remote = State(initialValue: isLocal ? preset(false) : saved)
        _local = State(initialValue: isLocal ? saved : preset(true))
        _intent = State(
            initialValue: ServiceDraft(
                base: info.routerBase, model: info.routerModel, savedAt: info.hasRouterKey ? info.routerBase : nil)
        )
        _useIntent = State(initialValue: !info.router.isEmpty)
        _expanded = State(initialValue: !info.router.isEmpty)
    }
    private var ready: Bool {
        if source == .offline { return true }
        if useIntent && (!intent.ready || (!intent.reusesKey && intent.key.trimmed.isEmpty)) { return false }
        switch source {
        case .agent: return agents.contains { $0.id == agent && ["installed", "available"].contains($0.status) }
        case .api: return remote.ready && (remote.reusesKey || !remote.key.trimmed.isEmpty)
        case .local: return local.ready
        case .offline: return true
        }
    }
    private func save() {
        guard ready && !saving else { return }
        let panel = ws.panelID
        var params: Params = ["backend": source == .agent ? agent : source.rawValue, "intent": NSNull()]
        if source == .agent { params["agentModel"] = agentModel }
        if source == .local || source == .api {
            params["chat"] = (source == .local ? local : remote).params
        }
        if useIntent && source != .offline { params["intent"] = intent.params }
        saving = true
        Task {
            defer { saving = false }
            do {
                try await ws.link.act("saveModels", params)
                try await ws.sync()
                if ws.panelID == panel { ws.present(nil) }
                ws.toast(source == .offline ? "已切换到离线模式" : "已保存，下一条消息起生效")
            } catch { problem = error.localizedDescription }
        }
    }
    private var fields: some View {
        VStack(alignment: .leading, spacing: 16) {
            if welcome {
                Text("想用什么和我聊天？以后可以随时在设置里换。").font(.system(size: 14))
            }
            Picker("对话方式", selection: $source) {
                ForEach(ChatSource.allCases) { Text($0.label).tag($0) }
            }.labelsHidden().pickerStyle(.segmented).controlSize(.large)
            switch source {
            case .agent:
                AgentPicker(agents: $agents, agent: $agent, model: $agentModel, savedAgent: info.backend)
            case .api, .local:
                ServiceEditor(
                    draft: source == .api ? $remote : $local,
                    providers: info.providers.filter { ($0.local ?? false) == (source == .local) },
                    local: source == .local
                ).id(source)
            case .offline:
                HintBlock {
                    Text("先从一条笔记开始").font(.system(size: 15, weight: .semibold))
                    Text("仍可以记录旅途、整理作品、使用无需模型的插件。普通对话和独立意图判断暂停，已保存的连接可以稍后再用。").captioned(.ink)
                }
            }
            if source != .offline {
                Text("微信和 Mac 共用此设置。按当前对话范围发送文字和相关资料。选「仅本条」可不带历史和记忆。")
                    .captioned().fixedSize(horizontal: false, vertical: true)
                Rule()
                DisclosureGroup(isExpanded: $expanded) {
                    VStack(alignment: .leading, spacing: 12) {
                        Toggle("启用独立意图判断模型", isOn: $useIntent).toggleStyle(.switch).controlSize(.small)
                        Text(
                            useIntent ? "System One 会收到待判断的消息。连接失败时，阿序仍会使用本地规则和主对话。" : "默认用本地规则识别请求。只配置主对话就能使用阿序。"
                        )
                        .captioned().fixedSize(horizontal: false, vertical: true)
                        if useIntent {
                            ServiceEditor(draft: $intent, providers: [], intent: true)
                        }
                    }.padding(.top, 8).padding(.leading, 2)
                } label: {
                    HStack(spacing: 9) {
                        Text("高级设置").font(.system(size: 13, weight: .medium))
                        if useIntent { Pill("System One 已开启", .burnt) }
                    }
                }.tint(.hint)
            }
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ScrollViewReader { proxy in
                ScrollView {
                    fields.padding(.horizontal, 25).padding(.bottom, 16)
                        .background(
                            GeometryReader { geometry in
                                Color.clear.preference(key: DialogHeight.self, value: geometry.size.height)
                            })
                    Color.clear.frame(height: 1).id("advanced-end")
                }
                .onPreferenceChange(DialogHeight.self) { height in
                    if height > 0 { formHeight = ceil(height) + 10 }
                }
                .scrollBounceBehavior(.basedOnSize)
                .frame(maxHeight: formHeight)
                .onChange(of: [expanded, useIntent]) {
                    if expanded {
                        Task { @MainActor in
                            await Task.yield()
                            withAnimation { proxy.scrollTo("advanced-end", anchor: .bottom) }
                        }
                    }
                }
            }
            Rule()
            if !problem.isEmpty { Text(problem).captioned(.clay).padding(.horizontal, 25).padding(.top, 10) }
            HStack(spacing: 9) {
                if info.hasKey || info.hasRouterKey {
                    Quiet("清除模型设置", "trash", tint: .clay) {
                        ws.confirm("清除模型设置？", "会移除阿序保存的模型地址和密钥并切到离线，保留对话、记忆和已有 Agent 的登录。") {
                            ws.change("clearModels", note: "已清除模型设置")
                        }
                    }
                }
                Spacer()
                Push(welcome ? "先跳过" : "取消") { ws.present(nil) }
                Push(source == .offline ? "离线使用" : welcome ? "开始聊天" : "保存设置", primary: true) { save() }
                    .disabled(!ready).keyboardShortcut(.return, modifiers: .command)
            }.padding(.horizontal, 25).padding(.top, 14).padding(.bottom, 18)
        }
        .disabled(saving)
        .onChange(of: source) { problem = "" }
    }
}

struct ExecutorsForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var development: String
    @State private var browser: String
    init(state: Snapshot) {
        self.state = state
        _development = State(initialValue: state.system.codeAgent)
        _browser = State(initialValue: state.system.browserAgent)
    }
    private func picker(_ label: String, _ selection: Binding<String>) -> some View {
        HStack {
            Text(label)
            Spacer()
            Picker(label, selection: selection) {
                Text("Codex Desktop").tag("codex")
                Text("Antigravity Desktop").tag("agy")
            }.labelsHidden().frame(width: 236)
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 17) {
            picker("开发任务", $development)
            picker("浏览器任务", $browser)
            HintBlock {
                Text("确认派工后，任务会出现在对应的桌面应用中。普通聊天单独运行，不会打开桌面线程。").captioned(.ink)
                Text("说「让 Codex 做」或「让 Antigravity 做」也能单独指定。插件由 Codex Desktop 开发，通过检查后可以直接启用。").captioned()
                if (development == "agy" || browser == "agy") && !state.system.agy {
                    Text("此工作区尚未连接 Antigravity。请在下方选择项目。").captioned(.burnt)
                }
            }
            SidecarEditor(state: state)
            FormButtons("保存设置") {
                ws.change(
                    "executors", ["space": state.space.id, "development": development, "browser": browser],
                    note: "已保存当前工作区的桌面任务设置", close: true)
            }
        }
    }
}

private struct SidecarOptions: Decodable {
    struct Project: Decodable { let name, source: String }
    let bound: Bool
    let projects: [Project]
}

private struct SidecarEditor: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @State private var open = false
    @State private var projects: SidecarOptions?
    @State private var selected = ""
    @State private var identifier = ""
    @State private var issue = ""
    @State private var result = ""
    @State private var saving = false
    private func reload() async {
        do {
            let list = try await ws.link.call(
                "sidecarProjects", ["space": state.space.id], as: SidecarOptions.self)
            projects = list
            selected = list.projects.first?.source ?? ""
        } catch { issue = error.localizedDescription }
    }
    private func connect(disconnect: Bool = false) {
        var draft: Params = ["space": state.space.id, "disconnect": disconnect]
        if !disconnect {
            if selected.isEmpty { draft["projectId"] = identifier.trimmed } else { draft["source"] = selected }
        }
        saving = true
        issue = ""
        result = ""
        Task {
            defer { saving = false }
            do {
                try await ws.link.act("configureSidecar", draft)
                identifier = ""
                await reload()
                try await ws.sync()
                result = disconnect ? "已解除绑定。请重启 Antigravity Desktop。" : "项目已绑定，重启 Antigravity Desktop 后生效。"
            } catch { issue = error.localizedDescription }
        }
    }
    var body: some View {
        DisclosureGroup("Antigravity Desktop · " + (state.system.agy ? "已连接" : "项目连接"), isExpanded: $open) {
            if open {
                VStack(alignment: .leading, spacing: 12) {
                    Text("仅用于桌面派工。绑定时会备份 Antigravity 的设置并添加阿序的 Sidecar。此连接尚未实机验证，受账号与地区限制。接单后需在 Antigravity 查看结果。")
                        .captioned().fixedSize(horizontal: false, vertical: true)
                    if let projects {
                        if !projects.projects.isEmpty {
                            Picker("沿用项目", selection: $selected) {
                                ForEach(projects.projects, id: \.source) { Text($0.name).tag($0.source) }
                                Text("其他项目").tag("")
                            }
                        }
                        if selected.isEmpty {
                            SecureField("粘贴 Antigravity 的项目标识", text: $identifier)
                                .textFieldStyle(.plain).fieldSurface()
                        }
                        HStack {
                            if projects.bound {
                                Quiet("解除绑定", "link.badge.minus", tint: .clay) { connect(disconnect: true) }
                            }
                            Spacer()
                            Push(projects.bound ? "重新绑定" : "绑定到当前工作区", icon: "link", small: true) { connect() }
                                .disabled(selected.isEmpty && identifier.trimmed.isEmpty)
                        }
                    }
                    if !issue.isEmpty { Text(issue).captioned(.clay) }
                    if !result.isEmpty { Text(result).captioned(.leaf) }
                }.padding(.leading, 4).padding(.top, 9)
                    .task { await reload() }.disabled(saving)
            }
        }
        .font(.system(size: 13, weight: .medium))
    }
}
