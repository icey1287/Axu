import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct FilePluginReview: View {
    @EnvironmentObject private var ws: Workspace
    let item: ExtensionInfo
    let format: Converter
    let space: Space
    @State private var selected: URL?
    @State private var result: Converted?
    @State private var status = ""
    @State private var running = false
    @State private var checking = false
    @State private var failure = ""
    @State private var reviewed: String?
    @State private var code = ""
    private var input: String { format.audio ? "录音" : "文件" }
    private var usable: Bool { item.enabled && !item.changed && item.error == nil }
    private func choose() {
        let picker = NSOpenPanel()
        picker.title = "选择" + input
        picker.allowedContentTypes = format.audio ? [.audio] : [.data]
        picker.allowsMultipleSelection = false
        guard picker.runModal() == .OK, let url = picker.url else { return }
        selected = url
        result = nil
        status = ""
        failure = ""
    }

    private func manage(_ action: String) {
        guard let hash = reviewed, !checking, !running else { return }
        checking = true
        failure = ""
        status = action == "enable" || action == "test" ? "正在用示例文件检查插件…" : ""
        let args: Params = ["action": action, "slug": item.slug, "hash": hash]
        ws.perform {
            defer { checking = false }
            do {
                try await ws.link.act("plugin", args)
                try await ws.sync()
                switch action {
                case "test": status = "示例文件转换成功。"
                case "enable": status = "已启用。选一份" + input + "试试。"
                case "rollback":
                    ws.present(nil)
                    ws.toast("已恢复上一版")
                default: status = "已停用。"
                }
            } catch {
                status = ""
                failure = error.localizedDescription
            }
        }
    }
    private func convert() {
        guard let url = selected, let hash = reviewed, !running, !checking else { return }
        running = true
        failure = ""
        status = ""
        result = nil
        let args: Params = ["path": url.path, "slug": item.slug, "hash": hash, "space": space.id]
        ws.perform {
            defer { running = false }
            do {
                result = try await ws.link.call("convertFile", args, as: Converted.self)
                try await ws.sync()
            } catch { failure = error.localizedDescription }
        }
    }
    private func stop() {
        if running { ws.change("cancelConversion", ["slug": item.slug]) }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 10) {
                Pill("文件插件", .burnt)
                if let version = item.manifest?.version { Pill("v" + version) }
                Pill(item.status, usable ? .leaf : .hint)
                Spacer()
                Quiet("导出插件", "square.and.arrow.up") {
                    ws.export("exportPlugin", params: ["hash": reviewed ?? ""])
                }
            }
            HintBlock {
                Label("仅在这台 Mac 上处理", systemImage: "lock").font(.system(size: 13.5, weight: .semibold))
                if let manifest = item.manifest { RuntimeNotice(manifest: manifest) }
                Text("插件只接收你选择的" + input + "内容，不能联网。生成的文件保存在「" + space.name + "」的作品集里。").captioned(.ink).fixedSize(
                    horizontal: false, vertical: true)
            }
            if !item.bundled {
                HStack(spacing: 14) {
                    Quiet("让 Codex 修改", "square.and.pencil") { ws.present(.build(item.slug, "")) }
                    if item.previous { Quiet("回退", "arrow.uturn.backward") { manage("rollback") } }
                    if item.manifest?.api == 3, let reviewed {
                        Quiet(code.isEmpty ? "查看源码" : "收起源码", "chevron.left.forwardslash.chevron.right") {
                            if !code.isEmpty {
                                code = ""
                                return
                            }
                            ws.perform {
                                let src = try await ws.link.call(
                                    "pluginSource", ["hash": reviewed], as: PluginCode.self)
                                code = src.code
                            }
                        }
                    }
                }.disabled(checking || running)
                if !code.isEmpty {
                    ScrollView([.vertical, .horizontal]) {
                        Text(verbatim: code).font(.system(size: 12, design: .monospaced)).textSelection(.enabled)
                    }.frame(height: 120)
                }
            }
            if let problem = item.error { Text(problem).captioned(.clay) }
            if reviewed != item.hash { Text("文件已更新，请重新打开插件。").captioned(.clay) }
            if usable {
                HStack(spacing: 12) {
                    Image(systemName: format.audio ? "waveform" : "doc").font(.title2).foregroundStyle(Color.burnt)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(selected?.lastPathComponent ?? "还没有选择" + input).lineLimit(1).truncationMode(.middle)
                        Text("输出格式  ·  " + format.label).captioned()
                    }
                    Spacer()
                    Push(selected == nil ? "选择" + input : "换一份") { choose() }
                }.padding(14).surface(.paper, radius: 12)
            }
            if running {
                HStack {
                    ProgressView().controlSize(.small)
                    Text("正在生成 " + format.label + "…").captioned()
                    Spacer()
                    Quiet("取消", "xmark") { stop() }
                }
            } else if let result {
                HStack {
                    Label("已存入作品集", systemImage: "checkmark.circle.fill").foregroundStyle(Color.leaf)
                    Text(result.summary).captioned()
                    Spacer()
                    Push("导出 " + format.label, icon: "square.and.arrow.down", primary: true) {
                        ws.export("exportArtifact", id: result.id)
                    }
                }
            }
            if !status.isEmpty {
                HStack {
                    if checking { ProgressView().controlSize(.small) }
                    Text(status).captioned(.leaf)
                }
            }
            if !failure.isEmpty { Text(failure).captioned(.clay) }
            Rule()
            HStack(spacing: 12) {
                Quiet("卸载", "trash", tint: .clay) {
                    guard let hash = reviewed else { return }
                    ws.confirm("卸载「" + item.name + "」？", "将移除这个插件的文件，保留你已生成的作品。") {
                        ws.change(
                            "plugin", ["action": "uninstall", "slug": item.slug, "hash": hash], note: "插件已卸载")
                    }
                }
                Quiet("检查插件", "checkmark.shield") { manage("test") }
                Spacer()
                if item.enabled { Push("停用") { manage("disable") } }
                if !usable {
                    Push("启用", icon: "checkmark", primary: true) { manage("enable") }
                } else if result == nil {
                    Push("生成 " + format.label, primary: true) { convert() }.disabled(selected == nil)
                } else {
                    Push("查看作品集") { ws.go(.works) }
                }
            }.disabled(checking || reviewed == nil || reviewed != item.hash || running)
        }.onAppear { reviewed = item.hash }.onDisappear { stop() }
    }
}

struct RuntimeNotice: View {
    let manifest: Manifest
    var body: some View {
        if let runtime = manifest.runtime {
            HStack {
                Pill(runtime == "node" ? "Node.js" : "Python", .dusk)
                Text("独立运行环境").captioned(.hint)
                if let url = manifest.project.flatMap(URL.init(string:)), url.scheme == "https" {
                    Link("项目主页", destination: url).captioned(.burnt)
                }
            }
            if let deps = manifest.dependencies, !deps.isEmpty {
                Text("首次试跑或启用会从公共仓库下载依赖和关联包。").captioned(.burnt)
                Text(deps.sorted(by: { $0.key < $1.key }).map { $0.key + " " + $0.value }.joined(separator: "、"))
                    .captioned(.ink).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
