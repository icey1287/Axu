import SwiftUI

struct ContextForm: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(ContextLevel.allCases) { level in
                let selected = level == state.level
                Button {
                    var values = state.space.params
                    values["level"] = level.rawValue
                    ws.change("context", values, note: "接下来的问答使用「\(level.name)」", close: true)
                } label: {
                    HStack(alignment: .top, spacing: 13) {
                        Image(systemName: level.icon).font(.system(size: 16)).frame(width: 22, height: 22)
                            .foregroundStyle(selected ? Color.burnt : Color.hint)
                        VStack(alignment: .leading, spacing: 6) {
                            Text(level.name).font(.system(size: 14, weight: .medium))
                            Text(level.detail).captioned().multilineTextAlignment(.leading).fixedSize(
                                horizontal: false, vertical: true)
                        }.frame(maxWidth: .infinity, alignment: .leading)
                        Image(systemName: selected ? "checkmark.circle.fill" : "circle")
                            .foregroundStyle(selected ? Color.burnt : .edge).font(.system(size: 16))
                    }.padding(15).surface(selected ? Color.cardTints[3] : .white, radius: 13)
                }.buttonStyle(Lift())
            }
            Text("文字仍会发给所选模型并保存在本机。选「仅本条」时，直接输入的文字只用于问答。插件和桌面任务可用输入框里的菜单选择。")
                .captioned().fixedSize(horizontal: false, vertical: true)
            Quiet("这次提问不带上下文", "arrow.up.right", tint: .burnt) {
                ws.present(nil)
                if !ws.draft.text.hasPrefix("单独问一下，") {
                    ws.draft.text = "单独问一下，" + ws.draft.text
                }
                ws.draft.mode = .auto
                ws.focusToken += 1
            }
        }
    }
}

struct ResponseSources: View {
    @EnvironmentObject private var ws: Workspace
    let state: Snapshot
    let meta: Metadata
    var body: some View {
        let ids = meta.context ?? []
        let docs = meta.documents ?? []
        let level = meta.level ?? .space
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Pill(level.name, .burnt)
                Text("\(meta.historyCount ?? 0) 条历史消息  ·  \(ids.count) 条记忆  ·  \(docs.count) 篇文档").captioned()
            }
            if let used = meta.historyIds, !used.isEmpty {
                let questions = state.history.filter { used.contains($0.id) && $0.role == "user" }
                if !questions.isEmpty {
                    DisclosureGroup("参考过的问题") {
                        ForEach(questions) { question in
                            Text(question.body).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                }
            }
            if ids.isEmpty && docs.isEmpty {
                Text(level == .single ? "本次没有提供历史、记忆、文档或工作区名称。" : "本次没有提供记忆和文档。").captioned().padding(.vertical, 5)
            }
            ForEach(state.memories.filter { ids.contains($0.id) }) { m in
                Button {
                    ws.present(.memory(m, m.category, false))
                } label: {
                    HStack {
                        Pill(m.category.label, .leaf)
                        Text(m.body).lineLimit(3).multilineTextAlignment(.leading)
                        Spacer()
                    }.padding(8)
                }.buttonStyle(Hover())
            }
            ForEach(state.docs.filter { docs.contains($0.id) }) { d in
                Quiet(d.title, "doc.text", tint: .dusk) { ws.present(.reader(d.id)) }
            }
            Rule()
            Quiet("调整这段对话的上下文", "slider.horizontal.3") { ws.present(.level) }
        }
    }
}
