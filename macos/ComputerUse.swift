// AX traversal and Chromium accessibility activation adapted from DeepSeek Harness
// cua-macos 0.3.0-rc.2, AXTreeProjection.swift and AXAccess.swift (MIT,
// Copyright (c) 2026 DeepSeek, see Core/bridge/LICENSE.deepseek).
import AppKit
import ApplicationServices

// Only the child core's private pipe can submit a request. No listening port,
// command-line input, synthesized global keystrokes, or screenshot access.
final class ComputerUse {
    private let queue = DispatchQueue(label: "axu.ax")
    private struct Target {
        let app: NSRunningApplication
        let window, element: AXUIElement
        let label, role: String
        let created = Date()
    }
    private var targets = [String: Target]()
    private func attr(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success else { return nil }
        return value
    }
    private func string(_ e: AXUIElement, _ name: String) -> String { attr(e, name) as? String ?? "" }
    private func label(_ e: AXUIElement) -> String {
        for key in ["AXTitle", "AXDescription", "AXPlaceholderValue", "AXValue"] {
            if key == "AXValue" && ["AXTextField", "AXTextArea", "AXComboBox"].contains(string(e, "AXRole")) {
                break
            }
            let value = string(e, key).trimmingCharacters(in: .whitespacesAndNewlines)
            if !value.isEmpty { return String(value.prefix(220)) }
        }
        return ""
    }
    private func focused(_ app: NSRunningApplication) throws -> AXUIElement {
        guard !app.isTerminated else { throw AxuError("应用已退出。") }
        let ax = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(ax, 0.6)
        if AXUIElementSetAttributeValue(ax, "AXManualAccessibility" as CFString, kCFBooleanTrue)
            == .attributeUnsupported
        {
            AXUIElementSetAttributeValue(ax, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
        }
        guard let window = attr(ax, "AXFocusedWindow"), CFGetTypeID(window) == AXUIElementGetTypeID()
        else { throw AxuError("未找到可读取的窗口，请先打开目标窗口。") }
        return window as! AXUIElement
    }
    private func inspect(_ app: NSRunningApplication, site: String?, page: String?) throws -> Params {
        let window = try focused(app)
        var visited: [CFHashCode: [AXUIElement]] = [:]
        var pending = [(window, 0, site == nil)]
        var items = [Params]()
        let deadline = ProcessInfo.processInfo.systemUptime + 3
        var count = 0
        while let (element, depth, inside) = pending.popLast() {
            if count >= 2300 || items.count >= 450 || ProcessInfo.processInfo.systemUptime > deadline { break }
            let hash = CFHash(element)
            if depth > 55 || visited[hash, default: []].contains(where: { CFEqual($0, element) }) { continue }
            visited[hash, default: []].append(element)
            count += 1
            let role = string(element, "AXRole")
            if string(element, "AXSubrole") == "AXSecureTextField" || role == "AXSecureTextField" { continue }
            var visible = inside
            if let site, role == "AXWebArea" {
                let url = attr(element, "AXURL") as? URL ?? URL(string: string(element, "AXURL"))
                guard url?.scheme == "https", url?.host?.lowercased() == site,
                    url?.port == nil, url?.user == nil, url?.password == nil,
                    let page, let requested = URL(string: page), let url,
                    url.path == requested.path, url.query == requested.query, url.fragment == requested.fragment
                else { continue }
                visible = true
            }
            if visible {
                let title = label(element)
                let field = ["AXTextField", "AXTextArea", "AXComboBox"].contains(role)
                let actionable =
                    site == nil
                    && (field
                        || ["AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXScrollArea", "AXPopUpButton"]
                            .contains(role))
                if (!title.isEmpty || actionable)
                    && (site == nil
                        || ["AXHeading", "AXStaticText", "AXLink", "AXCell", "AXWebArea"].contains(role))
                {
                    var item: Params = ["role": role, "label": title]
                    if actionable {
                        let token = UUID().uuidString
                        targets[token] = Target(
                            app: app, window: window, element: element, label: title, role: role)
                        item["token"] = token
                    }
                    items.append(item)
                }
            }
            var children: CFArray?
            if AXUIElementCopyAttributeValues(element, "AXChildren" as CFString, 0, 300, &children) == .success,
                let list = children as? [AXUIElement]
            {
                for child in list.reversed() { pending.append((child, depth + 1, visible)) }
            }
        }
        return ["items": items, "pid": Int(app.processIdentifier)]
    }
    private func act(_ input: Params, method: String) throws -> Params {
        guard let key = input["token"] as? String, let t = targets.removeValue(forKey: key),
            t.created.timeIntervalSinceNow > -120, CFEqual(try focused(t.app), t.window),
            let owner = attr(t.element, "AXWindow"), CFEqual(owner, t.window),
            string(t.element, "AXRole") == t.role, label(t.element) == t.label,
            string(t.element, "AXSubrole") != "AXSecureTextField"
        else { throw AxuError("窗口或控件已变化，请重新查看。") }
        targets.removeAll()
        let result: AXError
        switch method {
        case "click":
            guard ["AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXPopUpButton"].contains(t.role) else {
                throw AxuError("请选择可以按下的控件。")
            }
            result = AXUIElementPerformAction(t.element, kAXPressAction as CFString)
        case "fill":
            guard ["AXTextField", "AXTextArea", "AXComboBox"].contains(t.role),
                let value = input["value"] as? String, value.count <= 500,
                let current = attr(t.element, "AXValue") as? String, current.isEmpty
            else { throw AxuError("只允许填写空的普通输入框。") }
            result = AXUIElementSetAttributeValue(t.element, kAXValueAttribute as CFString, value as CFString)
        case "up", "down":
            guard t.role == "AXScrollArea" else { throw AxuError("请选择滚动区域。") }
            if let bar = attr(t.element, "AXVerticalScrollBar"), CFGetTypeID(bar) == AXUIElementGetTypeID() {
                result = AXUIElementPerformAction(
                    bar as! AXUIElement, (method == "up" ? "AXDecrement" : "AXIncrement") as CFString)
            } else {
                result = AXUIElementPerformAction(
                    t.element, (method == "up" ? "AXScrollUpByPage" : "AXScrollDownByPage") as CFString)
            }
        default: throw AxuError("不支持这项操作。")
        }
        guard result == .success else { throw AxuError("控件未接受操作，请核对当前窗口。") }
        return ["dispatched": true]
    }
    private func run(_ input: Params) throws -> Params {
        let method = input["op"] as? String ?? ""
        if method == "status" { return ["trusted": AXIsProcessTrusted()] }
        guard AXIsProcessTrusted() else { throw AxuError("请在「系统设置 → 隐私与安全性 → 辅助功能」中允许阿序。") }
        if method != "read" { return try act(input, method: method) }
        let name = input["app"] as? String ?? ""
        let matches = NSWorkspace.shared.runningApplications.filter {
            $0.activationPolicy == .regular && $0.processIdentifier != getpid()
                && ($0.localizedName?.caseInsensitiveCompare(name) == .orderedSame || $0.bundleIdentifier == name)
        }
        guard matches.count == 1, let app = matches.first else { throw AxuError("请先打开指定应用，并使用唯一的应用名称。") }
        if let pid = input["pid"] as? Int, pid != Int(app.processIdentifier) { throw AxuError("应用已重启，请重新查看。") }
        targets = targets.filter {
            $0.value.created.timeIntervalSinceNow > -120 && $0.value.app.processIdentifier != app.processIdentifier
        }
        return try inspect(app, site: input["site"] as? String, page: input["page"] as? String)
    }
    func handle(_ input: Params, completion: @escaping (Params) -> Void) {
        queue.async {
            do { completion(try self.run(input)) } catch { completion(["error": error.localizedDescription]) }
        }
    }
}
