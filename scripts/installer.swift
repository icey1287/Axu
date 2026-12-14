import AppKit
import Foundation

// Finder draws the two draggable icons and their localized labels. This
// background supplies the header and the arrow only, in points at 1x and 2x.
let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let coast = NSImage(contentsOfFile: "art/coast.webp")!
let paper = NSColor(srgbRed: 252 / 255, green: 251 / 255, blue: 248 / 255, alpha: 1)
let ink = NSColor(srgbRed: 48 / 255, green: 51 / 255, blue: 45 / 255, alpha: 1)
let ember = NSColor(srgbRed: 228 / 255, green: 123 / 255, blue: 54 / 255, alpha: 1)
for n in [1, 2] {
    let bitmap = NSBitmapImageRep(
        bitmapDataPlanes: nil, pixelsWide: n * 640, pixelsHigh: n * 390, bitsPerSample: 8,
        samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
        bytesPerRow: 0, bitsPerPixel: 0)!
    let ctx = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = ctx
    let scale = CGFloat(n)
    ctx.cgContext.scaleBy(x: scale, y: scale)
    ctx.imageInterpolation = .high
    paper.setFill()
    NSRect(x: 0, y: 0, width: 640, height: 390).fill()
    let w: CGFloat = 490
    let h = w * coast.size.height / coast.size.width
    coast.draw(in: NSRect(x: 640 - w, y: 393 - h, width: w, height: h))
    NSGradient(starting: paper, ending: paper.withAlphaComponent(0))!.draw(
        in: NSRect(x: 150, y: 389 - h, width: w, height: 44), angle: 90)
    NSGradient(starting: paper, ending: paper.withAlphaComponent(0))!.draw(
        in: NSRect(x: 150, y: 389 - h, width: 158, height: h + 1), angle: 0)
    let base = NSFont(name: "STSongti-SC-Bold", size: 29) ?? .systemFont(ofSize: 29, weight: .semibold)
    ("你好，我是阿序。" as NSString).draw(
        at: NSPoint(x: 43, y: 294), withAttributes: [.font: base, .foregroundColor: ink])
    ("将阿序拖到右侧的「应用程序」" as NSString).draw(
        at: NSPoint(x: 44, y: 261),
        withAttributes: [.font: NSFont.systemFont(ofSize: 14), .foregroundColor: ink.withAlphaComponent(0.79)])
    let arrow = NSBezierPath()
    arrow.lineWidth = 3.2
    arrow.lineCapStyle = .round
    arrow.lineJoinStyle = .round
    arrow.move(to: NSPoint(x: 290, y: 142))
    arrow.line(to: NSPoint(x: 350, y: 142))
    arrow.move(to: NSPoint(x: 337, y: 155))
    arrow.line(to: NSPoint(x: 350, y: 142))
    arrow.line(to: NSPoint(x: 337, y: 129))
    ember.setStroke()
    arrow.stroke()
    NSGraphicsContext.restoreGraphicsState()
    let name = n == 1 ? "install.png" : "install@2x.png"
    try bitmap.representation(using: .png, properties: [:])!.write(to: output.appendingPathComponent(name))
}
