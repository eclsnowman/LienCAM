// Side-effect module: import it FIRST in a worker so every engine module after it evaluates with
// the same Math.sin/cos/atan2/... on every JavaScript engine (P1-42, see deterministicMath.ts).
import { installDeterministicMath } from './deterministicMath'

installDeterministicMath()
