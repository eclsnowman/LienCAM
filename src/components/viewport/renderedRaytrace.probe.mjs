// Isolated R6 acceptance probe. Uses the round-1 lab's pinned dependencies and
// production-imported tray data; never changes the app backend or dependencies.
// --lab <lab-directory> --out <json-file>; no additional pictures are written.
import { chromium } from 'playwright'
import http from 'node:http'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'

const arg = (n, fallback) => { const i = process.argv.indexOf(n); return i < 0 ? fallback : process.argv[i + 1] }
const root = path.resolve(arg('--lab', path.join(process.env.TEMP, 'render-mode-evidence/lab')))
const { buildSync } = createRequire(import.meta.url)('esbuild')
// The static lab server bundles the production table for its browser probe.
const finishPatternsModule = buildSync({ stdin: {
  resolveDir: path.resolve(import.meta.dirname, '../../lib/viewport'),
  contents: "export { FINISH_PATTERNS, FINISH_FAMILIES } from './renderedMaterials.ts'",
}, bundle: true, format: 'esm', write: false }).outputFiles[0].contents
// setSceneAsync delegates only BVH construction. Its static-geometry merge is
// synchronous, so prepare that in a separate worker as well, using copied input
// arrays. The raster mesh remains available throughout both worker jobs.
const preparationWorker = buildSync({ stdin: { resolveDir: root, contents: `
  import { BufferGeometry, BufferAttribute, Mesh, MeshStandardMaterial } from 'three'
  import { PathTracingSceneGenerator } from './node_modules/three-gpu-pathtracer/src/core/PathTracingSceneGenerator.js'
  self.onmessage = ({data}) => {
    const geometry = new BufferGeometry()
    for (const [name,a] of Object.entries(data.attributes)) geometry.setAttribute(name,new BufferAttribute(a.array,a.itemSize,a.normalized))
    if (data.index) geometry.setIndex(new BufferAttribute(data.index,1))
    const mesh = new Mesh(geometry,new MeshStandardMaterial())
    mesh.matrix.fromArray(data.matrix); mesh.matrixAutoUpdate=false; mesh.updateMatrixWorld(true)
    const generator = new PathTracingSceneGenerator(mesh); generator.generateBVH=false
    const result=generator.generate(), attributes={}, transfers=[]
    for(const [name,a] of Object.entries(result.geometry.attributes)) { attributes[name]={array:a.array,itemSize:a.itemSize,normalized:a.normalized}; transfers.push(a.array.buffer) }
    const index=result.geometry.index?.array; if(index) transfers.push(index.buffer)
    self.postMessage({attributes,index},[...new Set(transfers)])
  }
` }, bundle: true, format: 'esm', write: false }).outputFiles[0].contents
const probe = `
  async ptRound2() {
    const { WebGLPathTracer, GradientEquirectTexture } = await import('three-gpu-pathtracer')
    const { GenerateMeshBVHWorker } = await import('three-mesh-bvh/workers')
    const worker = new GenerateMeshBVHWorker()
    const gaps = []; let last = performance.now(), running = true
    const loop = () => { if (!running) return; const now = performance.now(); gaps.push([now, now-last]); last=now; requestAnimationFrame(loop) }
    requestAnimationFrame(loop)
    const gap = (a,b) => Math.max(0,...gaps.filter(([t]) => t>a && t<=b+35).map(([,g])=>g))
    const measure = async fn => { await raf(); const a=performance.now(); const result=await fn(); const b=performance.now(); await raf(); await raf(); return {ms:b-a, longestFrameGapMs:gap(a,b), result} }
    const bvhOnly = await measure(async () => {
      const copy = part.geometry.clone()
      const bvh = await worker.generate(copy, {strategy:2, maxLeafTris:1, indirect:true})
      const count = bvh.geometry.attributes.position.count
      copy.dispose(); return {vertices:count}
    })
    console.log('BVH worker', JSON.stringify(bvhOnly))
    const pt = new WebGLPathTracer(renderer)
    pt.setBVHWorker(worker); pt.tiles.set(8,8); pt.minSamples=0; pt.renderDelay=0
    pt.dynamicLowRes=false; pt.fadeDuration=0; pt.textureSize.set(256,256)
    const phases = {}
    for (const [object,name] of [[pt,'updateMaterials'],[pt,'updateEnvironment'],[pt,'updateLights']]) {
      const original = object[name]
      object[name] = function(...args) { const a=performance.now(); const result=original.apply(this,args); phases[name]=(phases[name]??0)+performance.now()-a; return result }
    }
    const env = new GradientEquirectTexture(64); env.topColor.set(0xffffff); env.bottomColor.set(0x666666); env.update()
    const { FINISH_PATTERNS, FINISH_FAMILIES } = await import('/finish-patterns.js')
    const machined = FINISH_PATTERNS.machined
    scene.environment=env; edges.visible=false; part.material=metalMat
    finishU.uFamily.value=FINISH_FAMILIES.indexOf(machined.family)
    finishU.uWave.value=machined.wave==='noise'?1:0
    finishU.uPitch.value=machined.pitch; finishU.uTilt.value=machined.tilt; finishU.uRough.value=machined.rough
    const prepWorker = new Worker('/prep-worker.js',{type:'module'})
    const preparation = await measure(async () => {
      part.updateMatrixWorld(true)
      const attributes={},transfers=[]
      for(const [name,a] of Object.entries(part.geometry.attributes)) {
        // Only these attributes participate in the pinned tracer's merge.
        if (!['position','normal','tangent','color','uv','uv2'].includes(name)) continue
        const array=a.array.slice(); attributes[name]={array,itemSize:a.itemSize,normalized:a.normalized}; transfers.push(array.buffer)
      }
      const index=part.geometry.index?.array.slice(); if(index) transfers.push(index.buffer)
      const merged = await new Promise((resolve,reject) => {
        prepWorker.onmessage=e=>resolve(e.data); prepWorker.onerror=e=>reject(new Error(e.message))
        prepWorker.postMessage({attributes,index,matrix:part.matrixWorld.elements},transfers)
      })
      const geometry=new THREE.BufferGeometry()
      for(const [name,a] of Object.entries(merged.attributes)) geometry.setAttribute(name,new THREE.BufferAttribute(a.array,a.itemSize,a.normalized))
      if(merged.index) geometry.setIndex(new THREE.BufferAttribute(merged.index,1))
      const bvh=await worker.generate(geometry,{strategy:2,maxLeafTris:1,indirect:true})
      // The pinned _updateFromResults does these consecutively. Yield between
      // CPU texture packing/uploads too, rather than calling an async API that
      // still performs all the post-worker work in one uninterrupted task.
      const upload = async (name,fn) => { await raf(); const a=performance.now(); fn(); phases[name]=performance.now()-a }
      const m=pt._pathTracer.material
      await upload('bvhTexture',()=>m.bvh.updateFrom(bvh))
      await upload('attributesTexture',()=>m.attributesArray.updateFrom(geometry.attributes.normal,geometry.attributes.tangent,geometry.attributes.uv,geometry.attributes.color))
      await upload('materialIndexTexture',()=>m.materialIndexAttribute.updateFrom(geometry.attributes.materialIndex))
      pt._materials=[metalMat]; pt._previousScene=scene; pt.scene=scene; pt.camera=camera
      await upload('camera',()=>pt.updateCamera())
      await upload('materials',()=>pt.updateMaterials())
      await upload('environment',()=>pt.updateEnvironment())
      await upload('lights',()=>pt.updateLights())
      return null
    })
    prepWorker.terminate()
    console.log('Scene preparation',JSON.stringify({...preparation,phases}))
    pt._pathTracer.material.onBeforeRender()
    const compile = await measure(() => pt._pathTracer.compileMaterial().then(()=>null))
    console.log('Compile', JSON.stringify(compile))
    while(pt.isCompiling) await raf()
    const firstTile = await measure(() => {pt.renderSample(); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px); return null})
    console.log('First tile',JSON.stringify(firstTile))
    const tiles=[]
    for(let i=0;i<64;i++) { await raf(); const a=performance.now(); pt.renderSample(); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px); tiles.push(performance.now()-a) }
    // An input must be able to display raster on the next frame after a tile.
    const input = await measure(() => {orbitAngle+=0.01; placeCamera(orbitAngle); renderFrame(); gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,px); return null})
    running=false; pt.dispose(); worker.dispose()
    return {gpu:window.lab.info.gpu, triangles:window.lab.info.triangles, kpsc:!!gl.getExtension('KHR_parallel_shader_compile'),
      G1:compile, G2:{bvhOnly,preparation,phases},
      G3:{pass:false,reason:'The pinned tracer does not execute the procedural finish onBeforeCompile shader; no accepted matched-light cross-fade.'},
      G4:{firstTile,input,steadyTileMinMs:Math.min(...tiles),steadyTileMaxMs:Math.max(...tiles),steadyTileMeanMs:tiles.reduce((a,b)=>a+b)/tiles.length},
      G5:{softwareDisabled:true,disableWhenTileAboveMs:16,measuredTileMaxMs:Math.max(firstTile.ms,...tiles)},
      enabled:false}
  },
`
const types = { '.html':'text/html', '.js':'text/javascript', '.mjs':'text/javascript' }
const server = http.createServer((req,res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url,'http://localhost').pathname)
    if(pathname==='/prep-worker.js') {res.writeHead(200,{'content-type':'text/javascript'});res.end(preparationWorker);return}
    if(pathname==='/finish-patterns.js') {res.writeHead(200,{'content-type':'text/javascript'});res.end(finishPatternsModule);return}
    const file = path.resolve(root,'.'+pathname)
    if (!file.startsWith(root+path.sep)) throw new Error('Outside lab')
    let body=readFileSync(file)
    if (pathname==='/lab.js') body=body.toString().replace('  async ptBackground() {',probe+'  async ptBackground() {')
    res.writeHead(200,{'content-type':types[path.extname(file)]??'application/octet-stream'}); res.end(body)
  } catch {res.writeHead(404);res.end()}
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const browser=await chromium.launch({headless:true,args:['--enable-gpu','--ignore-gpu-blocklist']})
try {
  const page=await browser.newPage({viewport:{width:1680,height:979}})
  page.on('console',m=>console.log(m.text())); page.on('pageerror',e=>console.error(e.stack))
  await page.goto('http://127.0.0.1:'+server.address().port+'/lab.html')
  await page.waitForFunction(()=>window.lab?.ready,null,{timeout:180000})
  const result=await page.evaluate(()=>window.lab.ptRound2())
  result.source=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
  result.applicationExportSha256=createHash('sha256').update(readFileSync(path.join(root,'data/tray-tris.f32'))).digest('hex')
  writeFileSync(arg('--out',path.join(process.env.TEMP,'render-mode-round2-r6.json')),JSON.stringify(result,null,2)+'\n')
  console.log(JSON.stringify(result,null,2))
} finally {await browser.close();server.close()}
