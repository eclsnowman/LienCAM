// @vitest-environment jsdom
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { CNCViewport } from '../../lib/viewport/CNCViewport'
import { visibleFrame } from '../../lib/viewport/visibleFrame'
import { frameFromEdges, observeFitFrame } from '../../lib/viewport/fitFrame'

const bounds = { min: { x: -1200, y: -600, z: -200 }, max: { x: 0, y: 0, z: 0 } }
function harness(bottom = 700) {
  const root = document.createElement('div')
  root.className = 'ui2-control-floating'
  const container = document.createElement('div')
  root.appendChild(container)
  document.body.replaceChildren(root)
  Object.defineProperties(container, { clientWidth: {value:1680}, clientHeight: {value:900} })
  container.getBoundingClientRect = () => ({left:0,top:0,right:1680,bottom:900,width:1680,height:900} as DOMRect)
  const part = (className: string, rect: Partial<DOMRect>) => {
    const node = document.createElement('div'); node.className = className; root.appendChild(node)
    node.getClientRects = () => [rect] as unknown as DOMRectList
    node.getBoundingClientRect = () => rect as DOMRect
    return node
  }
  part('control-col-left',{right:300});part('control-col-right',{left:1420})
  part('control-gcode-list',{left:1180});part('ui2-control-layer-row',{bottom:50})
  part('ui2-control-preview-rail',{bottom:90})
  const centre = part('ui2-control-centre',{})
  const console = part('control-console-panel',{top:bottom});centre.appendChild(console)
  const camera = new THREE.OrthographicCamera(-200,200,100,-100,.1,10000)
  camera.up.set(0,0,1);camera.position.set(400,-300,300)
  const controls = {target:new THREE.Vector3(),enableDamping:true,update:vi.fn()}
  camera.lookAt(controls.target);camera.updateMatrixWorld(true)
  const vp = Object.create(CNCViewport.prototype) as CNCViewport
  Object.assign(vp,{camera,controls,container,frustumSize:200})
  return {vp,camera,controls,container,console}
}

describe('visible centre fit', () => {
  it.each([['expanded',700],['collapsed',820]] as const)('fits TOP and ISO inside the %s console rectangle', (_, bottom) => {
    const {vp,camera,controls} = harness(bottom)
    for (const direction of [[0,0,1000],[700,-900,600]]) {
      camera.position.copy(controls.target).add(new THREE.Vector3(...direction))
      expect(vp.fitBoundsPreservingView(bounds)).toBe(true)
      for(let i=0;i<8;i++) {
        const p=new THREE.Vector3(i&1?0:-1200,i&2?0:-600,i&4?0:-200).project(camera)
        const x=(p.x+1)*1680/2,y=(1-p.y)*900/2
        expect(x).toBeGreaterThan(300);expect(x).toBeLessThan(1180)
        expect(y).toBeGreaterThan(90);expect(y).toBeLessThan(bottom)
      }
      const centre=new THREE.Vector3(-600,-300,-100).project(camera)
      expect((centre.x+1)*1680/2).toBeCloseTo(740)
      expect(Math.abs((1-centre.y)*900/2 - (90+bottom)/2)).toBeLessThan(0.5)
    }
  })

  it('clamps degenerate and off-canvas edges', () => {
    expect(frameFromEdges(100,80,-20,150,-5,200)).toEqual({left:0,top:0,width:100,height:80,fullWidth:100,fullHeight:80})
    expect(frameFromEdges(100,80,120,20,90,10)).toEqual({left:99,top:79,width:1,height:1,fullWidth:100,fullHeight:80})
  })

  it('uses canvas-local pixels at shell scale and keeps the fitted centre through zoom', () => {
    const {vp,camera,container}=harness()
    container.getBoundingClientRect=()=>({left:10,top:20,width:3360,height:1800,right:3370,bottom:1820} as DOMRect)
    for (const node of container.parentElement!.querySelectorAll<HTMLElement>('div')) {
      if (node === container) continue
      const r = node.getBoundingClientRect()
      node.getBoundingClientRect = () => Object.fromEntries(Object.entries(r).map(([key,value]) => [key, Number(value) * 2 + (key === 'left' || key === 'right' ? 10 : 20)])) as unknown as DOMRect
    }
    vp.fitBoundsPreservingView(bounds)
    camera.zoom=2
    camera.updateProjectionMatrix()
    const p=new THREE.Vector3(-600,-300,-100).project(camera)
    expect((p.x+1)*840).toBeCloseTo(740)
    expect((1-p.y)*450).toBeCloseTo(395)
  })

  it('refits a folded console only while the last fit is untouched', () => {
    const {vp,camera,console}=harness()
    vp.fitBoundsPreservingView(bounds)
    const first= camera.top-camera.bottom
    console.getBoundingClientRect=()=>({top:820} as DOMRect)
    expect(vp.refitVisibleFrame()).toBe(true)
    expect(camera.top-camera.bottom).toBeLessThan(first)
    for(const navigate of [()=>{camera.zoom*=1.2},()=>{camera.position.x+=30},()=>{(vp as unknown as {controls:{target:THREE.Vector3}}).controls.target.y+=20}]) {
      vp.fitBoundsPreservingView(bounds);navigate()
      const before=vp.saveCameraState()
      expect(vp.refitVisibleFrame()).toBe(false)
      expect(vp.saveCameraState()).toEqual(before)
    }
  })

  it('Simulate fits above playback and toolbar, between floating side columns', () => {
    const {vp,camera,container}=harness()
    const root=container.parentElement!
    root.className='ui2-cam'
    root.dataset.floating='true'
    root.style.setProperty('--ui2-browser-inset','200px')
    root.style.setProperty('--ui2-properties-inset','300px')
    const shell=document.createElement('div');shell.className='ui2-shell';shell.dataset.workspace='simulate'
    document.body.replaceChildren(shell);shell.appendChild(root)
    const view=document.createElement('div');view.className='ui2-view';root.appendChild(view);view.appendChild(container)
    for(const [className,top] of [['sim-panel',800],['ui2-vtool',720]] as const) {
      const el=document.createElement('div');el.className=className;view.appendChild(el)
      el.getClientRects=()=>[{}] as unknown as DOMRectList
      el.getBoundingClientRect=()=>({top} as DOMRect)
    }
    expect(visibleFrame(container)).toEqual(frameFromEdges(1680,900,200,1380,0,720))
    vp.fitBoundsPreservingView(bounds)
    const centre=vp.worldToScreen(-600,-300,-100)
    expect(centre.x).toBeCloseTo(790)
    expect(centre.y).toBeCloseTo(360)
    expect(vp.getWorldPerPixel()).toBeCloseTo((camera.top-camera.bottom)/900)
  })

  it('coalesces furniture mutations without starving the pending refit', () => {
    const {container,console}=harness()
    let changed: (records: MutationRecord[]) => void = () => undefined
    const queued: FrameRequestCallback[]=[]
    const cancel=vi.fn()
    vi.stubGlobal('requestAnimationFrame',vi.fn((callback: FrameRequestCallback)=>{queued.push(callback);return queued.length}))
    vi.stubGlobal('cancelAnimationFrame',cancel)
    vi.stubGlobal('ResizeObserver',class { observe() {} unobserve() {} disconnect() {} })
    vi.stubGlobal('MutationObserver',class {
      constructor(callback: (records: MutationRecord[]) => void) { changed=callback }
      observe() {} disconnect() {}
    })
    try {
      const refit=vi.fn()
      const stop=observeFitFrame(container,()=>visibleFrame(container),refit)
      console.getBoundingClientRect=()=>({top:820} as DOMRect)
      // Owner 2026-11-17: decoration cannot schedule framing layout reads.
      const cube=document.createElement('div');cube.className='kit-viewcube';container.appendChild(cube)
      const empty=document.createDocumentFragment().childNodes
      const attributes=(target: Node): MutationRecord => ({
        type:'attributes',target,attributeName:'style',attributeNamespace:null,oldValue:null,
        addedNodes:empty,removedNodes:empty,previousSibling:null,nextSibling:null,
      })
      changed([attributes(cube)])
      expect(queued).toHaveLength(0)
      const furniture=[attributes(console)]
      changed(furniture);changed(furniture);changed(furniture)
      expect(queued).toHaveLength(1)
      expect(cancel).not.toHaveBeenCalled()
      queued[0](0)
      expect(refit).toHaveBeenCalledOnce()
      stop()
    } finally { vi.unstubAllGlobals() }
  })

  it('faces and ALL use machine bounds; PGM retains its own last fit', () => {
    const {vp,controls}=harness()
    vp.setPreviewMachineBounds(bounds)
    for (const view of ['top', 'front', 'right', 'iso', 'back', 'left', 'bottom'] as const) {
      vp.setCameraView(view)
      expect(controls.target.toArray()).toEqual([-600,-300,-100])
    }
    vp.fitBoundsPreservingView({min:{x:10,y:20,z:0},max:{x:30,y:40,z:10}})
    vp.refitVisibleFrame()
    expect(controls.target.toArray()).toEqual([20,30,5])
    vp.fitAll()
    expect(controls.target.toArray()).toEqual([-600,-300,-100])
  })
})
