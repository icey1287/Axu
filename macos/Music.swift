import AVFoundation
import SwiftUI
import UniformTypeIdentifiers

private func monoSamples(_ url: URL) throws -> Data {
    let file = try AVAudioFile(forReading: url)
    let length = Double(file.length) / file.processingFormat.sampleRate
    guard length >= 0.4 && length <= 600 else { throw AxuError("请选择 0.4 秒到 10 分钟的录音。") }
    guard
        let format = AVAudioFormat(
            commonFormat: .pcmFormatFloat32, sampleRate: 22050, channels: 1, interleaved: false),
        let input = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 16384),
        let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 8192),
        let convert = AVAudioConverter(from: file.processingFormat, to: format)
    else { throw AxuError("无法转换音频格式。") }
    convert.downmix = true
    var data = Data()
    var failure: Error?
    while true {
        try Task.checkCancellation()
        var error: NSError?
        let status = convert.convert(to: output, error: &error) { count, flag in
            do {
                // Some decoders return a nil NSError after the last frame.
                // Signal EOF without calling AVAudioFile again.
                let remaining = file.length - file.framePosition
                guard remaining > 0 else {
                    flag.pointee = .endOfStream
                    return nil
                }
                let frames = min(count, input.frameCapacity, AVAudioFrameCount(clamping: remaining))
                try file.read(into: input, frameCount: frames)
                if input.frameLength > 0 {
                    flag.pointee = .haveData
                    return input
                }
            } catch { failure = error }
            flag.pointee = .endOfStream
            return nil
        }
        if let error { throw error }
        if let failure { throw failure }
        if status == .error { throw AxuError("无法解码音频，请换用 WAV 或 MP3。") }
        if output.frameLength > 0, let samples = output.floatChannelData?[0] {
            data.append(
                UnsafeRawBufferPointer(start: samples, count: Int(output.frameLength) * 4).bindMemory(
                    to: UInt8.self))
        }
        if status == .endOfStream || output.frameLength == 0 { break }
        if data.count > 22050 * 4 * 610 { throw AxuError("录音过长，请截取一段再试。") }
    }
    return data
}

struct PitchReply: Decodable {
    let progress, duration: Double?
    let notes: Int?
    let midi, error: String?
}

@MainActor final class PitchSession: ObservableObject {
    @Published var progress: Double = 0
    @Published var running = false
    @Published var error = ""
    @Published var resultID: Int?
    @Published var noteCount = 0
    private var task: Task<Void, Never>?
    private var process: Process?
    private var reading: Task<Data, Error>?
    func cancel() {
        task?.cancel()
        reading?.cancel()
        if process?.isRunning == true { process?.terminate() }
        process = nil
    }
    func start(_ file: URL, ws: Workspace, space: Int) {
        guard !running else { return }
        progress = 0
        running = true
        error = ""
        task = Task {
            defer {
                running = false
                process = nil
                reading = nil
            }
            do {
                let selected = Task.detached(priority: .userInitiated) { try monoSamples(file) }
                reading = selected
                let pcm = try await selected.value
                try Task.checkCancellation()
                let child = try LocalRuntime.node("pitch")
                process = child
                let input = Pipe()
                let out = Pipe()
                child.standardInput = input
                child.standardOutput = out
                try child.run()
                let reader = out.fileHandleForReading
                let writer = input.fileHandleForWriting
                let result: PitchReply? = try await Task.detached(priority: .userInitiated) { [weak self] in
                    defer { try? writer.close() }
                    try writer.write(contentsOf: pcm)
                    try writer.close()
                    var last: PitchReply?
                    readFrames(reader) { bytes in
                        if let m = try? JSONDecoder().decode(PitchReply.self, from: bytes) {
                            if let value = m.progress {
                                Task { @MainActor [weak self] in self?.progress = value }
                            } else {
                                last = m
                            }
                        }
                    }
                    return last
                }.value
                try Task.checkCancellation()
                guard let midi = result?.midi, let notes = result?.notes, let duration = result?.duration else {
                    throw AxuError(result?.error ?? "没有读到 MIDI，请换一段录音。")
                }
                let title = file.deletingPathExtension().lastPathComponent
                let saved = try await ws.link.call(
                    "music",
                    [
                        "space": space, "title": String(title.prefix(75)), "midi": midi, "notes": notes,
                        "duration": duration,
                    ], as: NewID.self)
                noteCount = notes
                resultID = saved.id
                ws.refresh()
            } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
        }
    }
}

struct MusicForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    @StateObject private var engine = PitchSession()
    @State private var selected: URL?
    var body: some View {
        VStack(alignment: .leading, spacing: 15) {
            VStack(spacing: 13) {
                Spot(n: 3, size: 92)
                if !state.system.music {
                    Push("到插件页开启音频转谱") { ws.go(.plugins) }
                } else if let id = engine.resultID {
                    Text("已保存到作品集 · \(engine.noteCount) 个音符").fontWeight(.medium)
                    Push("导出 MIDI", icon: "square.and.arrow.down", primary: true) {
                        ws.export("exportMusic", id: id)
                    }
                } else if engine.running {
                    Text("正在识别音符 · \(Int(engine.progress*100))%")
                    ProgressView(value: engine.progress).frame(width: 235)
                    Text("关闭窗口会停止本次处理。").captioned()
                } else {
                    Push("选择音频", icon: "waveform") { choose() }
                    Text("支持 WAV、MP3、M4A 等，最长 10 分钟").captioned()
                    if let file = selected {
                        Text(file.lastPathComponent).lineLimit(1).truncationMode(.middle)
                        Push("生成 MIDI", primary: true) { engine.start(file, ws: ws, space: state.space.id) }
                    }
                }
                if !engine.error.isEmpty { Text(engine.error).captioned(.clay) }
            }.padding(24).frame(maxWidth: .infinity).background(
                Color.cardTints[3], in: RoundedRectangle(cornerRadius: 15))
            Text("只保存生成的 MIDI，原始录音不会上传。可在 GarageBand 继续修整。").captioned().fixedSize(
                horizontal: false, vertical: true)
        }.onDisappear { engine.cancel() }
    }
    private func choose() {
        let dialog = NSOpenPanel()
        dialog.allowedContentTypes = [.audio]
        dialog.allowsMultipleSelection = false
        if dialog.runModal() == .OK {
            selected = dialog.url
            engine.error = ""
        }
    }
}
