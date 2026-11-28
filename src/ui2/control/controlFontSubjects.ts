/** Cache structural font-rule membership when markup changes. The former
 * universal descendant selectors repeated these ancestor walks for every
 * disabled button and listing span at Cycle Start, although membership had
 * not changed. Width/short-screen conditions remain in CSS. */
const BODY = ':is(.ui2-control-module:not([data-module="offsets"], [data-module="jog"]), .ui2-control-centre) '
  + ':not(svg, svg *, .control-uix-steprow *, .control-dro-row, .control-dro-row *, .control-dro-head, .control-dro-head *)'
const LABEL = ':is(.control-field-label, .control-offsets-head, .control-tools-head, .control-tool-glance-label, '
  + '.control-live-row, .control-transport-status, .control-progress-text, .control-run-clock):not([data-module="jog"] *) '
  + ':not(button, input, select)'
const STRUCTURAL_CLASSES = /(?:^|\s)(ui2-control-module|ui2-control-centre|control-uix-steprow|control-dro-row|control-dro-head|control-field-label|control-offsets-head|control-tools-head|control-tool-glance-label|control-live-row|control-transport-status|control-progress-text|control-run-clock)(?=\s|$)/g

export function observeControlFontSubjects(root: HTMLElement): () => void {
  const stamp = (node: Element) => {
    for (const el of [node, ...node.querySelectorAll('*')]) {
      for (const [attribute, selector] of [['data-control-body-type', BODY], ['data-control-label-type', LABEL]]) {
        const matches = el.matches(selector)
        if (el.hasAttribute(attribute) !== matches) el.toggleAttribute(attribute, matches)
      }
    }
  }
  stamp(root)
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'childList') {
        for (const node of record.addedNodes) if (node instanceof Element && root.contains(node)) stamp(node)
      } else if (record.target instanceof Element) {
        // Live cursor/highlight classes do not change either font rule's set.
        if (record.attributeName === 'class') {
          const before = record.oldValue?.match(STRUCTURAL_CLASSES)?.sort().join(' ')
          const after = record.target.getAttribute('class')?.match(STRUCTURAL_CLASSES)?.sort().join(' ')
          if (before === after) continue
        }
        stamp(record.target)
      }
    }
  })
  observer.observe(root, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['class', 'data-module'], attributeOldValue: true })
  return () => observer.disconnect()
}
