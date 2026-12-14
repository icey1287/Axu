import AppKit
import Foundation

// Render at logical point size. We keep held frames as timed entries, not
// repeated PNGs. FFmpeg generates a separate palette for each recording.
let fm = FileManager.default
let root = URL(fileURLWithPath: fm.currentDirectoryPath)
let input = root.appendingPathComponent(".build/Demos")
let output = root.appendingPathComponent("docs/demos")
try fm.createDirectory(at: output, withIntermediateDirectories: true)
func rgb(_ hex: Int, _ a: CGFloat = 1) -> NSColor {
    NSColor(
        srgbRed: CGFloat((hex >> 16) & 255) / 255, green: CGFloat((hex >> 8) & 255) / 255,
        blue: CGFloat(hex & 255) / 255, alpha: a)
}
let ink = rgb(0x28342e)
let quiet = rgb(0x667369)
let orange = rgb(0xdc6d2d)
let leaf = rgb(0x347254)
let sun = NSImage(contentsOfFile: "art/sun.svg")!
let coast = NSImage(contentsOfFile: "art/coast.webp")!

struct Film {
    let name: String
    let w, h: Int
    var dir: URL { input.appendingPathComponent(name) }
    var times: [Int] = []
    init(_ name: String, _ w: Int, _ h: Int) throws {
        self.name = name
        self.w = w
        self.h = h
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    mutating func frame(_ delay: Int, _ draw: (Canvas) -> Void) throws {
        let file = dir.appendingPathComponent("\(times.count).png")
        try autoreleasepool {
            let b = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: w, pixelsHigh: h,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
            let context = NSGraphicsContext(bitmapImageRep: b)!
            NSGraphicsContext.saveGraphicsState()
            NSGraphicsContext.current = context
            context.imageInterpolation = .high
            draw(Canvas(height: CGFloat(h)))
            NSGraphicsContext.restoreGraphicsState()
            try b.representation(using: .png, properties: [:])!.write(to: file)
        }
        times.append(delay)
    }
    func encode() throws {
        let list = times.enumerated().map { i, d in "file '\(i).png'\nduration \(Double(d)/100.0)\n" }.joined()
        try list.write(to: dir.appendingPathComponent("frames.txt"), atomically: true, encoding: .utf8)
        func ffmpeg(_ args: [String]) throws {
            let p = Process()
            p.currentDirectoryURL = dir
            p.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            p.arguments =
                [
                    "ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-i",
                    "frames.txt",
                ] + args
            try p.run()
            p.waitUntilExit()
            if p.terminationStatus != 0 { throw CocoaError(.fileWriteUnknown) }
        }
        try ffmpeg(["-vf", "palettegen=stats_mode=full", "-frames:v", "1", "palette.png"])
        try ffmpeg([
            "-i", "palette.png", "-lavfi", "paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle",
            "-fps_mode", "vfr", "-loop", "0", "-final_delay", "\(times.last!)",
            output.appendingPathComponent(name + ".gif").path,
        ])
        print(name, times.count, "frames")
    }
}

struct Canvas {
    let height: CGFloat
    func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> NSRect {
        NSRect(x: x, y: height - y - h, width: w, height: h)
    }
    func box(
        _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ radius: CGFloat, _ fill: NSColor,
        border: NSColor? = nil
    ) {
        let b = NSBezierPath(roundedRect: rect(x, y, w, h), xRadius: radius, yRadius: radius)
        fill.setFill()
        b.fill()
        if let stroke = border {
            stroke.setStroke()
            b.lineWidth = 1
            b.stroke()
        }
    }
    func line(_ points: [(CGFloat, CGFloat)], _ width: CGFloat, _ color: NSColor, fill: Bool = false) {
        let b = NSBezierPath()
        for (i, p) in points.enumerated() {
            let pt = NSPoint(x: p.0, y: height - p.1)
            if i == 0 { b.move(to: pt) } else { b.line(to: pt) }
        }
        if fill {
            color.setFill()
            b.close()
            b.fill()
        } else {
            color.setStroke()
            b.lineWidth = width
            b.lineCapStyle = .round
            b.lineJoinStyle = .round
            b.stroke()
        }
    }
    func text(
        _ s: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ color: NSColor = ink,
        _ weight: NSFont.Weight = .regular, align: NSTextAlignment = .left, song: Bool = false,
        digits: Bool = false
    ) {
        let font = NSFont.systemFont(ofSize: size, weight: weight)
        let face =
            song
            ? (NSFont(name: "STSongti-SC-Bold", size: size) ?? font)
            : digits ? NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight) : font
        let str = NSAttributedString(string: s, attributes: [.font: face, .foregroundColor: color])
        let width = str.size().width
        let offset: CGFloat = align == .right ? width : align == .center ? width / 2 : 0
        str.draw(at: NSPoint(x: round(x - offset), y: round(height - y - str.size().height)))
    }
    func image(_ img: NSImage, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) {
        img.draw(in: rect(x, y, w, h))
    }
    func symbol(_ name: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ color: NSColor) {
        guard
            let s = NSImage(systemSymbolName: name, accessibilityDescription: nil)?
                .withSymbolConfiguration(
                    NSImage.SymbolConfiguration(pointSize: size, weight: .medium).applying(
                        .init(paletteColors: [color])))
        else { return }
        image(s, x - s.size.width / 2, y - s.size.height / 2, s.size.width, s.size.height)
    }
}

struct Turn: Decodable {
    struct Line: Decodable {
        let cents: Int
        let note, category: String
    }
    struct Session: Decodable {
        let minutes: Int
        let piece: String
    }
    let text, reply: String
    let expenses: [Line]
    let practice: [Session]
}
let turns = try JSONDecoder().decode(
    [Turn].self, from: Data(contentsOf: input.appendingPathComponent("weixin.json")))
let rows = turns.flatMap { [$0.text, $0.reply] }
let paper = rgb(0xFBFAF5)
func money(_ cents: Int) -> String { String(format: "¥%.2f", Double(cents) / 100) }

extension Canvas {
    func header(_ title: String, _ note: String, _ badge: String = "微信对话模拟") {
        box(0, 0, 1100, height, 0, paper)
        let artHeight = 570 * coast.size.height / coast.size.width
        image(coast, 114, -15, 570, artHeight)
        NSGradient(starting: paper, ending: paper.withAlphaComponent(0))!.draw(
            in: rect(114, 0, 284, artHeight), angle: 0)
        NSGradient(starting: paper, ending: paper.withAlphaComponent(0))!.draw(
            in: rect(114, artHeight - 91, 570, 78), angle: 90)
        NSGradient(starting: paper.withAlphaComponent(0), ending: paper)!.draw(
            in: rect(592, 0, 93, artHeight), angle: 0)
        image(sun, 46, 41, 35, 35)
        text("阿序", 89, 42, 24, ink, .semibold, song: true)
        text("Axu", 146, 48, 17, quiet, .medium, song: true)
        box(201, 46, 110, 26, 13, rgb(0xE3F2E9))
        symbol("message.fill", 217, 59, 12, leaf)
        text(badge, 230, 50, 12, leaf, .medium)
        text(title, 46, 137, 38, ink, .semibold, song: true)
        text(note, 49, 201, 19, quiet)
    }
    func summary(_ step: Int) {
        let turn = turns[step]
        let headlines = ["买了一张船票。", "等船时喝了杯咖啡。", "今天还弹了会儿琴。", "这趟花了多少钱？"]
        let notes = ["发给阿序，Mac 上的旅行账本就多了一笔。", "插件自动分好类，合计精确到分。", "说一句「记在日常」，这条就只进练琴日历。", "下一句仍在「海边两日」，不用重新说明。"]
        header(headlines[step], notes[step])
        let edge = rgb(0xE1E5DB)
        box(48, 267, 520, 202, 19, .white, border: step == 2 ? edge : rgb(0xF2C4A0))
        box(70, 288, 47, 47, 14, rgb(0xFFF0E3))
        symbol("suitcase.fill", 93, 311, 22, orange)
        text("海边两日", 132, 285, 21, ink, .semibold)
        text("旅行记账", 133, 316, 14, quiet)
        let total = turn.expenses.reduce(0) { $0 + $1.cents }
        text(money(total), 540, 292, 29, orange, .semibold, align: .right, digits: true)
        line([(71, 355), (544, 355)], 1, edge)
        for (i, v) in turn.expenses.enumerated() {
            let y = 375 + CGFloat(i) * 40
            let tint = i == 0 ? leaf : rgb(0x526993)
            box(71, y - 1, 56, 28, 8, i == 0 ? rgb(0xEBF4ED) : rgb(0xEDF2FA))
            text(v.category, 99, y + 2, 15, tint, .medium, align: .center)
            text(v.note, 145, y, 18)
            text(money(v.cents), 539, y, 18, ink, .medium, align: .right, digits: true)
        }
        box(48, 486, 520, 90, 19, .white, border: step == 2 ? rgb(0x87B79E) : edge)
        box(70, 507, 47, 47, 14, rgb(0xE5F1E8))
        symbol("pianokeys", 93, 530, 22, leaf)
        text("日常", 132, 504, 21, ink, .semibold)
        text("练琴日历", 133, 535, 14, quiet)
        if let last = turn.practice.last {
            text(last.piece + "   ·   " + String(last.minutes) + " 分钟", 540, 517, 19, leaf, .medium, align: .right)
        } else {
            text("今天还没打卡", 540, 519, 16, rgb(0x8C968D), .regular, align: .right)
        }
        for j in 0..<4 {
            box(49 + CGFloat(j) * 40, 635, 32, 5, 2.5, j == step ? orange : edge)
        }
        text(["记船票", "记咖啡", "记练琴", "查合计"][step], 224, 626, 16, ink, .medium)
        symbol("desktopcomputer", 63, 682, 19, quiet)
        text("Mac 本地记录示意", 83, 672, 15, quiet)
    }
}

struct Balloon {
    let outgoing: Bool
    let content: NSAttributedString
    let w, h: CGFloat
    init(_ mine: Bool, _ text: String) {
        outgoing = mine
        let para = NSMutableParagraphStyle()
        para.lineSpacing = 2.5
        content = NSAttributedString(
            string: text.replacingOccurrences(of: "已记录：", with: "已记录：\n"),
            attributes: [
                .font: NSFont.systemFont(ofSize: 17), .foregroundColor: rgb(0x101010), .paragraphStyle: para,
            ])
        let sz = content.boundingRect(
            with: .init(width: 253, height: 990), options: [.usesLineFragmentOrigin, .usesFontLeading])
        w = ceil(sz.width) + 26
        h = max(43, ceil(sz.height) + 20)
    }
    func draw(_ c: Canvas, _ y: CGFloat) {
        let avatarX: CGFloat = outgoing ? 977 : 646
        let x: CGFloat = outgoing ? avatarX - 12 - w : avatarX + 54
        let color = outgoing ? rgb(0x95EC69) : NSColor.white
        c.box(avatarX, y, 42, 42, 7, outgoing ? rgb(0x3C7967) : rgb(0xFFF8EA))
        if outgoing {
            c.symbol("leaf.fill", avatarX + 21, y + 21, 22, rgb(0xF9EFCB))
        } else {
            c.image(sun, avatarX + 3, y + 3, 36, 36)
        }
        c.box(x, y, w, h, 7, color)
        let bx = outgoing ? x + w - 1 : x + 1
        c.line([(bx, y + 14), (bx + (outgoing ? 7 : -7), y + 21), (bx, y + 28)], 0, color, fill: true)
        content.draw(
            with: c.rect(x + 12, y + 9, w - 23, h - 16), options: [.usesLineFragmentOrigin, .usesFontLeading])
    }
}
let bubbles = rows.enumerated().map { Balloon($0.offset % 2 == 0, $0.element) }
extension Canvas {
    func mobile(
        _ count: Int, _ writing: String, _ position: CGFloat, _ sending: Bool, _ messages: [Balloon] = bubbles
    ) {
        let gray = rgb(0xEDEDED)
        let dark = rgb(0x1D211F)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowBlurRadius = 22
        shadow.shadowOffset = NSSize(width: 0, height: -7)
        shadow.shadowColor = rgb(0x183426, 0.18)
        shadow.set()
        box(622, 15, 421, 706, 46, dark)
        NSGraphicsContext.restoreGraphicsState()
        box(628, 21, 409, 694, 40, gray)
        box(778, 30, 110, 26, 13, dark)
        box(865, 39, 8, 8, 4, rgb(0x374249))
        text("13:54", 673, 32, 15, dark, .semibold)
        symbol("cellularbars", 931, 42, 13, dark)
        symbol("wifi", 957, 42, 13, dark)
        symbol("battery.100percent", 988, 42, 16, dark)
        line([(657, 75), (648, 84), (657, 93)], 2.2, dark)
        text("阿序", 833, 70, 19, dark, .semibold, align: .center)
        symbol("ellipsis", 1004, 84, 19, dark)
        line([(629, 107), (1036, 107)], 0.7, rgb(0xD8D8D8))
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(rect: rect(628, 108, 409, 523)).addClip()
        let shown = Array(messages.prefix(count))
        let y = shown.reduce(CGFloat(160)) { $0 + $1.h + 18 } - ((shown.last?.h ?? 0) + 18) * (1 - position)
        var top = 160 - max(0, y - 631)
        text("13:54", 833, top - 36, 13, rgb(0x878787), .medium, align: .center)
        for (i, b) in shown.enumerated() {
            let dy: CGFloat = (i == count - 1) ? 16 * (1 - position) : 0
            if top + b.h > 108 { b.draw(self, round(top + dy)) }
            top += b.h + 18
        }
        NSGraphicsContext.restoreGraphicsState()
        let base = rgb(0xF7F7F7)
        box(628, 631, 409, 84, 40, base)
        box(628, 631, 409, 42, 0, base)
        line([(629, 631), (1036, 631)], 0.65, rgb(0xD1D1D1))
        symbol("waveform.circle", 654, 660, 25, dark)
        box(680, 640, writing.isEmpty ? 264 : 225, 40, 7, .white)
        if writing.isEmpty {
            symbol("face.smiling", 968, 660, 24, dark)
            symbol("plus.circle", 1008, 660, 24, dark)
        } else {
            let attr = NSAttributedString(
                string: writing, attributes: [.font: NSFont.systemFont(ofSize: 16.5), .foregroundColor: dark])
            let dx = max(0, attr.size().width - 196)
            NSGraphicsContext.saveGraphicsState()
            NSBezierPath(rect: rect(692, 641, 209, 39)).addClip()
            attr.draw(at: NSPoint(x: 692 - dx, y: height - 660 - attr.size().height / 2))
            box(694 + attr.size().width - dx, 649, 2, 22, 1, rgb(0x07C160))
            NSGraphicsContext.restoreGraphicsState()
            symbol("face.smiling", 928, 660, 23, dark)
            box(953, 641, 68, 38, 7, rgb(sending ? 0x069849 : 0x07C160))
            text("发送", 987, 648, 17, .white, .medium, align: .center)
        }
        box(767, 699, 132, 5, 2.5, dark)
    }
}

func weixin() throws {
    var film = try Film("weixin", 1100, 736)
    func frame(_ cs: Int, _ n: Int, _ draft: String = "", _ slide: CGFloat = 1, _ send: Bool = false) throws {
        try film.frame(cs) { c in
            c.summary(max(0, n / 2 - 1))
            c.mobile(n, draft, slide, send)
        }
    }
    try frame(196, 2)
    for i in 1..<turns.count {
        let m = turns[i].text
        let n = 2 * i
        for k in stride(from: 2, to: m.count, by: 2) { try frame(12, n, String(m.prefix(k))) }
        try frame(52, n, m)
        try frame(12, n, m, 1, true)
        for p: CGFloat in [0.18, 0.52, 0.82, 1] { try frame(p == 1 ? 40 : 8, n + 1, "", p) }
        for p: CGFloat in [0.08, 0.21, 0.39, 0.61, 0.79, 0.94, 1] {
            try frame(p == 1 ? [0, 148, 252, 320][i] : 8, n + 2, "", p)
        }
    }
    try film.encode()
}
func requested(_ name: String) -> Bool { CommandLine.arguments.count == 1 || CommandLine.arguments.contains(name) }
if requested("weixin") { try weixin() }

struct Message: Decodable {
    let mine: Bool
    let text: String
}
func handoff() throws {
    let data = try Data(contentsOf: input.appendingPathComponent("handoff.json"))
    let messages = try JSONDecoder().decode([Message].self, from: data)
    let items = messages.map { Balloon($0.mine, $0.text) }
    let titles = ["想要一个新功能。", "让 Codex 来写。", "账本做好了。", "回一句「好」。", "记下第一笔。"]
    let notes = [
        "这趟出门，想在微信里随手记账。", "点个头，桌面上的 Codex 就开始写了。", "阿序自动试了一遍，告诉你账本会用到什么。", "启用了。以后就在这里记账。", "船票二十八块五，算在交通里。",
    ]
    let names = ["说出需求", "交给 Codex Desktop", "自动检查", "启用旅行记账", "记下船票"]
    let details = [
        "旅行记账，自动分类，支持撤销", "演示中使用仓库里的示例代码", "6 项检查通过  ·  只用自己的存储空间", "往后可以在微信和 Mac 上用",
        "交通  ¥28.50  ·  共 1 笔",
    ]
    var film = try Film("handoff", 1100, 736)
    func frame(_ cs: Int, _ n: Int, _ draft: String = "", _ t: CGFloat = 1, _ tap: Bool = false) throws {
        let step = [0, 0, 0, 1, 1, 2, 3, 3, 4, 4][n]
        try film.frame(cs) { c in
            c.header(titles[step], notes[step])
            c.mobile(n, draft, t, tap, items)
            c.box(48, 255, 520, 376, 18, .white, border: rgb(0xE2E5DD))
            for i in names.indices {
                let y = CGFloat(300 + i * 71)
                let current = i == step
                let tint = current ? orange : i < step ? leaf : rgb(0x909B91)
                let checked = i < step || n == items.count
                if current { c.box(58, y - 34, 500, 68, 13, rgb(0xFFF2E6)) }
                if i < 4 { c.line([(98, y + 17), (98, y + 54)], 1.7, rgb(0xE1E5DC)) }
                c.box(81, y - 17, 34, 34, 17, checked ? leaf : current ? orange : rgb(0xF0F1ED))
                if checked {
                    c.symbol("checkmark", 98, y, 16, .white)
                } else {
                    c.text(String(i + 1), 98, y - 11, 16, current ? .white : tint, .semibold, align: .center)
                }
                c.text(names[i], 135, y - 24, 18, i <= step ? ink : quiet, .semibold)
                let msg = (i == 4 && n < items.count) ? "船票 28.5 元" : details[i]
                if i <= step {
                    c.text(msg, 135, y + 4, 15, tint)
                } else {
                    c.text(
                        ["旅行记账，自动分类，支持撤销", "在桌面里可以接着改", "插件写好后，阿序会自动检查", "说声「好」就能用", "试着发一笔开销"][i], 135, y + 4, 15,
                        tint)
                }
            }
            c.symbol("desktopcomputer", 63, 682, 19, quiet)
            c.text("微信与桌面交接为模拟，插件在阿序中实际运行。", 83, 671, 16, quiet)
        }
    }
    try frame(96, 1)
    for i in 1..<messages.count {
        let msg = messages[i]
        if msg.mine {
            for k in stride(from: 3, to: msg.text.count, by: 4) { try frame(12, i, String(msg.text.prefix(k))) }
            try frame(48, i, msg.text)
            try frame(12, i, msg.text, 1, true)
        }
        for p: CGFloat in [0.08, 0.23, 0.45, 0.67, 0.85, 0.96, 1] {
            let hold = [0, 240, 36, 116, 284, 36, 170, 36, 298][i]
            try frame(p == 1 ? hold : 8, i + 1, "", p)
        }
    }
    try film.encode()
}
if requested("handoff") { try handoff() }

// Render the actual 1010 × 740 AppKit captures. The pointer and step captions
// below are editorial annotations. They do not drive or record the OS cursor.
struct Cut {
    var shot: String
    var step, delay: Int
    var to: NSPoint?
    init(_ shot: String, _ step: Int, _ delay: Int, _ x: CGFloat? = nil, _ y: CGFloat? = nil) {
        self.shot = shot
        self.step = step
        self.delay = delay
        if let x, let y { to = NSPoint(x: x, y: y) }
    }
}
func typing(_ key: String, _ step: Int, _ count: Int) -> [Cut] {
    (0..<count).map { Cut(key + String($0), step, $0 == count - 1 ? 88 : 16) }
}

extension Canvas {
    func pointer(_ p: NSPoint, _ strength: CGFloat) {
        if strength > 0 {
            let r: CGFloat = 10 + strength * 14
            box(p.x - r, p.y - r, 2 * r, 2 * r, r, rgb(0xFF892C, 0.19), border: rgb(0xF58530, 0.95))
        }
        let path = NSBezierPath()
        path.move(to: NSPoint(x: p.x, y: height - p.y))
        for (x, y): (CGFloat, CGFloat) in [(1, 22), (6.5, 17), (10.5, 25), (15, 23), (11, 15), (18.5, 14)] {
            path.line(to: NSPoint(x: p.x + x, y: height - p.y - y))
        }
        path.close()
        path.lineJoinStyle = .round
        path.lineWidth = 3
        NSColor.white.setStroke()
        path.stroke()
        rgb(0x222620).setFill()
        path.fill()
    }
    func guide(_ labels: [String], _ step: Int) {
        let widths: CGFloat = 1010 / CGFloat(labels.count)
        for i in labels.indices {
            let x = CGFloat(i) * widths
            box(x, 740, widths, 60, 0, i == step ? rgb(0xFFF1E4) : rgb(0xF4F4EE))
            box(x, 740, widths, 3, 0, i == step ? orange : rgb(0xE3E3D9))
            text(
                "0" + String(i + 1) + "   " + labels[i], x + widths / 2, 759, 17,
                i == step ? rgb(0xAA5020) : rgb(0x606B63), i == step ? .semibold : .medium, align: .center)
        }
    }
}

func native(_ name: String, _ labels: [String], _ cuts: [Cut]) throws {
    guard requested(name) else { return }
    var film = try Film(name, 1010, 800)
    var last = NSPoint(x: 603, y: 427)
    for cut in cuts {
        try autoreleasepool {
            let img = NSImage(contentsOf: input.appendingPathComponent(cut.shot + ".png"))!
            func paint(_ cs: Int, _ p: NSPoint? = nil, _ pulse: CGFloat = 0) throws {
                try film.frame(cs) { c in
                    c.image(img, 0, 0, 1010, 740)
                    c.guide(labels, cut.step)
                    if let p { c.pointer(p, pulse) }
                }
            }
            try paint(cut.delay)
            if let dest = cut.to {
                for i in 1...8 {
                    let t = CGFloat(i) / 8
                    let e = t * t * (3 - 2 * t)
                    let p = NSPoint(
                        x: last.x + e * (dest.x - last.x), y: last.y + e * (dest.y - last.y) - sin(.pi * t) * 13)
                    try paint(4, p)
                }
                for k: CGFloat in [0.16, 0.55, 1] { try paint(8, dest, k) }
                last = dest
            }
        }
    }
    try film.encode()
}

let requestCuts = [Cut("home", 0, 112, 343, 680), Cut("idea", 0, 48)] + typing("request", 0, 7)
let reviewCuts = [
    Cut("library", 1, 92, 545, 479), Cut("review", 1, 112, 738, 486),
    Cut("preview", 1, 116, 385, 375), Cut("tested", 1, 160, 745, 615),
]
let enableCuts = [Cut("enabled", 2, 88, 294, 479), Cut("use", 2, 32)] + typing("money", 2, 4)
try native(
    "plugins", ["写下插件需求", "试跑示例插件", "启用后直接记账"], requestCuts + reviewCuts + enableCuts + [Cut("paid", 2, 236)])

let journalCuts = [Cut("plans", 0, 156, 277, 672), Cut("attach", 0, 48)] + typing("caption", 0, 5)
try native(
    "journal", ["给照片写一句话", "分开亲历与计划", "整理图文回忆册"],
    journalCuts + [
        Cut("sent", 0, 124, 76, 232), Cut("memories", 1, 220, 818, 116), Cut("recap", 1, 188, 685, 482),
        Cut("book", 2, 356),
    ])

let scopeCuts = [Cut("code", 0, 80)] + typing("question", 0, 3)
try native(
    "context", ["这句单独问", "切到海边两日", "找回草稿和设置"],
    scopeCuts + [
        Cut("question3", 0, 84, 874, 390), Cut("memory-scope", 0, 216, 706, 422), Cut("single", 0, 116, 88, 597),
        Cut("trip", 1, 196, 85, 562), Cut("restored", 2, 188, 875, 389), Cut("scope", 2, 228),
    ])
