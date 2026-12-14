import AppKit
import NaturalLanguage
import PDFKit
import ServiceManagement
import SwiftUI

@main @MainActor
final class AxuDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, NSPopoverDelegate {
    static func main() {
        signal(SIGPIPE, SIG_IGN)
        switch CommandLine.arguments.dropFirst().first {
        case "--axu-scan":
            MediaReader.scan(FileHandle.standardInput.readDataToEndOfFile())
            return
        case "--axu-speech":
            MediaReader.speech(FileHandle.standardInput.readDataToEndOfFile())
            return
        default: break
        }
        if CommandLine.arguments.dropFirst().first == "--axu-embed" {
            // Native sentence vectors stay on the Mac, including for online chat.
            let bytes = FileHandle.standardInput.readDataToEndOfFile()
            guard let items = try? JSONDecoder().decode([String].self, from: bytes), items.count <= 33 else {
                return
            }
            var models: [NLLanguage: NLEmbedding] = [:]
            let rows = items.map { text -> [String: String] in
                let lang: NLLanguage =
                    text.range(of: "\\p{Han}", options: .regularExpression) == nil ? .english : .simplifiedChinese
                if models[lang] == nil { models[lang] = NLEmbedding.sentenceEmbedding(for: lang) }
                guard let model = models[lang], let vector = model.vector(for: text) else { return [:] }
                let data = vector.map(Float.init).withUnsafeBytes { Data($0).base64EncodedString() }
                return ["model": "\(lang.rawValue)-\(model.revision)-\(model.dimension)", "data": data]
            }
            if let output = try? JSONEncoder().encode(rows) { FileHandle.standardOutput.write(output) }
            return
        }
        if CommandLine.arguments.dropFirst().first == "--axu-pdf-text" {
            // One document on stdin. Do not launch a window, a second core or a WeChat poller.
            let input = FileHandle.standardInput.readDataToEndOfFile()
            guard input.count <= 16 * 1024 * 1024, let pdf = PDFDocument(data: input), !pdf.isLocked else {
                return
            }
            var output = ""
            for index in 0..<min(100, pdf.pageCount) {
                guard let original = pdf.page(at: index) else { continue }
                let page = MediaReader.pageText(original, scan: index < 5)
                if page.isEmpty { continue }
                output += String(page.prefix(120_000 - output.count)) + "\n"
                if output.count >= 120_000 { break }
            }
            FileHandle.standardOutput.write(Data(output.utf8))
            return
        }
        let app = NSApplication.shared
        let delegate = AxuDelegate()
        app.delegate = delegate
        app.run()
        withExtendedLifetime(delegate) {}
    }
    let ws = Workspace()
    var window: NSWindow!
    private var item: NSStatusItem!
    var popover = NSPopover()
    private var quitting = false
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.appearance = NSAppearance(named: .aqua)
        NSApp.setActivationPolicy(.regular)
        NSWindow.allowsAutomaticWindowTabbing = false
        let size = NSSize(width: 1170, height: 795)
        window = NSWindow(
            contentRect: NSRect(origin: .zero, size: size),
            styleMask: [.titled, .closable, .resizable, .miniaturizable, .fullSizeContentView], backing: .buffered,
            defer: false)
        window.title = "阿序 · Axu"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 850, height: 600)
        window.backgroundColor = NSColor(calibratedRed: 0.989, green: 0.985, blue: 0.97, alpha: 1)
        window.delegate = self
        window.center()
        #if !AXU_CHECK
            window.setFrameAutosaveName("AxuWindow")
        #endif
        makeMenus()
        makeStatus()
        ws.openWindow = { [weak self] in self?.show() }
        ws.updateStatus = { [weak self] in self?.reflectStatus() }
        ws.link.start()
        #if AXU_CHECK
            show()
            Task { await verifyDesktop(self) }
        #else
            if CommandLine.arguments.contains("--background") {
                ws.isVisible = false
                NSApp.setActivationPolicy(.accessory)
            } else {
                show()
            }
        #endif
    }
    @objc func show() {
        popover.performClose(nil)
        ws.isVisible = true
        if window.contentView == nil || !(window.contentView is AxuHosting) {
            let content = AxuHosting(rootView: AnyView(RootView().environmentObject(ws)))
            content.sizingOptions = []
            window.contentView = content
        }
        if NSApp.activationPolicy() != .regular { NSApp.setActivationPolicy(.regular) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        ws.refresh()
    }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        return true
    }
    func windowDidBecomeKey(_ notification: Notification) { ws.refresh() }
    func windowWillClose(_ notification: Notification) {
        if quitting { return }
        ws.isVisible = popover.isShown
        ws.present(nil)
        window.contentView = nil
        ws.releaseImages()
        NSApp.setActivationPolicy(.accessory)
    }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationWillTerminate(_ notification: Notification) {
        quitting = true
        ws.link.stop()
    }

    private func makeStatus() {
        let status = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item = status
        if let button = item.button {
            button.toolTip = "阿序 · 单击快速输入，右键打开菜单"
            button.target = self
            button.action = #selector(statusPressed)
            button.sendAction(on: [.leftMouseUp, .rightMouseUp])
        }
        popover.behavior = .transient
        popover.animates = false
        popover.delegate = self
        reflectStatus()
    }
    func popoverDidClose(_ notification: Notification) {
        popover.contentViewController = nil
        ws.isVisible = window.isVisible
    }
    private func reflectStatus() {
        guard let button = item?.button else { return }
        let pending = ws.snapshot?.jobs.contains(where: { $0.status == "pending" }) == true
        let icon = NSImage(
            systemSymbolName: ws.unseen || pending ? "sun.max.fill" : "sun.max", accessibilityDescription: "阿序")
        icon?.isTemplate = true
        button.image = icon
    }
    @objc func statusPressed() {
        guard let button = item.button else { return }
        if NSApp.currentEvent?.type == .rightMouseUp
            || NSApp.currentEvent?.modifierFlags.contains(.control) == true
        {
            let menu = NSMenu()
            command("打开阿序", "", #selector(show), in: menu)
            command("新对话", "n", #selector(fresh), in: menu)
            command("插件", "", #selector(plugins), in: menu)
            command("设置…", ",", #selector(settings), in: menu)
            menu.addItem(.separator())
            command("退出阿序", "q", #selector(quit), in: menu)
            item.menu = menu
            button.performClick(nil)
            item.menu = nil
            return
        }
        if popover.isShown {
            popover.performClose(nil)
            return
        }
        let host = NSHostingController(
            rootView: QuickEntry(close: { [weak self] in self?.popover.performClose(nil) }).environmentObject(ws))
        popover.contentViewController = host
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        ws.isVisible = true
        ws.refresh()
        popover.contentViewController?.view.window?.makeKey()
    }
    func makeMenus() {
        let bar = NSMenu()
        let main = group("阿序", bar)
        command("关于阿序", "", #selector(about), in: main)
        command("设置…", ",", #selector(settings), in: main)
        main.addItem(.separator())
        command("隐藏阿序", "h", #selector(NSApplication.hide(_:)), in: main, responder: true)
        command("退出阿序", "q", #selector(quit), in: main)
        let file = group("文件", bar)
        command("新对话", "n", #selector(fresh), in: file)
        command("新建工作区", "n", #selector(newSpace), in: file, flags: [.command, .shift])
        command("新建文档", "d", #selector(write), in: file, flags: [.command, .shift])
        command("关闭窗口", "w", #selector(NSWindow.performClose(_:)), in: file, responder: true)
        let edit = group("编辑", bar)
        for (title, key, selector) in [
            ("撤销", "z", "undo:"), ("重做", "Z", "redo:"), ("剪切", "x", "cut:"), ("拷贝", "c", "copy:"),
            ("粘贴", "v", "paste:"), ("全选", "a", "selectAll:"),
        ] {
            command(title, key, NSSelectorFromString(selector), in: edit, responder: true)
        }
        let view = group("显示", bar)
        command("搜索", "k", #selector(search), in: view)
        command("切换侧边栏", "s", #selector(toggleSide), in: view, flags: [.command, .control])
        command("刷新", "r", #selector(refresh), in: view)
        view.addItem(.separator())
        for (i, page) in SectionID.allCases.enumerated() {
            let m = NSMenuItem(title: page.rawValue, action: #selector(navigate(_:)), keyEquivalent: String(i + 1))
            m.tag = i
            m.target = self
            view.addItem(m)
        }
        let windowMenu = group("窗口", bar)
        command("打开主窗口", "0", #selector(show), in: windowMenu)
        command("最小化", "m", #selector(NSWindow.performMiniaturize(_:)), in: windowMenu, responder: true)
        command(
            "进入全屏幕", "f", #selector(NSWindow.toggleFullScreen(_:)), in: windowMenu, flags: [.command, .control],
            responder: true)
        NSApp.windowsMenu = windowMenu
        let help = group("帮助", bar)
        command("使用指南", "/", #selector(guide), in: help)
        NSApp.mainMenu = bar
    }
    private func group(_ name: String, _ bar: NSMenu) -> NSMenu {
        let item = NSMenuItem()
        let menu = NSMenu(title: name)
        item.submenu = menu
        bar.addItem(item)
        return menu
    }
    private func command(
        _ title: String, _ key: String, _ action: Selector, in menu: NSMenu,
        flags: NSEvent.ModifierFlags = .command, responder: Bool = false
    ) {
        let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
        if !responder { item.target = self }
        item.keyEquivalentModifierMask = flags
        menu.addItem(item)
    }
    @objc private func quit() {
        quitting = true
        NSApp.terminate(nil)
    }
    @objc private func plugins() {
        show()
        ws.go(.plugins)
    }
    @objc private func settings() {
        show()
        ws.present(.settings)
    }
    @objc private func about() { NSApp.orderFrontStandardAboutPanel(nil) }
    @objc private func refresh() { ws.refresh() }
    @objc private func search() {
        show()
        ws.present(.search)
    }
    @objc private func guide() {
        show()
        ws.present(.help)
    }
    @objc private func fresh() {
        show()
        if let s = ws.snapshot?.space { ws.focus(s.id, fresh: true) }
    }
    @objc private func newSpace() {
        show()
        ws.present(.space)
    }
    @objc private func write() {
        show()
        ws.present(.editor(nil, "", false))
    }
    @objc private func toggleSide() { ws.collapsed.toggle() }
    @objc private func navigate(_ sender: NSMenuItem) {
        show()
        ws.go(SectionID.allCases[sender.tag])
    }
}

final class AxuHosting: NSHostingView<AnyView> {
    override var acceptsFirstResponder: Bool { true }
}

private struct QuickEntry: View {
    @EnvironmentObject private var ws: Workspace
    var close: () -> Void
    @FocusState private var typing: Bool
    @State private var text = ""
    @State private var mode: Mode = .auto
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Mascot(size: 26)
                Text("阿序").font(.system(size: 15, weight: .semibold))
                Spacer()
                if let state = ws.snapshot { SpacePicker(state: state) }
                DotButton("arrow.up.left.and.arrow.down.right", "打开主窗口") { ws.openWindow?() }
            }
            if let state = ws.snapshot {
                if let last = state.history.last(where: { $0.role == "assistant" }) {
                    Button {
                        ws.openWindow?()
                    } label: {
                        Text(last.body).captioned().lineLimit(4).multilineTextAlignment(.leading).frame(
                            maxWidth: .infinity, alignment: .leading)
                    }.buttonStyle(.plain)
                }
                TextField(mode.placeholder, text: $text).textFieldStyle(.plain).fieldSurface().focused($typing)
                    .onSubmit { send() }
                HStack {
                    Picker("", selection: $mode) { ForEach(Mode.allCases) { m in Text(m.name).tag(m) } }
                        .labelsHidden().frame(width: 140)
                    if ws.busy { ProgressView().controlSize(.small) }
                    Spacer()
                    Push("发送", icon: "arrow.up", primary: true, small: true) { send() }.disabled(
                        ws.busy || text.isEmpty)
                }
            } else {
                ProgressView().controlSize(.small)
            }
            if !ws.notice.isEmpty { Text(ws.notice).captioned(.burnt).lineLimit(3) }
        }
        .padding(17).frame(width: 370).background(Color.paper).foregroundStyle(Color.ink)
        .preferredColorScheme(.light)
        .onAppear { typing = true }
        .onExitCommand { close() }
    }
    private func send() {
        if !ws.busy && !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            ws.send(Draft(text: text, mode: mode))
            mode = .auto
            text = ""
        }
    }
}
