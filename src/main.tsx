import { createRoot } from 'react-dom/client'
import { AppShell } from './shell/AppShell'
import { Icon } from './shell/Controls'
import { TradingWorkspace } from './trading/TradingWorkspace'
import { TradingAuthentication } from './trading/Authentication'
import './style.css'

const modules = [
  {
    id: 'trading',
    persistent: true,
    title: '주식 거래',
    icon: <Icon name="chart" size={16} />,
    View: TradingWorkspace,
  },
]

createRoot(document.getElementById('root')!).render(
  <TradingAuthentication>
    <AppShell modules={modules} />
  </TradingAuthentication>,
)
