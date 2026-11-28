// Sim Truth #1 (PR #1287): "Adaptive Clearing Shapes" ships a mode:'explicit'
// PhysicalStock with no sceneStock.fixedStocks twin. Generate reads
// project.stocks and cuts it; the viewport only draws (and Simulate only
// carves) stocks it has a box for, so Simulate showed NO stock. The twin
// invariant (dispatchSeam.ts) says every explicit stock has a live FixedStockItem
// source; the load boundary must restore it rather than leave a stock that only
// half the program can see.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { migrateProjectData } from '../../store/migrations/projectMigrations'
import { assertFixedStockTwins } from '../../store/dispatchSeam'
import { stockWorldBounds } from '../../store/stockAssignment'

const SAMPLE = path.resolve(__dirname, '../../../Example Projects/Adaptive Clearing Shapes.camproject')

describe('load gives an explicit stock without a drawn twin its fixed-stock box', () => {
  it('Adaptive Clearing Shapes: the setup stock is drawn where Generate cuts it', () => {
    const raw = JSON.parse(readFileSync(SAMPLE, 'utf8'))
    const project = migrateProjectData(raw)
    const setupStockId = project.setups[0].wcs.stockId!
    const stock = project.stocks!.find(s => s.id === setupStockId)!
    expect(stock.mode).toBe('explicit')
    const fixed = (project.sceneStock?.fixedStocks ?? []).find(f => f.id === setupStockId)
    expect(fixed, 'fixed-stock twin for the setup stock').toBeDefined()
    const world = stockWorldBounds(stock)
    expect(fixed!.position).toEqual(world.min)
    expect(fixed!.position.x + fixed!.width).toBeCloseTo(world.max.x, 9)
    expect(fixed!.position.y + fixed!.height).toBeCloseTo(world.max.y, 9)
    expect(fixed!.position.z + fixed!.depth).toBeCloseTo(world.max.z, 9)
    expect(fixed!.name).toBe(stock.name)
    expect(() => assertFixedStockTwins(project.stocks, project.sceneStock!.fixedStocks!, 'load')).not.toThrow()
  })

  it('is idempotent and leaves a well-formed project byte-stable', () => {
    const raw = JSON.parse(readFileSync(SAMPLE, 'utf8'))
    const once = migrateProjectData(raw)
    const twice = migrateProjectData(JSON.parse(JSON.stringify(once)))
    expect(twice.sceneStock?.fixedStocks).toEqual(once.sceneStock?.fixedStocks)
    expect(twice.stocks).toEqual(once.stocks)
  })
})
