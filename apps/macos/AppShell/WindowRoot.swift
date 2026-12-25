import SwiftUI

private struct WindowStoreKey: FocusedValueKey {
    typealias Value = WorkspaceStore
}

extension FocusedValues {
    var workspace: WorkspaceStore? {
        get { self[WindowStoreKey.self] }
        set { self[WindowStoreKey.self] = newValue }
    }
}

struct WorkspaceCommands: Commands {
    @FocusedValue(\.workspace) private var store
    var body: some Commands {
        CommandGroup(replacing: .appInfo) {
            Button(Brand.about) { store?.showsAbout = true }.disabled(store == nil)
        }
        CommandGroup(after: .newItem) {
            Button("새 작업 공간") { store?.add() }.keyboardShortcut("t").disabled(store == nil)
            Button("작업 공간 닫기") {
                if let store { store.close(store.selectedID) }
            }.keyboardShortcut("w").disabled(store == nil)
        }
    }
}

struct WindowRoot: View {
    @StateObject private var store: WorkspaceStore
    @Binding private var displayMode: DisplayMode

    init(store: @autoclosure @escaping () -> WorkspaceStore, displayMode: Binding<DisplayMode>) {
        _displayMode = displayMode
        _store = StateObject(wrappedValue: store())
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 14) {
                Button { store.showsAbout = true } label: { Wordmark(size: 19) }
                    .accessibilityLabel(Brand.about)
                tabStrip
                DisplayModeButton(selection: $displayMode)
                Button("새 탭", systemImage: "plus") { store.add() }
                    .labelStyle(.iconOnly).font(.title3).help("새 작업 공간 (⌘T)")
            }
            .buttonStyle(.plain).padding(.leading, 84).padding(.trailing, 18)
            .frame(height: 54).background(Brand.header)
            Divider()
            if let content = store.current.content {
                content.view.id(store.selectedID)
            } else {
                chooser
            }
        }
        // 창의 제목 표시줄이 콘텐츠 최소 높이에 추가된다.
        .frame(minWidth: 900, minHeight: 580)
        .tint(Brand.accent)
        .foregroundStyle(Brand.ink)
        .background(Brand.surface)
        .ignoresSafeArea(.container, edges: .top)
        .focusedSceneValue(\.workspace, store)
        .sheet(isPresented: $store.showsAbout) { AboutView() }
    }

    private var tabStrip: some View {
        GeometryReader { geo in
            let width = max(160, (geo.size.width + 6) / CGFloat(store.tabs.count) - 6)
            ScrollViewReader { reader in
                ScrollView(.horizontal) {
                    HStack(spacing: 6) {
                        ForEach(store.tabs) { tab in
                            let active = tab.id == store.selectedID
                            HStack(spacing: 2) {
                                Button { store.select(tab.id) } label: {
                                    Label(tab.title, systemImage: tab.icon)
                                        .fontWeight(.semibold)
                                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                                        .contentShape(Rectangle())
                                }
                                .accessibilityLabel("작업 공간 \(tab.title)")
                                .accessibilityAddTraits(active ? .isSelected : [])
                                Button { store.close(tab.id) } label: {
                                    Image(systemName: "xmark").font(.caption.bold())
                                        .frame(width: 26, height: 26).contentShape(Rectangle())
                                }
                                .accessibilityLabel("\(tab.title) 닫기").help("탭 닫기")
                            }
                            .padding(.horizontal, 4).frame(width: width, height: 36)
                            .foregroundStyle(active ? Brand.accent : Brand.muted)
                            .background(active ? Brand.tab : .clear,
                                        in: RoundedRectangle(cornerRadius: 8))
                            .id(tab.id)
                        }
                    }
                }
                .scrollIndicators(.hidden)
                .onChange(of: store.selectedID) { _, id in reader.scrollTo(id) }
            }
        }.frame(height: 36)
    }

    private var chooser: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("새 작업 공간").font(.title2.bold())
            ForEach(store.modules) { module in
                Button { store.choose(module.id) } label: {
                    HStack {
                        Label(module.title, systemImage: module.icon)
                        Spacer()
                        Image(systemName: "chevron.right").foregroundStyle(Brand.muted)
                    }.padding(12).frame(width: 330)
                }.font(.headline)
            }
        }.frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}
