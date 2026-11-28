// Read-only P1-T evidence preload. The normal corpus capture and comparator are unchanged.
import {chromium} from 'playwright'
import {build} from 'vite'
import {appendFileSync} from 'node:fs'

const built=await build({configFile:false,logLevel:'error',base:'/__p1t/',build:{target:'esnext',minify:false,write:false,
  lib:{entry:'src/tests/helpers/corpusEntryCensus.ts',formats:['es'],fileName:()=> 'census.js'},
  rollupOptions:{output:{inlineDynamicImports:true}}}})
const output=new Map((Array.isArray(built)?built:[built]).flatMap(b=>b.output).map(f=>[f.fileName,f.type==='chunk'?f.code:f.source]))
const wrapped=new WeakSet()
function wrap(page) {
  if(wrapped.has(page))return
  wrapped.add(page)
  const evaluate=page.evaluate.bind(page)
  let installed=false
  page.evaluate=async(fn,arg)=>{
    const result=await evaluate(fn,arg)
    if(fn?.name!=='captureOperation')return result
    if(!installed) {
      await page.route('**/__p1t/*',route=>{
        const file=new URL(route.request().url()).pathname.split('/').at(-1)
        return output.has(file)?route.fulfill({body:output.get(file),contentType:file.endsWith('.js')?'text/javascript':'application/wasm'}):route.abort()
      })
      await page.addScriptTag({type:'module',content:"import * as census from '/__p1t/census.js'; window.P1TEntryCensus=census"})
      await page.waitForFunction(()=>typeof window.P1TEntryCensus?.measure==='function',undefined,{timeout:30000})
      installed=true
    }
    const census=await evaluate(async({family,cellMm})=>{
      const {setupId,opId}=window.__corpus,state=window.__camStore.getState()
      const setup=state.project.setups.find(s=>s.id===setupId),op=setup.operations.find(o=>o.id===opId)
      const {setupStock,stockBox}=await window.__benchModule('/src/lib/workholding/stockSeat.ts')
      const {min,max}=stockBox(setupStock(state.project,setupId))
      return {...window.P1TEntryCensus.measure({moves:op.toolpathMoves??[],tool:state.toolLibrary.find(t=>t.id===op.toolId),
        family,entryType:op.linking?.entryType,cellMm,
        bounds:{minX:min.x,minY:min.y,minZ:min.z,maxX:max.x,maxY:max.y,maxZ:max.z},
        prior:setup.operations.slice(0,setup.operations.findIndex(o=>o.id===opId)).filter(o=>o.enabled&&o.status==='ready'&&o.toolpathMoves?.length)
          .map(o=>({moves:o.toolpathMoves,tool:state.toolLibrary.find(t=>t.id===o.toolId)}))}),
        skippedRegions:[...new Set(state.consoleEvents.map(e=>String(e.message)).filter(m=>m.includes('no room for a helix or ramp')))]}
    },arg)
    appendFileSync(process.env.P1T_CORPUS_COUNTS??'.planning/p1t-corpus-counts.jsonl',JSON.stringify({fixture:arg.part,type:arg.family,...census})+'\n')
    return {...result,entryCensus:census}
  }
}
const launch=chromium.launch.bind(chromium)
chromium.launch=async(...args)=>{
  const browser=await launch(...args),newContext=browser.newContext.bind(browser)
  browser.newContext=async(...options)=>{
    const context=await newContext(...options)
    context.on('page',wrap)
    return context
  }
  return browser
}
