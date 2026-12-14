import AppKit
import SwiftUI

struct RootView: View {
    @EnvironmentObject private var ws: Workspace
    var body: some View {
        ZStack {
            Color.paper
            if let state = ws.snapshot {
                HStack(spacing: 0) {
                    if !ws.collapsed {
                        Sidebar(state: state).frame(width: 208)
                        Color.edge.frame(width: 1)
                    }
                    VStack(spacing: 0) {
                        Header(state: state)
                        pages(state)
                            .id(ws.page.rawValue + state.space.key)
                            .frame(maxWidth: .infinity, maxHeight: .infinity)
                    }
                }
                .disabled(ws.panel != nil || !ws.failure.isEmpty)
                .allowsHitTesting(ws.panel == nil)
                if let panel = ws.panel {
                    Overlay(panel: panel, state: state)
                        .id(ws.panelID)
                }
            }
            if ws.snapshot == nil || !ws.failure.isEmpty {
                Color.paper
                VStack(spacing: 16) {
                    Mascot(size: 60)
                    Text(ws.failure.isEmpty ? "正在唤醒阿序…" : ws.failure).foregroundStyle(Color.hint)
                    if !ws.failure.isEmpty {
                        Push("重试", icon: "arrow.clockwise", primary: true) {
                            ws.link.start()
                            ws.refresh()
                        }
                    }
                }
            }
            if !ws.notice.isEmpty {
                VStack {
                    Spacer()
                    Button {
                        ws.notice = ""
                    } label: {
                        HStack(spacing: 14) {
                            Text(ws.notice).font(.system(size: 13)).lineSpacing(4).lineLimit(5).fixedSize(
                                horizontal: false, vertical: true)
                            Image(systemName: "xmark").font(.system(size: 10)).opacity(0.65)
                        }.foregroundStyle(.white)
                            .padding(.vertical, 12).padding(.horizontal, 17).background(
                                Color.ink.opacity(0.96), in: RoundedRectangle(cornerRadius: 12))
                    }.buttonStyle(.plain).frame(maxWidth: 510).padding(.bottom, 26)
                }
            }
        }
        .frame(minWidth: 850, minHeight: 600)
        .ignoresSafeArea()
        .font(.system(size: 14))
        .tint(Color.ember)
        .foregroundStyle(Color.ink)
        .preferredColorScheme(.light)
        .environment(\.locale, Locale(identifier: "zh_CN"))
        .onExitCommand { if ws.panel != nil { ws.present(nil) } }
    }
    @ViewBuilder func pages(_ state: Snapshot) -> some View {
        switch ws.page {
        case .chat: Conversation(state: state)
        case .memory: MemoryPage(state: state)
        case .works: WorksPage(state: state)
        case .plugins: PluginsPage(state: state)
        case .automation: AutomationPage(state: state)
        case .tasks: JobsPage(state: state)
        }
    }
}

private struct Sidebar: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 7) {
                Button {
                    ws.go(.chat)
                } label: {
                    HStack(alignment: .center, spacing: 7) {
                        Mascot(size: 31)
                        Text("阿序").font(.system(size: 19.5, weight: .semibold))
                        Text("Axu").font(.custom("Georgia", size: 15)).foregroundStyle(Color.hint).padding(.top, 5)
                    }
                }.buttonStyle(.plain)
                Spacer()
                DotButton("sidebar.leading", "收起侧边栏") { ws.collapsed = true }
            }.padding(.leading, 8).padding(.trailing, 2).padding(.top, 40).padding(.bottom, 22)
            Button {
                ws.focus(state.space.id, fresh: true)
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "square.and.pencil").font(.system(size: 14))
                    Text("新对话").font(.system(size: 13.5, weight: .medium))
                    Spacer()
                    Text("⌘ N").font(.system(size: 11)).foregroundStyle(Color.faint)
                }.padding(.horizontal, 13).frame(height: 36).surface(.white, radius: 10)
            }.buttonStyle(Lift()).padding(.bottom, 9)
            navigation("搜索", icon: "magnifyingglass", shortcut: "⌘ K") { ws.present(.search) }
            ForEach(SectionID.allCases) { section in
                let count = section == .tasks ? state.jobs.filter { $0.status == "pending" }.count : 0
                navigation(section.rawValue, icon: section.icon, active: ws.page == section, count: count) {
                    ws.go(section)
                }
            }
            Rule().padding(.top, 16).padding(.bottom, 10)
            HStack {
                Text("工作区").font(.system(size: 12)).foregroundStyle(Color.hint)
                Spacer()
                DotButton("plus", "新建工作区", size: 13) { ws.present(.space) }
            }.padding(.leading, 12).padding(.trailing, 4).padding(.bottom, 3)
            ScrollView(.vertical) {
                LazyVStack(alignment: .leading, spacing: 2) {
                    ForEach(state.spaces) { s in
                        Button {
                            ws.focus(s.id)
                        } label: {
                            HStack(spacing: 10) {
                                SpaceMark(space: s)
                                Text(s.name).lineLimit(1).font(
                                    .system(size: 13.5, weight: state.space.id == s.id ? .medium : .regular)
                                ).foregroundStyle(state.space.id == s.id ? Color.ink : Color(hex: 0x585a52))
                                Spacer()
                                if state.space.id == s.id { Circle().fill(Color.ember).frame(width: 6, height: 6) }
                            }.padding(.leading, 9).padding(.trailing, 14).frame(height: 37)
                        }.buttonStyle(Hover())
                    }
                }
            }.scrollIndicators(.hidden)
            Spacer(minLength: 8)
            Rule().padding(.bottom, 9)
            Button {
                ws.present(.settings)
            } label: {
                HStack(spacing: 10) {
                    Circle().fill(Color(hex: 0x659679)).frame(width: 7, height: 7)
                        .background(Circle().fill(Color.leaf.opacity(0.09)).frame(width: 15, height: 15))
                    Text("本机运行中").font(.system(size: 12.5))
                    Spacer()
                    Image(systemName: "slider.horizontal.3").font(.system(size: 14))
                }.frame(height: 35).padding(.horizontal, 12).foregroundStyle(Color(hex: 0x62665d))
            }.buttonStyle(Hover()).help("设置  ⌘ ,")
        }.padding(.horizontal, 13).padding(.bottom, 14).background(Color.side)
    }

    func navigation(
        _ title: String, icon: String, active: Bool = false, shortcut: String? = nil, count: Int = 0,
        action: @escaping () -> Void
    ) -> some View {
        Button(action: action) {
            HStack(spacing: 11) {
                Image(systemName: icon).font(.system(size: 14.5)).foregroundStyle(
                    active ? Color.burnt : Color(hex: 0x74776e)
                ).frame(width: 18)
                Text(title).font(.system(size: 13.5, weight: active ? .medium : .regular)).foregroundStyle(
                    active ? Color.burnt : Color(hex: 0x50534c))
                Spacer()
                if let shortcut { Text(shortcut).font(.system(size: 11)).foregroundStyle(Color.faint) }
                if count > 0 {
                    Text("\(count)").font(.system(size: 10, weight: .medium)).foregroundStyle(.white).padding(
                        .horizontal, 6
                    ).padding(.vertical, 3).background(Color.ember, in: Capsule())
                }
            }
            .padding(.horizontal, 12).frame(height: 36).background(
                active ? Color(hex: 0xf8e6d5) : .clear, in: RoundedRectangle(cornerRadius: 9))
        }.buttonStyle(Hover()).padding(.bottom, 2)
    }
}
struct SpacePicker: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    var body: some View {
        Menu {
            ForEach(state.spaces) { s in
                Button {
                    ws.focus(s.id)
                } label: {
                    Label(s.name, systemImage: s.id == state.space.id ? "checkmark" : s.icon)
                }
            }
            Divider()
            Button("新建工作区…") {
                ws.openWindow?()
                ws.present(.space)
            }
        } label: {
            HStack(spacing: 7) {
                SpaceMark(space: state.space, size: 21)
                Text(state.space.name).font(.system(size: 13, weight: .medium)).lineLimit(1).frame(
                    maxWidth: 148, alignment: .leading
                ).fixedSize(horizontal: true, vertical: false)
                Image(systemName: "chevron.down").font(.system(size: 10, weight: .medium)).foregroundStyle(
                    Color.hint)
            }.padding(.horizontal, 4).frame(height: 31)
        }.menuStyle(.borderlessButton).menuIndicator(.hidden).fixedSize().help("切换工作区")
    }
}
private struct Header: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    var body: some View {
        HStack(spacing: 10) {
            if ws.collapsed { DotButton("sidebar.leading", "展开侧边栏") { ws.collapsed = false } }
            SpacePicker(state: state).layoutPriority(1)
            Image(systemName: "chevron.right").font(.system(size: 9, weight: .medium)).foregroundStyle(
                Color.faint.opacity(0.68))
            Text(ws.page == .chat ? state.title : ws.page.rawValue).font(.system(size: 12.5)).foregroundStyle(
                Color.hint
            )
            .lineLimit(1).truncationMode(.tail).frame(maxWidth: 290, alignment: .leading)
            Spacer(minLength: 10)
            DotButton("clock.arrow.circlepath", "历史对话", size: 15) { ws.present(.history) }
            Color.edge.frame(width: 1, height: 16)
            Button {
                ws.present(.wechat)
            } label: {
                HStack(spacing: 6) {
                    Image(systemName: "bubble.left.and.bubble.right.fill").font(.system(size: 14)).foregroundStyle(
                        Color(hex: 0x3caf69))
                    Text(state.weixin.label).font(.system(size: 12.5, weight: .medium))
                    if state.weixin.pending > 0 {
                        Text("\(state.weixin.pending)").font(.caption2).foregroundStyle(Color.burnt)
                    }
                }.padding(.horizontal, 13).frame(height: 31)
                    .background(.white.opacity(0.78), in: Capsule()).overlay(Capsule().stroke(Color.edge))
            }.buttonStyle(Lift()).fixedSize()
        }.padding(.leading, ws.collapsed ? 80 : 22).padding(.trailing, 26).frame(height: 60)
    }
}
struct Home: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    private let cards = [("记录旅途", "保存照片和见闻"), ("关注更新", "订阅网页和插件"), ("交给 Codex", "在桌面上开发"), ("音频转谱", "生成钢琴 MIDI")]
    private var greeting: String {
        let h = Calendar.current.component(.hour, from: Date())
        let word = h < 5 ? "夜深了" : h < 11 ? "早上好" : h < 14 ? "中午好" : h < 18 ? "下午好" : "晚上好"
        return word + "，" + (state.system.name.isEmpty ? "我是阿序" : state.system.name)
    }
    private var subtitle: String {
        switch state.space.type {
        case "travel": return "今天去了哪里？把沿途的故事留在这里。"
        case "code": return "从一个想法开始，让桌面上的伙伴一起动手。"
        default: return "有什么想记下的，或者想一起做的？"
        }
    }
    var body: some View {
        GeometryReader { geo in
            let width = max(540, min(geo.size.width - 76, 888))
            let compact = geo.size.height < 620
            let artHeight = max(156, min(geo.size.height * 0.34, width * 0.303))
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    hero(width: width, height: artHeight)
                    Composer(state: state, large: true)
                    if !state.system.modelReady {
                        HStack(spacing: 4) {
                            Quiet("配置对话模型", "sparkles", tint: .burnt) { ws.present(.models(false)) }
                            Text("可以直接用已登录的 Agent，离线也能记事。").captioned()
                        }.padding(.top, 8)
                    }
                    HStack {
                        Text("从这里开始").font(.system(size: 15.5, weight: .semibold))
                        Spacer()
                        Quiet("使用指南", "arrow.up.right") { ws.present(.help) }
                    }.padding(.top, compact ? 19 : 29).padding(.bottom, 11)
                    HStack(spacing: 12) {
                        ForEach(0..<4, id: \.self) { i in
                            card(i, compact: compact || width < 730)
                        }
                    }
                    Button {
                        ws.present(.build(nil, ""))
                    } label: {
                        HStack(spacing: 10) {
                            Image(systemName: "puzzlepiece.extension").font(.system(size: 15)).foregroundStyle(
                                Color.burnt
                            )
                            .frame(width: 29, height: 29).background(
                                Color.wash, in: RoundedRectangle(cornerRadius: 8))
                            Text("想要新功能？").fontWeight(.medium)
                            Text("说出你的想法，让 Codex 为你写一个插件。").foregroundStyle(Color.hint)
                            Spacer()
                            Image(systemName: "arrow.right").foregroundStyle(Color.hint)
                        }.font(.system(size: 12.5)).padding(.horizontal, 16).frame(height: 54).surface(
                            .white.opacity(0.72), radius: 13)
                    }.buttonStyle(Lift()).padding(.top, 16)
                }.frame(width: width).padding(.top, max(4, (geo.size.height - 640) * 0.19)).padding(.bottom, 24)
                    .frame(maxWidth: .infinity)
            }
        }
    }
    private func hero(width: CGFloat, height: CGFloat) -> some View {
        ZStack(alignment: .leading) {
            Image(nsImage: Art.sea).resizable().interpolation(.high)
                .frame(width: width * 1.035, height: height * 1.18)
                .mask(
                    LinearGradient(
                        stops: [
                            .init(color: .clear, location: 0.2), .init(color: .black, location: 0.5),
                            .init(color: .black, location: 0.93), .init(color: .clear, location: 1),
                        ], startPoint: .leading, endPoint: .trailing)
                )
                .mask(
                    LinearGradient(
                        stops: [
                            .init(color: .clear, location: 0), .init(color: .black, location: 0.19),
                            .init(color: .black, location: 0.9), .init(color: .clear, location: 1),
                        ], startPoint: .top, endPoint: .bottom)
                )
                .blendMode(.multiply).offset(x: -width * 0.0175)
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 7) {
                    Image(systemName: "sun.max").foregroundStyle(Color.ember).font(.system(size: 14))
                    Text(Date().label("M月d日   ·   EEEE")).foregroundStyle(Color.hint).font(
                        .system(size: 13, weight: .medium))
                }.padding(.bottom, height < 190 ? 9 : 14)
                (Text(greeting) + Text("。").foregroundColor(.ember))
                    .font(.song(min(39, width * 0.044))).lineLimit(1).minimumScaleFactor(0.6)
                Text(subtitle).font(.system(size: width < 700 ? 13 : 14)).foregroundStyle(Color.hint).padding(
                    .top, 9)
            }.padding(.bottom, 18).padding(.leading, 3).frame(width: width * 0.58, alignment: .leading)
        }.frame(width: width, height: height, alignment: .leading)
    }
    private func card(_ i: Int, compact: Bool) -> some View {
        Button {
            switch i {
            case 0: ws.present(.memory(nil, .moment, true))
            case 1: ws.present(.subscription(false))
            case 2: ws.insert(mode: .codex)
            default: ws.present(.music)
            }
        } label: {
            VStack(alignment: .leading, spacing: 5) {
                HStack(alignment: .top) {
                    Spot(n: i, size: compact ? 49 : 58).padding(.leading, -3)
                    Spacer()
                    Image(systemName: "arrow.up.right").font(.system(size: 12)).foregroundStyle(Color.hint)
                }.padding(.bottom, 3)
                Text(cards[i].0).font(.system(size: 14.5, weight: .semibold)).lineLimit(1)
                Text(cards[i].1).font(.system(size: 12)).foregroundStyle(Color(hex: 0x70736a)).lineLimit(1)
                    .minimumScaleFactor(0.87)
            }.padding(.horizontal, compact ? 12 : 16).padding(.vertical, compact ? 12 : 16)
                .frame(maxWidth: .infinity, alignment: .leading).surface(.cardTints[i], radius: 15)
        }.buttonStyle(Lift())
    }
}
