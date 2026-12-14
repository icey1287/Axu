import AppKit
import SwiftUI

extension Color {
    init(hex: Int) {
        self.init(
            .sRGB, red: Double(hex >> 16 & 255) / 255, green: Double(hex >> 8 & 255) / 255,
            blue: Double(hex & 255) / 255, opacity: 1)
    }
    static let paper = Color(hex: 0xfcfbf8)
    static let side = Color(hex: 0xf5f4ef)
    static let ink = Color(hex: 0x30332d)
    static let hint = Color(hex: 0x787a71)
    static let faint = Color(hex: 0x92948a)
    static let edge = Color(hex: 0xe7e5dd)
    static let soft = Color(hex: 0xf3f2ec)
    static let ember = Color(hex: 0xe47b36)
    static let burnt = Color(hex: 0xa95824)
    static let leaf = Color(hex: 0x507b5d)
    static let dusk = Color(hex: 0x666b9d)
    static let clay = Color(hex: 0xb64c33)
    static let wash = Color(hex: 0xfaead9)
    static let cardTints = [
        Color(hex: 0xeef4ef), Color(hex: 0xf4f3e9), Color(hex: 0xeff1f9), Color(hex: 0xfbf0e6),
    ]
}
extension Font {
    static func song(_ size: CGFloat) -> Font {
        .custom("STSongti-SC-Bold", size: size)
    }
}
enum Art {
    static let sun = image("sun.svg")
    static let sea = image("coast.webp")
    static let tools = image("tools.webp")
    static func image(_ path: String) -> NSImage {
        let url = LocalRuntime.resources.appendingPathComponent("Art/\(path)")
        return NSImage(contentsOf: url) ?? NSImage(size: NSSize(width: 1, height: 1))
    }
}
struct Mascot: View {
    var size: CGFloat = 32
    var body: some View {
        Image(nsImage: Art.sun).resizable().interpolation(.high).frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}
struct Spot: View {
    var n: Int
    var size: CGFloat = 60
    var body: some View {
        Image(nsImage: Art.tools)
            .resizable().interpolation(.high)
            .frame(width: size * 4, height: size * 4 / 3)
            .offset(x: (1.5 - CGFloat(n)) * size)
            .frame(width: size, height: size)
            .clipped().blendMode(.multiply).accessibilityHidden(true)
    }
}
struct SpaceMark: View {
    var space: Space
    var size: CGFloat = 23
    private var tones: (Color, Color) {
        switch space.type {
        case "travel": return (Color(hex: 0xe1edeb), Color(hex: 0x427e7c))
        case "code": return (Color(hex: 0xe7e8f3), .dusk)
        default: return (Color(hex: 0xe9eddf), Color(hex: 0x697f52))
        }
    }
    var body: some View {
        Image(systemName: space.icon).font(.system(size: size * 0.57, weight: .medium)).foregroundStyle(tones.1)
            .frame(width: size, height: size).background(tones.0, in: RoundedRectangle(cornerRadius: 6))
    }
}
struct Pill: View {
    let title: String
    var tint: Color
    init(_ title: String, _ tint: Color = .hint) {
        self.title = title
        self.tint = tint
    }
    var body: some View {
        Text(title).font(.system(size: 11.5, weight: .medium)).foregroundStyle(tint)
            .padding(.horizontal, 8).padding(.vertical, 4).background(
                tint.opacity(0.095), in: RoundedRectangle(cornerRadius: 7)
            ).fixedSize()
    }
}
struct Surface: ViewModifier {
    var tint: Color = .white
    var radius: CGFloat = 15
    func body(content: Content) -> some View {
        content.background(tint, in: RoundedRectangle(cornerRadius: radius))
            .overlay(RoundedRectangle(cornerRadius: radius).stroke(Color.edge, lineWidth: 1))
    }
}
extension View {
    func surface(_ color: Color = .white, radius: CGFloat = 15) -> some View {
        modifier(Surface(tint: color, radius: radius))
    }
    func fieldSurface() -> some View { padding(10).surface(.paper, radius: 10) }
    func captioned(_ color: Color = .hint) -> some View {
        font(.system(size: 12.5)).foregroundStyle(color).lineSpacing(4)
    }
}
struct Hover: ButtonStyle {
    var fill: Color = Color.black.opacity(0.046)
    var shape: CGFloat = 9
    func makeBody(configuration: Configuration) -> some View {
        HoverBody(config: configuration, fill: fill, radius: shape)
    }
    struct HoverBody: View {
        let config: Configuration
        let fill: Color
        let radius: CGFloat
        @State private var over = false
        var body: some View {
            config.label.contentShape(Rectangle())
                .background(over ? fill : .clear, in: RoundedRectangle(cornerRadius: radius))
                .opacity(config.isPressed ? 0.69 : 1)
                .onHover { over = $0 }
        }
    }
}
struct Lift: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View { FloatingLabel(config: configuration) }
    struct FloatingLabel: View {
        let config: Configuration
        @State private var over = false
        var body: some View {
            config.label.contentShape(Rectangle()).shadow(color: .black.opacity(over ? 0.060 : 0), radius: 7, y: 4)
                .offset(y: over && !config.isPressed ? -2 : 0)
                .animation(.easeInOut(duration: 0.14), value: over)
                .onHover { over = $0 }
        }
    }
}
struct DotButton: View {
    let icon, title: String
    let size: CGFloat
    let fn: () -> Void
    init(_ icon: String, _ label: String, size: CGFloat = 14, _ fn: @escaping () -> Void) {
        self.icon = icon
        title = label
        self.size = size
        self.fn = fn
    }
    var body: some View {
        Button(action: fn) {
            Image(systemName: icon).font(.system(size: size, weight: .regular)).frame(width: 29, height: 29)
                .foregroundStyle(Color.hint)
        }
        .buttonStyle(Hover()).help(title).accessibilityLabel(title)
    }
}
struct Push: View {
    let text: String
    var icon: String?
    var primary: Bool
    var small: Bool
    let fn: () -> Void
    @Environment(\.isEnabled) private var enabled
    init(
        _ text: String, icon: String? = nil, primary: Bool = false, small: Bool = false, _ fn: @escaping () -> Void
    ) {
        self.text = text
        self.icon = icon
        self.primary = primary
        self.small = small
        self.fn = fn
    }
    var body: some View {
        Button(action: fn) {
            HStack(spacing: 6) {
                if let icon { Image(systemName: icon) }
                Text(text).lineLimit(1)
            }.font(.system(size: small ? 12 : 13, weight: .medium))
                .foregroundStyle(primary ? .white : Color.ink)
                .padding(.horizontal, small ? 11 : 14).frame(height: small ? 30 : 35)
                .background(primary ? Color.ink : .white, in: RoundedRectangle(cornerRadius: 9))
                .overlay(RoundedRectangle(cornerRadius: 9).stroke(primary ? Color.ink : Color(hex: 0xdeddd5)))
        }.buttonStyle(Lift()).fixedSize().opacity(enabled ? 1 : 0.45)
    }
}
struct Quiet: View {
    let text: String
    var icon: String?
    var tint: Color
    let action: () -> Void
    init(_ text: String, _ icon: String? = nil, tint: Color = .hint, _ action: @escaping () -> Void) {
        self.text = text
        self.icon = icon
        self.tint = tint
        self.action = action
    }
    var body: some View {
        Button(action: action) {
            HStack(spacing: 5) {
                if let icon { Image(systemName: icon) }
                Text(text)
            }
            .font(.system(size: 12.5, weight: .medium)).foregroundStyle(tint)
            .padding(.horizontal, 6).frame(minHeight: 26)
        }.buttonStyle(Hover())
    }
}
struct Rule: View { var body: some View { Color.edge.frame(height: 1) } }
struct EmptyState<Actions: View>: View {
    let title, detail: String
    var art: Int?
    var symbol: String
    @ViewBuilder let actions: Actions
    init(
        _ title: String, _ detail: String, art: Int? = nil, symbol: String = "doc.text",
        @ViewBuilder actions: () -> Actions
    ) {
        self.title = title
        self.detail = detail
        self.art = art
        self.symbol = symbol
        self.actions = actions()
    }
    var body: some View {
        VStack(spacing: 13) {
            if let art {
                Spot(n: art, size: 91)
            } else {
                Image(systemName: symbol).font(.system(size: 25)).frame(width: 58, height: 58).background(
                    Color.wash, in: RoundedRectangle(cornerRadius: 18)
                ).foregroundStyle(Color.burnt)
            }
            Text(title).font(.system(size: 18, weight: .semibold))
            Text(detail).captioned().multilineTextAlignment(.center).frame(maxWidth: 310).fixedSize(
                horizontal: false, vertical: true)
            HStack(spacing: 10) { actions }.padding(.top, 4)
        }.padding(.vertical, 58).frame(maxWidth: .infinity)
    }
}
struct LocalPhoto: View {
    @EnvironmentObject private var ws: Workspace
    let id: Int
    var crop = false
    @State private var img: NSImage?
    @State private var missing = false
    var body: some View {
        Group {
            if let img {
                Image(nsImage: img).resizable().aspectRatio(contentMode: crop ? .fill : .fit)
            } else if missing {
                Image(systemName: "photo").foregroundStyle(Color.faint)
            } else {
                ProgressView().controlSize(.small)
            }
        }.task(id: id) {
            do { img = try await ws.loadPhoto(id) } catch { missing = true }
        }
    }
}
struct MarkdownText: View {
    let text: String
    var size: CGFloat = 14.5
    init(_ text: String, size: CGFloat = 14.5) {
        self.text = text
        self.size = size
    }
    private var lines: [String] { text.components(separatedBy: "\n") }
    private func inline(_ line: String) -> AttributedString {
        var value =
            (try? AttributedString(
                markdown: line, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)))
            ?? AttributedString(line)
        for run in value.runs {
            if let link = run.link, !["http", "https"].contains(link.scheme?.lowercased() ?? "") {
                value[run.range].link = nil
            }
        }
        return value
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(Array(lines.enumerated()), id: \.offset) { index, line in
                if line.isEmpty {
                    Color.clear.frame(height: 5)
                } else if line.hasPrefix("#") {
                    let title = line.drop(while: { $0 == "#" }).trimmingCharacters(in: .whitespaces)
                    Text(inline(title)).font(
                        .system(size: size + (line.hasPrefix("# ") ? 6 : 2), weight: .semibold)
                    ).padding(.top, index == 0 ? 0 : 9).padding(.bottom, 3)
                } else if line.hasPrefix("> ") {
                    Text(inline(String(line.dropFirst(2)))).foregroundStyle(Color.hint).padding(.leading, 12)
                        .overlay(alignment: .leading) { Color.ember.opacity(0.6).frame(width: 2) }
                } else if line.hasPrefix("- ") {
                    HStack(alignment: .firstTextBaseline, spacing: 9) {
                        Text("•").foregroundStyle(Color.ember)
                        Text(inline(String(line.dropFirst(2))))
                    }
                } else if line.hasPrefix("~~~") || line.hasPrefix("```") {
                    Rule().padding(.vertical, 4)
                } else {
                    Text(inline(line))
                }
            }
        }.frame(maxWidth: .infinity, alignment: .leading)
            .font(.system(size: size)).lineSpacing(6).fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled).tint(Color.burnt)
    }
}
