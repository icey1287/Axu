import AppKit
import Speech
import SwiftUI

struct MediaSettings: View {
    @EnvironmentObject private var ws: Workspace
    let info: AppInfo
    @State private var mode: String
    @State private var model: String
    @State private var speech = SFSpeechRecognizer.authorizationStatus()
    @State private var asking = false
    init(info: AppInfo) {
        self.info = info
        _mode = State(initialValue: info.media.mode)
        _model = State(initialValue: info.media.visionModel)
    }
    private var guidance: String {
        if mode == "device" { return "只用 Mac 识别文字和物体。原图和本机识别结果留在本机。" }
        if !info.modelReady { return "当前使用本机识别。先在「对话模型」连接支持图片的服务，就能向它提问。" }
        if mode == "always" { return "发来照片时，阿序会直接交给 \(info.service) 看图。说「只保存」可以例外。" }
        return "随手发图，先用 Mac 识别。一起提问或接着追问时，才把原图交给 \(info.service)。"
    }
    private var speechHint: String {
        switch speech {
        case .authorized: return "已允许本机听写。需要系统支持离线识别普通话。"
        case .denied, .restricted: return "当前没有语音识别权限，仍可以使用微信自带的转写。"
        default: return "微信没有附带文字或你发来录音时，阿序可以用 Mac 听写普通话。"
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Field("收到照片时", hint: guidance) {
                Picker("看图方式", selection: $mode) {
                    Text("提问时看图").tag("ask")
                    Text("自动看图").tag("always")
                    Text("仅本机识别").tag("device")
                }.labelsHidden().pickerStyle(.segmented)
            }
            if mode != "device" {
                if info.media.selectable {
                    Field("视觉模型", hint: "留空使用当前对话模型。也可以填写同一服务下支持图片的模型名称，仅用于看图。") {
                        TextField(info.model.isEmpty ? "跟随对话模型" : info.model, text: $model).textFieldStyle(.plain)
                            .fieldSurface()
                    }
                } else {
                    Text("如果当前 Agent 不支持图片，可在「对话模型」切换到支持视觉的 Agent、API 或本地模型。").captioned().fixedSize(
                        horizontal: false, vertical: true)
                }
            }
            Rule()
            VStack(alignment: .leading, spacing: 9) {
                HStack {
                    Label("语音转文字", systemImage: "waveform").font(.system(size: 13, weight: .medium))
                    Spacer()
                    switch speech {
                    case .authorized:
                        Label("已允许", systemImage: "checkmark.circle").font(.system(size: 12)).foregroundStyle(
                            Color.leaf)
                    case .denied, .restricted:
                        Quiet("系统设置", "arrow.up.right") {
                            if let url = URL(
                                string:
                                    "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition"
                            ) {
                                NSWorkspace.shared.open(url)
                            }
                        }
                    default:
                        Push("允许本机听写", small: true) {
                            asking = true
                            SFSpeechRecognizer.requestAuthorization { status in
                                DispatchQueue.main.async {
                                    speech = status
                                    asking = false
                                }
                            }
                        }.disabled(asking)
                    }
                }
                Text(speechHint + " 对话模型只收到文字。").captioned().fixedSize(horizontal: false, vertical: true)
            }
            FormButtons("保存", disabled: model.trimmed.count > 256) {
                ws.perform {
                    try await ws.link.act("mediaSettings", ["mode": mode, "visionModel": model.trimmed])
                    try await ws.sync()
                    ws.present(nil)
                    ws.toast("图片与语音设置已保存")
                }
            }
        }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in
            speech = SFSpeechRecognizer.authorizationStatus()
        }
    }
}
