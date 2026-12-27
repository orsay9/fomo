import { listenToWindowHidden } from './desktop'

// WKWebView와 macOS 창 이벤트의 순서에 관계없이 둘 다 보일 때만 재개한다.
let docked = false
const changes = new EventTarget()
export const windowHidden = () => docked || document.hidden

export function monitorWindow() {
  const stop = listenToWindowHidden((hidden) => {
    if (docked === hidden) return
    docked = hidden
    changes.dispatchEvent(new Event('change'))
  })
  return () => {
    void stop.then((unlisten) => unlisten())
  }
}

export function onWindowClose(handle: () => void) {
  const update = () => {
    if (docked) handle()
  }
  changes.addEventListener('change', update)
  return () => changes.removeEventListener('change', update)
}

export function onVisibilityChange(handle: () => void) {
  let hidden = windowHidden()
  const update = () => {
    const next = windowHidden()
    if (hidden === next) return
    hidden = next
    handle()
  }
  changes.addEventListener('change', update)
  document.addEventListener('visibilitychange', update)
  return () => {
    changes.removeEventListener('change', update)
    document.removeEventListener('visibilitychange', update)
  }
}
