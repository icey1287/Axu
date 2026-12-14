import AppKit
import CoreText
import ImageIO
import UniformTypeIdentifiers

// Draw text as selectable glyphs in Quartz. Decode one downsampled photograph
// at a time so a book never needs a second copy of the whole trip in memory.
@MainActor
private final class BookLayout {
    let pdf: CGContext
    let width: CGFloat = 504
    let height: CGFloat = 672
    let margin: CGFloat = 42
    var bottom: CGFloat { height - 57 }
    var content: CGFloat { width - 2 * margin }
    var cursor: CGFloat = 0
    var page = 0
    var heading = ""
    var date = ""
    let ink = NSColor(srgbRed: 0.17, green: 0.205, blue: 0.17, alpha: 1)
    let warm = NSColor(srgbRed: 0.69, green: 0.316, blue: 0.118, alpha: 1)
    let muted = NSColor(srgbRed: 0.355, green: 0.404, blue: 0.352, alpha: 1)
    let paper = NSColor(srgbRed: 0.988, green: 0.984, blue: 0.972, alpha: 1)
    let edge = NSColor(srgbRed: 0.854, green: 0.846, blue: 0.788, alpha: 1)

    init(url: URL, title: String) throws {
        var media = CGRect(x: 0, y: 0, width: 504, height: 672)
        let info: [String: Any] = [kCGPDFContextTitle as String: title, kCGPDFContextCreator as String: "Axu"]
        guard let pdf = CGContext(url as CFURL, mediaBox: &media, info as CFDictionary) else {
            throw AxuError("无法建立 PDF，请检查保存位置。")
        }
        self.pdf = pdf
    }
    func beginPage() {
        if page > 0 { pdf.endPDFPage() }
        pdf.beginPDFPage(nil)
        page += 1
        pdf.textMatrix = .identity
        pdf.setFillColor(paper.cgColor)
        pdf.fill(CGRect(x: 0, y: 0, width: width, height: height))
    }
    func finish() {
        if page > 0 { pdf.endPDFPage() }
        pdf.closePDF()
    }
    func rule(_ x: CGFloat, _ y: CGFloat, _ length: CGFloat) {
        pdf.setFillColor(edge.cgColor)
        pdf.fill(CGRect(x: x, y: height - y, width: length, height: 0.65))
    }
    func font(_ n: CGFloat, heading: Bool) -> NSFont {
        if heading, let serif = NSFont(name: "STSongti-SC-Bold", size: n) { return serif }
        return NSFont.systemFont(ofSize: n, weight: n < 12 ? .medium : .regular)
    }
    func line(
        _ str: String, _ x: CGFloat, _ top: CGFloat, _ n: CGFloat, _ tone: NSColor,
        heading: Bool = false, max: CGFloat? = nil
    ) {
        let face = font(n, heading: heading)
        let attributes: [NSAttributedString.Key: Any] = [.font: face, .foregroundColor: tone]
        let original = CTLineCreateWithAttributedString(NSAttributedString(string: str, attributes: attributes))
        let trunc = CTLineCreateWithAttributedString(NSAttributedString(string: "…", attributes: attributes))
        let fitted = CTLineCreateTruncatedLine(original, Double(max ?? (width - x - margin)), .end, trunc)
        pdf.textPosition = CGPoint(x: x, y: height - top - face.ascender)
        CTLineDraw(fitted ?? original, pdf)
    }
    func typeset(_ text: String, size: CGFloat, tone: NSColor, title: Bool = false) -> CTFramesetter {
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineSpacing = size * (title ? 0.14 : 0.48)
        paragraph.paragraphSpacing = 4
        paragraph.lineBreakMode = .byWordWrapping
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font(size, heading: title), .foregroundColor: tone, .paragraphStyle: paragraph,
        ]
        return CTFramesetterCreateWithAttributedString(NSAttributedString(string: text, attributes: attrs))
    }
    func measure(_ setter: CTFramesetter, _ w: CGFloat, from: Int = 0) -> CGFloat {
        let size = CTFramesetterSuggestFrameSizeWithConstraints(
            setter, CFRangeMake(from, 0), nil,
            CGSize(width: w, height: 1_000_000), nil)
        return ceil(size.height) + 3
    }
    @discardableResult
    func draw(_ setter: CTFramesetter, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, from: Int = 0) -> Int {
        let bounds = CGRect(x: x, y: height - y - h, width: w, height: h)
        let frame = CTFramesetterCreateFrame(
            setter, CFRangeMake(from, 0), CGPath(rect: bounds, transform: nil), nil)
        pdf.saveGState()
        CTFrameDraw(frame, pdf)
        pdf.restoreGState()
        return CTFrameGetVisibleStringRange(frame).length
    }
    func image(_ image: CGImage, x: CGFloat, y: CGFloat, w: CGFloat, h: CGFloat, radius: CGFloat = 0) {
        let rect = CGRect(x: x, y: height - y - h, width: w, height: h)
        pdf.saveGState()
        pdf.interpolationQuality = .high
        if radius > 0 {
            pdf.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
            pdf.clip()
        }
        pdf.draw(image, in: rect)
        pdf.restoreGState()
    }
    func cover(_ doc: Document, _ entries: [Memory], hero: CGImage?) {
        beginPage()
        let start = entries.first?.at.date ?? doc.at.date
        let end = entries.last?.at.date ?? doc.at.date
        let dates =
            start.label("yyyy 年 M 月 d 日")
            + (Calendar.current.isDate(start, inSameDayAs: end) ? "" : "     /     " + end.label("yyyy 年 M 月 d 日"))
        let rawTitle = doc.title.replacingOccurrences(
            of: " · [0-9]{4}-[0-9]{2}-[0-9]{2}( — [0-9-]+)?$", with: "", options: .regularExpression)
        heading = rawTitle.isEmpty ? doc.title : rawTitle
        let title = heading.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
        var rect = CGRect(x: 0, y: 0, width: 75, height: 75)
        if let sun = Art.sun.cgImage(forProposedRect: &rect, context: nil, hints: nil) {
            image(sun, x: margin, y: 40, w: 22, h: 22)
        }
        line("阿 序    /    图 文 手 记", margin + 30, 45, 10, muted)
        rule(margin + 158, 51, content - 158)
        var n: CGFloat = 37
        var titleBox = typeset(title, size: n, tone: ink, title: true)
        while n > 14 && measure(titleBox, content) > 114 {
            n -= 1
            titleBox = typeset(title, size: n, tone: ink, title: true)
        }
        draw(titleBox, x: margin, y: 119, w: content, h: 145)
        let y = 120 + measure(titleBox, content) + 12
        line(dates, margin, y, 12.5, warm)
        line(
            "\(entries.count) 段亲历    ·    \(entries.filter { $0.photo != nil }.count) 张照片", margin, y + 27, 11,
            muted)
        if let hero, hero.width >= hero.height, hero.width < hero.height * 5 / 2 {
            let ratio = CGFloat(hero.width) / CGFloat(hero.height)
            let w = max(width, 274 * ratio)
            let h = w / ratio
            pdf.saveGState()
            pdf.clip(to: CGRect(x: 0, y: height - 578, width: width, height: 274))
            image(hero, x: (width - w) / 2, y: 304 + (274 - h) / 2, w: w, h: h)
            pdf.restoreGState()
        } else if let coast = Art.sea.cgImage(forProposedRect: nil, context: nil, hints: nil) {
            image(compressedPhoto(coast), x: -289, y: 304, w: 824, h: 824 / 3)
        }
        rule(margin, 599, content)
        line("A X U     /     T R A V E L    J O U R N A L", margin, 614, 9, muted)
        line(start.label("yyyy"), width - 73, 611, 13, warm, heading: true)
    }
    func newPage(_ chapter: String) {
        beginPage()
        line(heading, margin, 30, 10, muted, max: content - 100)
        line("旅  行  手  记", width - 106, 30, 10, warm)
        rule(margin, 54, content)
        line(chapter, margin, 78, 24, ink, heading: true)
        rule(margin, height - 40, content)
        line("A X U", margin, height - 31, 9, muted)
        line(String(format: "%02d", page), width - margin - 23, height - 31, 10, muted)
        cursor = 131
    }
    func paragraph(_ body: String, left: CGFloat, chapter: String) throws {
        let w = width - margin - left
        let frame = typeset(body, size: 13, tone: ink)
        var offset = 0
        while offset < body.utf16.count {
            if bottom - cursor < 37 { newPage(chapter + "   ·   续") }
            let size = measure(frame, w, from: offset)
            let used = draw(frame, x: left, y: cursor, w: w, h: min(size + 2, bottom - cursor), from: offset)
            guard used > 0 else { throw AxuError("文字排版失败，请检查这条记录。") }
            offset += used
            cursor += size
            if offset < body.utf16.count { newPage(chapter + "   ·   续") }
        }
    }
    func preface(_ text: String) throws {
        newPage("前记")
        try paragraph(text, left: margin, chapter: "前记")
    }
    func entry(_ m: Memory, picture: CGImage?) throws {
        let stamp = m.at.date
        let day = stamp.label("yyyy 年 M 月 d 日")
        let left = margin + 58
        let w = width - left - margin
        var pw: CGFloat = 0
        var ph: CGFloat = 0
        if let picture {
            let ratio = CGFloat(picture.width) / CGFloat(picture.height)
            pw = min(w, 278 * ratio)
            ph = pw / ratio
        }
        let needed = measure(typeset(m.body, size: 13, tone: ink), w) + (ph > 0 ? ph + 16 : 0)
        if day != date {
            newPage(day)
            date = day
        } else if bottom - cursor < min(needed, bottom - 131) {
            newPage(day + "   ·   续")
        }
        line(stamp.label("HH:mm"), margin, cursor + 1, 11, warm)
        if let picture {
            image(picture, x: left, y: cursor, w: pw, h: ph, radius: 7)
            cursor += ph + 15
        }
        try paragraph(m.body, left: left, chapter: day)
        cursor += 28
    }
}

// Quartz can embed a JPEG data provider directly. Without re-encoding, a
// high-resolution phone photo can consume megabytes on every printed page.
private func compressedPhoto(_ image: CGImage) -> CGImage {
    let data = NSMutableData()
    guard let output = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else {
        return image
    }
    CGImageDestinationAddImage(output, image, [kCGImageDestinationLossyCompressionQuality: 0.86] as CFDictionary)
    guard CGImageDestinationFinalize(output), let provider = CGDataProvider(data: data as CFData) else {
        return image
    }
    return CGImage(jpegDataProviderSource: provider, decode: nil, shouldInterpolate: true, intent: .defaultIntent)
        ?? image
}

private func bookPhoto(_ bytes: Data) throws -> CGImage {
    guard let source = CGImageSourceCreateWithData(bytes as CFData, nil) else { throw AxuError("无法打开照片。") }
    let options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 1600, kCGImageSourceShouldCacheImmediately: true,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else {
        throw AxuError("无法解码照片。")
    }
    return compressedPhoto(image)
}

extension Workspace {
    func exportBook(_ doc: Document) async throws {
        let save = NSSavePanel()
        save.allowedContentTypes = [.pdf]
        save.nameFieldStringValue = doc.title.replacingOccurrences(of: "/", with: "-") + ".pdf"
        guard save.runModal() == .OK, let dest = save.url else { return }
        let files = FileManager.default
        let dir = try files.url(
            for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: dest, create: true)
        defer { try? files.removeItem(at: dir) }
        let output = dir.appendingPathComponent("Journal.pdf")
        try await renderBook(doc, to: output)
        if files.fileExists(atPath: dest.path) {
            _ = try files.replaceItemAt(dest, withItemAt: output)
        } else {
            try files.moveItem(at: output, to: dest)
        }
        toast("已保存到 " + dest.lastPathComponent)
    }
    func renderBook(_ doc: Document, to url: URL) async throws {
        let layout = try BookLayout(url: url, title: doc.title)
        defer { layout.finish() }
        let moments = doc.sources ?? []
        let firstPhoto = moments.lazy.compactMap { $0.photo }.first
        func decode(_ id: Int) async throws -> CGImage {
            let file = try await link.call("photo", ["id": id], as: FileReply.self)
            guard let data = Data(base64Encoded: file.base64) else { throw AxuError("读取照片失败。") }
            return try await Task.detached { try bookPhoto(data) }.value
        }
        var cover: CGImage?
        if let firstPhoto { cover = try await decode(firstPhoto) }
        layout.cover(doc, moments, hero: cover)
        if let body = doc.body, !body.isEmpty {
            // The literal local recap repeats the first four entries. Those
            // already appear in full below. Keep edited introductions intact.
            let intro =
                "这段时间里，留下了 \(moments.count) 个片段，\(moments.filter{$0.photo != nil}.count) 张照片。\n\n"
                + moments.prefix(4).map { "「" + String($0.body.prefix(120)) + "」" }.joined(separator: "\n\n")
            if body != intro || moments.isEmpty {
                try layout.preface(body.replacingOccurrences(of: "^> ", with: "", options: .regularExpression))
            }
        }
        for m in moments {
            try Task.checkCancellation()
            var picture: CGImage?
            if let id = m.photo {
                if let hero = cover, id == firstPhoto {
                    picture = hero
                    cover = nil
                } else {
                    picture = try await decode(id)
                }
            }
            try layout.entry(m, picture: picture)
            await Task.yield()
        }
    }
}
