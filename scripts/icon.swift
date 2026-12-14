import AppKit
import Foundation

let url = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let sun = NSImage(contentsOfFile: "art/sun.svg")!
for base in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let size = base * scale
        let rep = NSBitmapImageRep(
            bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
            hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
        let t = CGFloat(size) / 1024
        NSGraphicsContext.current!.cgContext.scaleBy(x: t, y: t)
        NSGraphicsContext.current!.imageInterpolation = .high
        let slab = NSBezierPath(
            roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 188, yRadius: 188)
        NSGraphicsContext.saveGraphicsState()
        let shadow = NSShadow()
        shadow.shadowBlurRadius = 20 * t
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.20)
        shadow.shadowOffset = NSSize(width: 0, height: -18 * t)
        shadow.set()
        NSColor.white.setFill()
        slab.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSGradient(starting: NSColor(red: 1, green: 0.96, blue: 0.87, alpha: 1), ending: .white)?.draw(
            in: slab, angle: 80)
        sun.draw(in: NSRect(x: 185, y: 185, width: 654, height: 654))
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(base)x\(base)" + (scale == 2 ? "@2x" : "") + ".png"
        try rep.representation(using: .png, properties: [:])!.write(to: url.appendingPathComponent(name))
    }
}
