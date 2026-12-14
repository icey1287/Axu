import SwiftUI

struct ServiceEditor: View {
    @EnvironmentObject private var ws: Workspace
    @Binding var draft: ServiceDraft
    var providers: [Provider]
    var local = false
    var intent = false
    @State private var models: [String] = []
    @State private var showModels = false
    @State private var filter = ""
    @State private var pending: UUID?
    @State private var listing = false
    @State private var error = ""
    @State private var connected = false

    private var provider: Binding<String> {
        Binding(
            get: { providers.first { $0.base == draft.base }?.base ?? "" },
            set: { address in
                draft.choose(providers.first { $0.base == address })
            })
    }
    private var address: Binding<String> {
        Binding(get: { draft.base }, set: { draft.changeAddress($0) })
    }
    private var canConnect: Bool {
        pending == nil && !draft.base.trimmed.isEmpty && (local || draft.reusesKey || !draft.key.trimmed.isEmpty)
    }
    private var keyPlaceholder: String {
        if draft.reusesKey { return "此地址已保存密钥，留空保留" }
        if local { return "可选，按本地服务的要求填写" }
        return intent ? "仅用于 System One" : "填写此服务的 API Key"
    }
    private func request(list: Bool) {
        guard canConnect, list || draft.ready else { return }
        let id = UUID()
        let sent = draft
        var payload = sent.params
        payload["localOnly"] = local
        error = ""
        connected = false
        listing = list
        pending = id
        Task {
            defer { if pending == id { pending = nil } }
            do {
                if list {
                    let reply = try await ws.link.call("listModels", payload, as: ModelList.self)
                    guard pending == id, draft == sent else { return }
                    models = reply.models
                    filter = ""
                    showModels = !models.isEmpty
                } else {
                    try await ws.link.act(
                        "testModel", ["target": intent ? "intent" : "chat", "connection": payload])
                    if pending == id && draft == sent { connected = true }
                }
            } catch let failure {
                if pending == id && draft == sent { error = failure.localizedDescription }
            }
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if !intent {
                HStack(spacing: 10) {
                    Text("服务商").font(.system(size: 13, weight: .medium))
                    Picker("服务商", selection: provider) {
                        ForEach(providers) { item in Text(item.name).tag(item.base) }
                        Text(local ? "其他本地服务" : "自定义 · OpenAI 兼容服务").tag("")
                    }.labelsHidden().frame(maxWidth: .infinity)
                }
            }
            Field(intent ? "System One 地址" : "Base URL") {
                TextField(
                    local ? "http://localhost:11434/v1" : intent ? "https://…/v1/systemone" : "https://…/v1",
                    text: address
                )
                .textFieldStyle(.plain).fieldSurface().disableAutocorrection(true)
            }
            Field("API Key") {
                SecureField(keyPlaceholder, text: $draft.key).textFieldStyle(.plain).fieldSurface()
                    .onSubmit { if !intent { request(list: true) } }
            }
            Field("模型名称") {
                HStack(spacing: 9) {
                    TextField(intent ? "例如 intern-decision-4b" : "手动输入或从列表选择", text: $draft.model)
                        .textFieldStyle(.plain).fieldSurface().disableAutocorrection(true)
                    if !intent {
                        Push(models.isEmpty ? "获取模型" : "选择模型", icon: "list.bullet", small: true) {
                            if models.isEmpty {
                                request(list: true)
                            } else {
                                filter = ""
                                showModels = true
                            }
                        }.disabled(!canConnect)
                            .popover(isPresented: $showModels, arrowEdge: .bottom) { menu }
                    }
                }
            }
            HStack(spacing: 10) {
                Push("测试连接", icon: "bolt", small: true) { request(list: false) }
                    .disabled(!canConnect || !draft.ready)
                    .help("用简短的固定文字试一次，不发送历史或个人记忆")
                if pending != nil {
                    ProgressView().controlSize(.small)
                    Text(listing ? "正在获取模型…" : "正在测试连接…").captioned()
                } else if connected {
                    Label("已收到回复，保存后生效", systemImage: "checkmark.circle").captioned(.leaf)
                } else if !error.isEmpty {
                    Text(error).captioned(.clay).fixedSize(horizontal: false, vertical: true)
                } else {
                    Text(local ? "请先启动本地服务并加载模型。" : "密钥仅保存在本机配置文件中。测试可能消耗少量额度。")
                        .captioned().fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .onChange(of: draft) {
            pending = nil
            connected = false
            error = ""
        }
        .onChange(of: draft.base) { models = [] }
        .onChange(of: draft.key) { models = [] }
    }

    private var menu: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                TextField("搜索 \(models.count) 个模型", text: $filter)
                Quiet("刷新", "arrow.clockwise") {
                    showModels = false
                    request(list: true)
                }
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 3) {
                    ForEach(
                        models.filter { filter.isEmpty || $0.localizedCaseInsensitiveContains(filter) }, id: \.self
                    ) { name in
                        Button {
                            draft.model = name
                            showModels = false
                        } label: {
                            HStack {
                                Text(verbatim: name).lineLimit(2)
                                Spacer()
                                if name == draft.model {
                                    Image(systemName: "checkmark").foregroundStyle(Color.leaf)
                                }
                            }.padding(7).contentShape(Rectangle())
                        }.buttonStyle(Hover())
                    }
                }
            }.frame(maxHeight: 220)
        }.padding(12).frame(width: 340)
    }
}
