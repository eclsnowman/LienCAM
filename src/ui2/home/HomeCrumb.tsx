// Proximity rule (11-03): a home names where it sits as a breadcrumb at the LEFT of its title,
// "Main Home > Control home", in the order the homes nest. Main Home is the crumb's first step and
// opens it; nothing about it is pinned to the far right of a wide header.
import { Button } from '../../components/kit'
import './home.css'

export function HomeCrumb({ label, hint, testId, onPress }: { label: string; hint: string; testId: string; onPress(): void }) {
  return (
    <span className="ui2-homecrumb" data-testid={`${testId}-crumb`}>
      <Button kind="momentary" form="small" emphasis="ghost" testId={testId} label={label} hint={hint} onPress={onPress} />
      <span className="ui2-homecrumb-sep" aria-hidden="true">›</span>
    </span>
  )
}
