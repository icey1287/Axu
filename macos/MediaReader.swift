import AppKit
import ImageIO
import PDFKit
import Speech
import Vision

// The headless helper reads one bounded payload on stdin. It has no access to
// the chat session and never boots the resident server or a second window.
enum MediaReader {
    private static func reply(_ value: [String: Any]) {
        if let bytes = try? JSONSerialization.data(withJSONObject: value) {
            FileHandle.standardOutput.write(bytes)
        }
    }
    static func scan(_ data: Data) {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceThumbnailMaxPixelSize: 2048, kCGImageSourceCreateThumbnailWithTransform: true,
        ]
        guard data.count <= 8 * 1024 * 1024, let source = CGImageSourceCreateWithData(data as CFData, nil),
            let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        else {
            reply(["error": "无法读取这张照片。"])
            return
        }
        let ocr = readText(image)
        let labels = VNClassifyImageRequest()
        try? VNImageRequestHandler(cgImage: image).perform([labels])
        let items = (labels.results ?? []).filter { $0.confidence >= 0.42 }.prefix(5).map { $0.identifier }
        reply(["ocr": String(ocr.prefix(8000)), "labels": items])
    }
    static func readText(_ image: CGImage) -> String {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
        request.usesLanguageCorrection = true
        try? VNImageRequestHandler(cgImage: image).perform([request])
        return (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n")
    }
    static func pageText(_ page: PDFPage, scan: Bool) -> String {
        if let original = page.string, !original.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            return original
        }
        guard scan else { return "" }
        let thumbnail = page.thumbnail(of: NSSize(width: 1550, height: 2100), for: .mediaBox)
        guard let image = thumbnail.cgImage(forProposedRect: nil, context: nil, hints: nil) else { return "" }
        let text = readText(image)
        return text.isEmpty ? "" : "〔本机识别的扫描页〕\n" + text
    }
    static func speech(_ data: Data) {
        guard data.count <= 8 * 1024 * 1024 + 16, let split = data.firstIndex(of: 10), split < 10,
            let suffix = String(data: data[..<split], encoding: .ascii),
            ["m4a", "mp3", "wav", "aiff", "aif", "flac", "aac", "caf"].contains(suffix)
        else {
            reply(["error": "这段语音的编码暂不支持。可以发送带转写的微信语音，或上传 M4A、WAV 录音。"])
            return
        }
        guard SFSpeechRecognizer.authorizationStatus() == .authorized else {
            reply(["error": "请在 Mac 的「设置 → 图片与语音」允许本机语音识别，或用微信自带的语音转文字。"])
            return
        }
        guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-CN")),
            recognizer.supportsOnDeviceRecognition
        else {
            reply(["error": "这台 Mac 尚不能离线识别普通话。请在系统设置里启用中文听写，或发送带转写的语音。"])
            return
        }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
            .appendingPathExtension(suffix)
        defer { try? FileManager.default.removeItem(at: file) }
        do { try data.dropFirst(split + 1).write(to: file, options: .withoutOverwriting) } catch {
            reply(["error": "没有读到录音。"])
            return
        }
        let request = SFSpeechURLRecognitionRequest(url: file)
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = false
        request.addsPunctuation = true
        var done = false
        var transcript = ""
        recognizer.queue = OperationQueue.main
        let task = recognizer.recognitionTask(with: request) { result, error in
            if let result, result.isFinal {
                transcript = result.bestTranscription.formattedString
                done = true
            }
            if error != nil { done = true }
        }
        let deadline = Date().addingTimeInterval(85)
        while !done && Date() < deadline {
            RunLoop.current.run(until: Date().addingTimeInterval(0.05))
        }
        task.cancel()
        if transcript.isEmpty { reply(["error": "没有听清。请试试更短的普通话语音或使用微信转写。"]) } else { reply(["text": transcript]) }
    }
}
