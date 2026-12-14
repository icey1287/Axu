import AppKit
import Foundation

struct AxuError: LocalizedError {
    var reason: String
    init(_ reason: String) { self.reason = reason }
    var errorDescription: String? { reason }
}

enum LocalRuntime {
    static let resources = Bundle.main.resourceURL!
    static let core = resources.appendingPathComponent("Core")
    static let files = FileManager.default
    #if AXU_CHECK
        static let home = files.temporaryDirectory.appendingPathComponent("AxuVerify-\(UUID())")
    #else
        static let home = files.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Axu")
    #endif

    static func node(_ entry: String) throws -> Process {
        let candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/opt/local/bin/node"]
        let override = home.appendingPathComponent("node-path")
        let selected = (try? String(contentsOf: override, encoding: .utf8))?.trimmingCharacters(
            in: .whitespacesAndNewlines)
        // A distribution bundle has a version-pinned helper. Source builds stay lightweight.
        let embedded = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node").path
        let paths = [embedded] + [selected].compactMap { $0 }.filter { $0.hasPrefix("/") } + candidates
        guard let binary = paths.first(where: files.isExecutableFile(atPath:)) else {
            throw AxuError("需要 Node.js 22.18 或更高版本。安装后请点重试。")
        }
        let p = Process()
        p.executableURL = URL(fileURLWithPath: binary)
        p.arguments = ["--no-warnings", core.appendingPathComponent("server/\(entry).js").path]
        p.currentDirectoryURL = core
        let allow: Set<String> = ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "SHELL", "__CF_USER_TEXT_ENCODING"]
        var env = ProcessInfo.processInfo.environment.filter { allow.contains($0.key) }
        env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        env["AXU_CONFIG"] = home.appendingPathComponent(".env").path
        env["AXU_READER"] = Bundle.main.executableURL?.path
        #if AXU_CHECK
            env["HOME"] = home.path
            env["AXU_HOME"] = home.appendingPathComponent("data").path
            env["AXU_PLUGINS"] = home.appendingPathComponent("plugins").path
            env["AXU_PROJECTS"] = home.appendingPathComponent("projects").path
            // UI verification must never probe a real account.
            for agent in ["CODEX", "DSH", "AGY"] {
                env["AXU_CHAT_" + agent] = home.appendingPathComponent("fixture-" + agent + ".mjs").path
            }
        #endif
        p.environment = env
        p.standardError = FileHandle.standardError
        return p
    }
}

// Keep framing off the main actor, including large photo and ZIP responses.
func readFrames(_ stream: FileHandle, _ deliver: @escaping (Data) -> Void) {
    var buffer = Data()
    while true {
        let block = stream.availableData
        if block.isEmpty { return }
        var offset = block.startIndex
        while let end = block[offset...].firstIndex(of: 0x0A) {
            buffer.append(block[offset..<end])
            deliver(buffer)
            buffer = Data()
            offset = end + 1
        }
        buffer.append(block[offset...])
    }
}
private struct TransportEvent: Decodable {
    let event, error, key, partial: String?
    let id: Int?
}
private struct Packet<T: Decodable>: Decodable { let result: T }

@MainActor
final class CoreLink {
    private let computer = ComputerUse()
    private var process: Process?
    private var writer: FileHandle?
    private let writes = DispatchQueue(label: "axu.commands", qos: .userInitiated)
    private var calls: [Int: (Result<Data, Error>) -> Void] = [:]
    private var next = 0
    private var stopping = false
    private var conflict = false
    private var attempts = 0
    var ready = false
    var onReady: (() -> Void)?
    var onChange: (() -> Void)?
    var onPreview: ((String, String) -> Void)?
    var onFailure: ((String) -> Void)?

    func start() {
        if process?.isRunning == true { return }
        stopping = false
        conflict = false
        do {
            try LocalRuntime.files.createDirectory(
                at: LocalRuntime.home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let p = try LocalRuntime.node("main")
            let input = Pipe()
            let output = Pipe()
            p.standardInput = input
            p.standardOutput = output
            try p.run()
            process = p
            writer = input.fileHandleForWriting
            let stream = output.fileHandleForReading
            DispatchQueue.global(qos: .userInitiated).async { [weak self] in
                readFrames(stream) { data in
                    guard let info = try? JSONDecoder().decode(TransportEvent.self, from: data) else { return }
                    DispatchQueue.main.async { [weak self] in
                        guard let self, self.process === p else { return }
                        self.received(info, data: data)
                    }
                }
                DispatchQueue.main.async { [weak self] in
                    guard let self, self.process === p else { return }
                    self.ended()
                }
            }
        } catch { onFailure?(error.localizedDescription) }
    }
    private func received(_ info: TransportEvent, data: Data) {
        if info.event == "computer", let key = info.key, let writer,
            let frame = try? JSONSerialization.jsonObject(with: data) as? Params,
            let input = frame["input"] as? Params {
            let writes = self.writes
            computer.handle(input) { result in
                writes.async {
                    guard var data = try? JSONSerialization.data(withJSONObject: ["computer": key, "result": result]) else { return }
                    data.append(0x0A)
                    try? writer.write(contentsOf: data)
                }
            }
        } else if info.event == "ready" {
            ready = true
            attempts = 0
            onReady?()
        } else if info.event == "conflict" {
            conflict = true
            onFailure?(info.error ?? "阿序已经在运行。")
        } else if info.event == "preview", let key = info.key, let text = info.partial {
            onPreview?(key, text)
        } else if info.event == "changed" {
            onChange?()
        } else if let id = info.id, let callback = calls.removeValue(forKey: id) {
            if let err = info.error { callback(.failure(AxuError(err))) } else { callback(.success(data)) }
        }
    }
    private func ended() {
        ready = false
        process = nil
        writer = nil
        let old = calls
        calls.removeAll()
        for cb in old.values { cb(.failure(AxuError("阿序正在重新连接。已发出的操作请在历史中核对。"))) }
        if stopping || conflict { return }
        attempts += 1
        guard attempts <= 4 else {
            onFailure?("无法启动本机进程。请检查 Node.js 版本和数据目录权限。")
            return
        }
        onFailure?("正在重新连接本机进程…")
        DispatchQueue.main.asyncAfter(deadline: .now() + Double(attempts) * 1.5) { [weak self] in
            if self?.stopping == false { self?.start() }
        }
    }
    func stop() {
        stopping = true
        try? writer?.close()
        writer = nil
        ready = false
    }
    func call<T: Decodable>(_ method: String, _ params: Params = [:], as type: T.Type) async throws -> T {
        guard ready, let writer else { throw AxuError("本机进程尚未连接") }
        next += 1
        let id = next
        let data: Data = try await withCheckedThrowingContinuation { cont in
            calls[id] = { cont.resume(with: $0) }
            writes.async { [weak self] in
                do {
                    var encoded = try JSONSerialization.data(withJSONObject: [
                        "id": id, "method": method, "params": params,
                    ])
                    encoded.append(0x0A)
                    try writer.write(contentsOf: encoded)
                } catch {
                    DispatchQueue.main.async { [weak self] in
                        self?.calls.removeValue(forKey: id)?(.failure(AxuError("请求发送失败，请重试。")))
                    }
                }
            }
        }
        return try await Task.detached(priority: .userInitiated) {
            do { return try JSONDecoder().decode(Packet<T>.self, from: data).result } catch {
                #if AXU_CHECK
                    print("decode failure at", method, String(describing: error))
                #endif
                throw AxuError("数据格式有变化，请重新启动阿序。")
            }
        }.value
    }
    func act(_ method: String, _ params: Params = [:]) async throws {
        _ = try await call(method, params, as: Ack.self)
    }
}
