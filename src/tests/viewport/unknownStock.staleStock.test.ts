import * as THREE from 'three'
import { expect, it } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'

it('an unknown stock id cannot return a different rendered stock', () => {
  const stock = new THREE.Group()
  stock.add(new THREE.Mesh(new THREE.BoxGeometry(100, 100, 16)))
  const stockGroup = new THREE.Group()
  stockGroup.add(stock)
  const vp = Object.assign(Object.create(CNCViewport.prototype), {
    fixedStockBoxes: new Map([['project-a-stock', stock]]), stockGroup,
  }) as CNCViewport
  expect(vp.getStockBounds('project-b-stock')).toBeNull()
})
