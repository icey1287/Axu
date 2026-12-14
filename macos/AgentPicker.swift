import SwiftUI

extension AgentInfo {
    fileprivate var label: String {
        switch status {
        case "available": return "可用"
        case "installed": return "已安装"
        case "login": return "需要登录"
        default: return "未检测到"
        }
    }
    fileprivate var color: Color {
        switch status {
        case "available": return .leaf
        case "installed": return .dusk
        case "login": return .burnt
        default: return .hint
        }
    }
    fileprivate var description: String {
        if !detail.isEmpty { return detail }
        switch id {
        case "codex": return "Codex App Server"
        case "dsh": return "安装 dsh 并在工具内配置账号或密钥"
        default: return "需要支持 ACP 的 agy 命令，尚未在本机实测"
        }
    }
}

struct AgentPicker: View {
    @EnvironmentObject private var ws: Workspace
    @Binding var agents: [AgentInfo]
    @Binding var agent: String
    @Binding var model: String
    let savedAgent: String
    @State private var revision = 0
    @State private var checking = Set<String>()
    @State private var testing = false
    @State private var chosenByUser = false
    @State private var issue = ""
    @State private var verified = false
    private var selected: AgentInfo? { agents.first { $0.id == agent } }

    private func detect() async {
        issue = ""
        verified = false
        do {
            let list = try await ws.link.call("agentList", as: AgentList.self).agents
            guard !Task.isCancelled else { return }
            agents = list
            let installed = list.filter { $0.status == "installed" }
            if agent.isEmpty { agent = installed.first?.id ?? "" }
            checking = Set(installed.map(\.id))
            for item in installed {
                guard !Task.isCancelled else { return }
                let result = try await ws.link.call("inspectAgent", ["agent": item.id], as: AgentInfo.self)
                guard !Task.isCancelled else { return }
                if let index = agents.firstIndex(where: { $0.id == result.id }) { agents[index] = result }
                if agent == item.id && agent != savedAgent && model.isEmpty {
                    model = result.models.first { $0.account == true }?.id ?? ""
                }
                if !chosenByUser && savedAgent == "offline" && result.status == "available"
                    && selected?.status != "available"
                {
                    agent = item.id
                    model = result.models.first { $0.account == true }?.id ?? ""
                }
                checking.remove(item.id)
            }
        } catch {
            if !Task.isCancelled {
                issue = error.localizedDescription
                checking.removeAll()
            }
        }
    }

    private func test() {
        let target = agent
        let selectedModel = model
        testing = true
        verified = false
        issue = ""
        Task {
            defer { testing = false }
            do {
                try await ws.link.act("testAgent", ["agent": target, "model": selectedModel])
                guard let i = agents.firstIndex(where: { $0.id == target }) else { return }
                agents[i] = AgentInfo(
                    id: target, name: agents[i].name, status: "available", detail: "已收到模型回复",
                    models: agents[i].models)
                verified = true
            } catch {
                issue = error.localizedDescription
                if let i = agents.firstIndex(where: { $0.id == target }) {
                    agents[i] = AgentInfo(
                        id: target, name: agents[i].name, status: issue.contains("登录") ? "login" : "installed",
                        detail: "请检查工具的授权与额度", models: agents[i].models)
                }
            }
        }
    }
    private func row(_ item: AgentInfo) -> some View {
        let chosen = item.id == agent
        let missing = item.status == "missing"
        return Button {
            if !missing && !chosen {
                chosenByUser = true
                agent = item.id
                model = item.models.first { $0.account == true }?.id ?? ""
                issue = ""
                verified = false
            }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: item.icon).font(.system(size: 17, weight: .medium))
                    .foregroundStyle(chosen ? Color.burnt : Color.hint)
                    .frame(width: 34, height: 34)
                    .background(chosen ? Color.wash : Color.soft, in: RoundedRectangle(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 4) {
                    Text(item.name).font(.system(size: 14, weight: .medium)).foregroundStyle(
                        missing ? Color.hint : Color.ink)
                    Text(item.description).captioned().lineLimit(2)
                }
                Spacer(minLength: 5)
                if checking.contains(item.id) { ProgressView().controlSize(.small) }
                Pill(item.label, item.color)
                Image(systemName: chosen ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(chosen ? Color.burnt : Color.edge).font(.system(size: 16))
            }.padding(.horizontal, 13).padding(.vertical, 10)
                .background(chosen ? Color(hex: 0xfff9f0) : Color.white, in: RoundedRectangle(cornerRadius: 12))
                .overlay(
                    RoundedRectangle(cornerRadius: 12).stroke(chosen ? Color.ember.opacity(0.62) : Color.edge)
                )
                .contentShape(Rectangle())
        }.buttonStyle(.plain).disabled(testing).allowsHitTesting(!missing).accessibilityAddTraits(
            chosen ? .isSelected : [])
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("沿用工具自己的登录和额度，无需给阿序另填密钥。").captioned(.ink)
                Spacer()
                Quiet("重新检测", "arrow.clockwise") { revision += 1 }.disabled(testing || !checking.isEmpty)
            }
            VStack(spacing: 7) { ForEach(agents) { row($0) } }
            if let current = selected, current.status != "missing" {
                HStack(spacing: 12) {
                    Text("模型").font(.system(size: 13, weight: .medium))
                    Picker("模型", selection: $model) {
                        Text(current.id == "dsh" ? "DSH 的 ACP 默认模型 · 可能需 API Key" : "跟随 \(current.name) 的默认设置")
                            .tag("")
                        if !model.isEmpty && !current.models.contains(where: { $0.id == model }) {
                            Text("已选模型 · 待检测").tag(model)
                        }
                        ForEach(current.models) { option in Text(option.name).tag(option.id) }
                    }.labelsHidden().frame(maxWidth: .infinity)
                        .disabled(testing || current.models.isEmpty && model.isEmpty)
                        .onChange(of: model) {
                            verified = false
                            issue = ""
                        }
                    if testing { ProgressView().controlSize(.small) }
                    Push(testing ? "正在测试" : "测试连接", icon: "bolt", small: true) { test() }
                        .disabled(checking.contains(agent) || testing)
                        .help("发送一句固定的测试文字，可能消耗工具额度，不发送个人资料")
                }
                if verified { Label("连接成功，已收到测试回复", systemImage: "checkmark.circle").captioned(.leaf) }
                if current.id == "agy" { Text("Antigravity 的地区与账号限制由服务商决定，此连接尚未实机验证。").captioned(.burnt) }
                Text("日常聊天在后台运行。测试连接会发送一句固定文字，可能使用工具额度。")
                    .captioned().fixedSize(horizontal: false, vertical: true)
            } else if !agents.isEmpty {
                Text("还没有找到可用的命令行工具。安装后可重新检测，也可以换用 API、本地模型或先离线使用。").captioned(.burnt)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !issue.isEmpty { Text(issue).captioned(.clay).fixedSize(horizontal: false, vertical: true) }
        }.task(id: revision) { await detect() }
    }
}
