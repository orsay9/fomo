import { useState } from 'react'
import { Icon } from './Controls'
import charts from '../../docs/licenses/lightweight-charts/LICENSE?raw'
import canvas from '../../docs/licenses/fancy-canvas/LICENSE?raw'
import react from '../../node_modules/react/LICENSE?raw'
import tauri from '../../node_modules/@tauri-apps/api/LICENSE-MIT?raw'

const libraries = [
  { name: 'Lightweight Charts™', license: 'Apache 2.0', text: charts },
  { name: 'fancy-canvas', license: 'MIT', text: canvas },
  { name: 'React · React DOM · Scheduler', license: 'MIT', text: react },
  { name: 'Tauri API', license: 'MIT', text: tauri },
]

export default function Licenses({ back }: { back: () => void }) {
  const [current, select] = useState(libraries[0])
  return (
    <div className="license-view">
      <div>
        {libraries.map((item) => (
          <button key={item.name} aria-pressed={current === item} onClick={() => select(item)}>
            {item.name}
            <small>{item.license}</small>
          </button>
        ))}
        <button className="license-back" onClick={back}>
          <Icon name="back" size={15} /> fomo 정보로 돌아가기
        </button>
      </div>
      <pre key={current.name} lang="en" aria-label={current.name + ' 원문'} tabIndex={0}>
        {current.text}
      </pre>
    </div>
  )
}
