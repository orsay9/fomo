import SwiftUI

/// 모듈은 탭마다 새 모델을 만들고 모델로부터 화면을 구성한다.
@MainActor
struct WorkspaceModule: Identifiable {
    let id, title, icon: String
    let make: @MainActor (UUID) -> WorkspaceContent

    init<Model: AnyObject, Content: View>(
        id: String, title: String, icon: String,
        model: @escaping @MainActor (UUID) -> Model,
        @ViewBuilder view: @escaping @MainActor (Model) -> Content
    ) {
        self.id = id
        self.title = title
        self.icon = icon
        make = { id in
            let instance = model(id)
            return WorkspaceContent(model: instance, view: AnyView(view(instance)))
        }
    }
}

struct WorkspaceContent {
    let model: AnyObject
    let view: AnyView
}

struct WorkspaceTab: Identifiable {
    let id: UUID
    var title = "새 탭"
    var icon = "square.dashed"
    var content: WorkspaceContent?
}

@MainActor
final class WorkspaceStore: ObservableObject {
    let modules: [WorkspaceModule]
    @Published private(set) var tabs: [WorkspaceTab]
    @Published private(set) var selectedID: UUID
    private var counts: [String: Int] = [:]
    @Published var showsAbout = false

    init(modules: [WorkspaceModule]) {
        precondition(Set(modules.map(\.id)).count == modules.count)
        self.modules = modules
        let first = WorkspaceTab(id: UUID())
        tabs = [first]
        selectedID = first.id
        if let initial = modules.first { choose(initial.id) }
    }

    var current: WorkspaceTab { tabs.first { $0.id == selectedID }! }

    func add() {
        let tab = WorkspaceTab(id: UUID())
        tabs.append(tab)
        selectedID = tab.id
    }

    func choose(_ moduleID: String) {
        guard let module = modules.first(where: { $0.id == moduleID }),
              let index = tabs.firstIndex(where: { $0.id == selectedID && $0.content == nil }) else { return }
        counts[moduleID, default: 0] += 1
        let count = counts[moduleID, default: 1]
        let title = module.title + (count > 1 ? " \(count)" : "")
        tabs[index] = WorkspaceTab(id: selectedID, title: title, icon: module.icon, content: module.make(selectedID))
    }

    func select(_ id: UUID) {
        if tabs.contains(where: { $0.id == id }) { selectedID = id }
    }

    func close(_ id: UUID) {
        guard let index = tabs.firstIndex(where: { $0.id == id }) else { return }
        tabs.remove(at: index)
        if tabs.isEmpty { add() }
        else if id == selectedID { selectedID = tabs[min(index, tabs.count - 1)].id }
    }
}
