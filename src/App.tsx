import './theme/tokens.css'
import './styles/app.css'
import { Ui2Root } from './ui2/Ui2Root'

// Owner 2026-10-28 F6, WO-3463: the New UI is the only application shell.
export default function App() {
  return <Ui2Root />
}
