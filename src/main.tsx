import { createRoot } from 'react-dom/client'
import { initialMode, snapshot } from './desktop'
import { AppShell } from './shell/AppShell'
import { Icon } from './shell/Controls'
import { Trading } from './trading/Trading'
import './style.css'

const root = createRoot(document.getElementById('root')!)

async function start() {
  try {
    const [account, mode] = await Promise.all([snapshot(), initialMode()])
    const modules = [
      {
        id: 'trading',
        title: '주식 거래',
        icon: <Icon name="stock" />,
        View: () => <Trading account={account} />,
      },
    ]
    root.render(<AppShell modules={modules} initialMode={mode} />)
  } catch {
    root.render(
      <main className="center" role="alert">
        모의 계좌를 열 수 없습니다. 앱 번들을 확인해 주세요.
      </main>,
    )
  }
}

void start()
