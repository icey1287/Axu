import Foundation

typealias Params = [String: Any]
struct Ack: Decodable {}
struct NewID: Decodable { let id: Int }
struct FileReply: Decodable { let name, base64: String }
struct PathReply: Decodable { let path: String }
struct Rows<T: Decodable>: Decodable { let rows: [T] }

struct Space: Decodable, Identifiable, Hashable {
    let id, thread: Int
    let name, type: String
    var icon: String {
        switch type {
        case "travel": return "camera"
        case "code": return "chevron.left.forwardslash.chevron.right"
        default: return id == 1 ? "leaf" : "square.stack.3d.up"
        }
    }
    var key: String { "\(id).\(thread)" }
    var params: Params { ["space": id, "thread": thread] }
}
struct Topic: Decodable {
    let id, space: Int
    let title: String
    let at: Double
    var key: String { "\(space).\(id)" }
}
struct Citation: Decodable, Hashable { let title, url: String }
struct LocalReference: Decodable { let name, path: String }
struct ToolStep: Decodable {
    let label, status: String
    var detail: String {
        switch status {
        case "verified": "已核对"
        case "failed": "未成功"
        case "cancelled": "已停止"
        case "pending": "待确认"
        case "running": "进行中"
        default: "已完成"
        }
    }
}
struct Metadata: Decodable {
    let via, kind, plugin, confirmation: String?
    let memory, job, doc: Int?
    let error, background, local: Bool?
    let level: ContextLevel?
    let historyCount: Int?
    let historyIds: [Int]?
    let refs, context, documents, learned: [Int]?
    let links: [Citation]?
    let actions: [String]?
    let steps: [ToolStep]?
    let files: [LocalReference]?
}
struct ChatLine: Decodable, Identifiable {
    let id: Int
    let body, role: String
    let at: Double
    let photo: Int?
    let meta: Metadata
}
struct Reply: Decodable {
    let space, thread: Int
    let body: String
    let meta: Metadata
    let control, once: Bool?
}
enum Category: String, CaseIterable, Identifiable {
    case moment, plan, note, profile, learned
    var id: String { rawValue }
    var label: String {
        switch self {
        case .moment: return "亲历"
        case .plan: return "计划"
        case .note: return "笔记"
        case .profile: return "个人偏好"
        case .learned: return "主动记忆"
        }
    }
    var command: String {
        switch self {
        case .moment: return "记下"
        case .profile: return "偏好"
        default: return label
        }
    }
    var icon: String {
        switch self {
        case .moment: return "mappin.and.ellipse"
        case .plan: return "map"
        case .note: return "note.text"
        case .profile: return "heart"
        case .learned: return "sparkles"
        }
    }
    var hint: String {
        switch self {
        case .moment: return "已经发生的事，可以收进回忆册。"
        case .plan: return "还没发生的安排，单独保留，不计入亲历。"
        case .note: return "只在这个工作区检索。"
        case .profile: return "所有工作区都能参考这条偏好。"
        case .learned: return "仅在本工作区使用，编辑和删除都不会修改原聊天。"
        }
    }
}
struct Memory: Decodable, Identifiable {
    let id: Int
    let space, photo: Int?
    let kind, body: String
    let at: Double
    var learnedKind: String? = nil
    var origin: String? = nil
    var source: Int? = nil
    var category: Category { Category(rawValue: kind) ?? .note }
    var sourceName: String { origin == "wechat" ? "微信" : "Mac" }
    var learnedName: String {
        ["preference": "偏好", "habit": "习惯", "fact": "个人情况", "phase": "近况", "inference": "推测"][learnedKind ?? ""]
            ?? "主动记忆"
    }
}
struct MemoryDetail: Decodable {
    struct Evidence: Decodable, Identifiable {
        let id: Int
        let body: String
        let at: Double
    }
    let sourceText, category, mediaText: String?
    let evidence: [Evidence]?
}
struct Document: Decodable, Identifiable {
    let id, space: Int
    let title, kind: String
    let at: Double
    let intro, body: String?
    let sources: [Memory]?
    var isRecap: Bool { kind == "recap" }
}
struct Artifact: Decodable, Identifiable {
    let id, space: Int
    let title, suffix, label, summary: String
    let at: Double
}
struct Converter: Codable {
    let input, suffix, label: String
    let sampleRate: Int?
    var audio: Bool { input == "audio" }
}
struct Converted: Decodable {
    let id: Int
    let summary: String
}
struct Job: Decodable, Identifiable {
    let id, space, thread: Int
    let agent, prompt, status: String
    let at: Double
    let cwd, phase, external, plugin, result: String?
    var active: Bool { ["pending", "queued", "running"].contains(status) }
    var name: String { agent == "codex" ? "Codex Desktop" : "Antigravity Desktop" }
    var statusLabel: String {
        [
            "pending": "待确认", "queued": "排队中", "running": "进行中", "handed": "已转交", "done": "已返回", "failed": "失败",
            "cancelled": "已取消", "interrupted": "已中断",
        ][status] ?? status
    }
}
struct Schedule: Decodable, Identifiable {
    let id, space, thread, enabled: Int
    let clock: String
    let wx: Bool
    let slug, input, url, prompt, result, state, lastDay: String?
    let checked, due, retry: Double?
    let cadence, progress: String?
    var type: String { cadence != nil ? "goal" : slug == nil ? "watch" : "plugin" }
    var timing: String {
        if let cadence, cadence.hasPrefix("interval") { return "每 \(cadence.dropFirst(8)) 分钟" }
        if cadence == "once", let due { return due.date.label("M 月 d 日 HH:mm") }
        return (Schedule.frequencies.first { $0.0 == cadence }?.1 ?? "每天") + " " + clock
    }
    static let frequencies = [
        ("daily", "每天"), ("weekdays", "工作日"), ("week1", "每周一"), ("week2", "每周二"), ("week3", "每周三"),
        ("week4", "每周四"), ("week5", "每周五"), ("week6", "每周六"), ("week0", "每周日"), ("once", "仅一次"),
    ]
    var key: String { type + String(id) }
}
struct GoalRun: Decodable, Identifiable {
    let id, attempts: Int
    let status: String
    let started: Double
    let result: String?
    let steps: [ToolStep]
    var label: String {
        [
            "done": "已完成", "failed": "未成功", "running": "执行中", "paused": "已暂停", "unchanged": "无变化",
            "interrupted": "等待恢复", "retry": "等待重试", "attention": "需要检查", "cancelled": "已取消",
        ][status] ?? "待执行"
    }
}
struct Example: Codable { let input, contains: String }
struct PluginPhrase: Codable { let say, input: String }
struct Manifest: Codable {
    let api: Int
    let name, description, version: String
    let command, example: String?
    let runtime, project: String?
    let dependencies: [String: String]?
    let converter: Converter?
    let triggers, permissions, domains: [String]?
    let phrases: [PluginPhrase]?
    var starter: String { (triggers?.first ?? command ?? "") + " " }
    var illustration: String { (starter + (example ?? "")).trimmed }
    let tests: [Example]?
}
struct ExtensionInfo: Decodable, Identifiable {
    let slug: String
    let enabled, previous, bundled: Bool
    let manifest, installed: Manifest?
    let error, hash, active: String?
    let permissionLabels: [String]
    var id: String { slug }
    var name: String { manifest?.name ?? installed?.name ?? "等待插件完成" }
    var changed: Bool { hash != nil && hash != active }
    var status: String {
        if error != nil { return "待检查" }
        if changed { return active == nil ? "待审阅" : "有新版" }
        return enabled ? "已启用" : "已停用"
    }
}
struct PluginImport: Decodable {
    let slug, hash: String
    let existing: Bool
}
struct PluginCode: Decodable {
    let manifest: Manifest
    let code, hash: String
}
struct PreviewStats: Decodable { let state, notes, docs, requests: Int }
struct Trial: Decodable {
    let body: String
    let preview: PreviewStats
}
struct Count: Decodable { let count: Int }
struct Weixin: Decodable {
    let connected, ready: Bool
    let state, reason: String
    let focus, pending: Int
    let qr: String?
    var label: String {
        if !connected { return "连接微信" }
        return state == "online" ? "微信在线" : "微信状态"
    }
}
struct Provider: Decodable, Identifiable {
    let name, base, model: String
    let local: Bool?
    var id: String { base }
}
struct AgentModel: Decodable, Identifiable {
    let id, name: String
    let account: Bool?
}
struct AgentInfo: Decodable, Identifiable {
    let id, name, status, detail: String
    let models: [AgentModel]
    var icon: String {
        switch id {
        case "codex": return "terminal"
        case "dsh": return "water.waves"
        default: return "triangle"
        }
    }
}
struct AgentList: Decodable { let agents: [AgentInfo] }
struct ModelList: Decodable { let models: [String] }
struct MediaOptions: Decodable {
    let mode, visionModel: String
    let selectable: Bool
    var label: String {
        switch mode {
        case "device": return "仅本机识别"
        case "always": return "自动看图"
        default: return "提问时看图"
        }
    }
}
struct AppInfo: Decodable {
    let media: MediaOptions
    let name, model, base, router, routerModel, routerBase, data, pluginPath, cwd: String
    let backend, agentModel, codeAgent, browserAgent: String
    let providers: [Provider]
    let terminal: Bool
    let hasKey, hasRouterKey, modelReady, needsSetup, web, mac, chrome, codex, agy, custom: Bool
    var service: String {
        switch backend {
        case "codex": return "Codex"
        case "dsh": return "DeepSeek Harness"
        case "agy": return "Antigravity"
        case "offline": return "离线"
        default: return URL(string: base)?.host ?? "自定义服务"
        }
    }
    var modelLabel: String {
        if !modelReady { return "配置对话模型" }
        return backend == "api" || backend == "local" ? model : service
    }
}
enum ContextLevel: String, Decodable, Identifiable, CaseIterable {
    case space, thread, single
    var id: String { rawValue }
    var name: String {
        switch self {
        case .space: return "工作区记忆"
        case .thread: return "仅本对话"
        case .single: return "仅本条"
        }
    }
    var icon: String {
        switch self {
        case .space: return "square.stack.3d.up"
        case .thread: return "bubble.left.and.bubble.right"
        case .single: return "bubble.left"
        }
    }
    var detail: String {
        switch self {
        case .space: return "参考本区记忆、文档、共享偏好和近期对话。在记忆库可开关主动记忆。"
        case .thread: return "只带上本对话在这个模式下的近期问答，不提炼新记忆，不检索记忆和作品。"
        case .single: return "每条单独回答，不带历史、记忆、文档和工作区名。普通文字不会自动记事。"
        }
    }
}
struct Snapshot: Decodable {
    let space: Space
    let level: ContextLevel
    let learning: Bool
    let spaces: [Space]
    let history: [ChatLine]
    let threads: [Topic]
    let more: Bool
    let busy: [String]
    let weixin: Weixin
    let jobs: [Job]
    let memories: [Memory]
    let docs: [Document]
    let artifacts: [Artifact]
    let watches, routines, goals: [Schedule]
    let plugins: [ExtensionInfo]
    let system: AppInfo
    var enabled: [ExtensionInfo] {
        plugins.filter { $0.enabled && $0.installed != nil && $0.installed?.converter == nil }
    }
    var moments: [Memory] { memories.filter { $0.kind == "moment" } }
    var title: String { threads.first(where: { $0.key == space.key && !$0.title.isEmpty })?.title ?? "新对话" }
    func spaceName(_ id: Int) -> String { spaces.first(where: { $0.id == id })?.name ?? "原工作区" }
}
struct SearchHit: Decodable {
    let id, space: Int
    let thread: Int?
    let type, body: String
    let at: Double
    var key: String { "\(space).\(type).\(id)" }
}
enum SectionID: String, CaseIterable, Identifiable {
    case chat = "对话"
    case memory = "记忆库"
    case works = "作品集"
    case automation = "自动化"
    case tasks = "桌面任务"
    case plugins = "插件"
    var id: String { rawValue }
    var icon: String {
        switch self {
        case .chat: return "bubble.left"
        case .memory: return "book.closed"
        case .works: return "folder"
        case .automation: return "clock"
        case .tasks: return "desktopcomputer"
        case .plugins: return "puzzlepiece.extension"
        }
    }
}
enum Mode: String, CaseIterable, Identifiable {
    case auto, moment, document, codex, agy, plugin, browser
    var id: String { rawValue }
    var name: String {
        switch self {
        case .auto: return "自动"
        case .moment: return "记下亲历"
        case .document: return "写文档"
        case .codex: return "Codex Desktop"
        case .agy: return "Antigravity Desktop"
        case .browser: return "浏览器任务"
        case .plugin: return "开发插件"
        }
    }
    var symbol: String {
        switch self {
        case .auto: return "sparkles"
        case .moment: return "camera"
        case .document: return "doc.text"
        case .codex: return "chevron.left.forwardslash.chevron.right"
        case .agy: return "triangle"
        case .browser: return "safari"
        case .plugin: return "puzzlepiece.extension"
        }
    }
    var placeholder: String {
        switch self {
        case .auto: return "想聊什么，或者要我帮你做点什么？"
        case .moment: return "今天发生了什么？可以附上一张照片…"
        case .document: return "想写一份怎样的文档？"
        case .codex: return "写下任务，确认后交给 Codex Desktop…"
        case .agy: return "写下任务，确认后交给 Antigravity Desktop…"
        case .browser: return "写下查阅任务，确认后交给指定的桌面应用…"
        case .plugin: return "想让阿序多一项什么能力？"
        }
    }
}
struct DraftAttachment {
    let name: String
    let bytes: Data
    var audio: Bool {
        ["m4a", "mp3", "aiff", "aif", "wav", "flac", "aac", "caf", "silk"].contains(
            (name as NSString).pathExtension.lowercased())
    }
}
struct Draft {
    var text = ""
    var mode = Mode.auto
    var picture: Data?
    var attachment: DraftAttachment?
}
enum Panel {
    case space, search, history, settings, media, tools, project, wechat, help, executors
    case models(Bool)
    case memory(Memory?, Category, Bool)
    case recap
    case photo(Int)
    case plugin(String)
    case build(String?, String)
    case subscription(Bool)
    case editSchedule(Schedule)
    case reader(Int)
    case editor(Document?, String, Bool)
    case context(Metadata)
    case level
    case confirm(String, String, () -> Void)
}
extension Double {
    var date: Date { Date(timeIntervalSince1970: self / 1000) }
}
extension Date {
    var ms: Int { Int(timeIntervalSince1970 * 1000) }
    func label(_ format: String) -> String {
        Date.cached(format).string(from: self)
    }
    private static var formats: [String: DateFormatter] = [:]
    private static func cached(_ format: String) -> DateFormatter {
        if let f = formats[format] { return f }
        let f = DateFormatter()
        f.locale = Locale(identifier: "zh_CN")
        f.dateFormat = format
        formats[format] = f
        return f
    }
}
