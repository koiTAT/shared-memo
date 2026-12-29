import WidgetKit
import SwiftUI

private struct SharedMemoWidgetEntry: TimelineEntry {
    let date: Date
}

private struct SharedMemoWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> SharedMemoWidgetEntry {
        SharedMemoWidgetEntry(date: Date())
    }

    func getSnapshot(in context: Context, completion: @escaping (SharedMemoWidgetEntry) -> Void) {
        completion(SharedMemoWidgetEntry(date: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<SharedMemoWidgetEntry>) -> Void) {
        completion(Timeline(entries: [SharedMemoWidgetEntry(date: Date())], policy: .never))
    }
}

private struct SharedMemoWidgetEntryView: View {
    let entry: SharedMemoWidgetEntry

    var body: some View {
        ZStack(alignment: .topLeading) {
            Color.accentColor.opacity(0.14)
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Image(systemName: "note.text")
                        .foregroundStyle(Color.accentColor)
                    Text("共享备忘录")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                Text("快速新增")
                    .font(.title3.weight(.bold))
                Text("点按打开新增记录，自动带入当前备忘录")
                    .font(.caption2)
                    .foregroundStyle(.secondary)
                    .lineLimit(2)
            }
            .padding(14)
        }
        .widgetURL(URL(string: "sharedmemo://add"))
        .containerBackground(for: .widget) {
            Color(.secondarySystemGroupedBackground)
        }
    }
}

private struct SharedMemoWidget: Widget {
    let kind = "SharedMemoQuickAddWidget"

    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: SharedMemoWidgetProvider()) { entry in
            SharedMemoWidgetEntryView(entry: entry)
        }
        .configurationDisplayName("共享备忘录")
        .description("点按快速打开共享备忘录，新增一条记录。")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@main
struct SharedMemoWidgetBundle: WidgetBundle {
    var body: some Widget {
        SharedMemoWidget()
    }
}
