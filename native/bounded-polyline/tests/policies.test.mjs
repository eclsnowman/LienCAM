// Differential controls against frozen pre-port production policies.
// Build the crate for wasm32-unknown-unknown before running node --test.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const binary = readFileSync(new URL('../target/wasm32-unknown-unknown/release/bounded_polyline.wasm',import.meta.url))
const {instance} = await WebAssembly.instantiate(binary,{}), m=instance.exports
function oracle(path,names,prefix='') {
  const source=readFileSync(path,'utf8'), sf=ts.createSourceFile(path,source,ts.ScriptTarget.Latest,true)
  let selected=sf.statements.filter(s=>names.includes(s.name?.text)).map(s=>s.getText(sf)).join('\n')
  if(names.includes('simplifyClosedRing'))selected+='\n'+selected.replace('function simplifyClosedRing(', 'function closedIndices(').replaceAll('return ring;', 'return Array.from({length:count},(_,i)=>i);').replace('return out;', 'return Array.from(keep.keys()).filter(i=>keep[i]);')
  const exports={}
  const js=ts.transpileModule(prefix+'\n'+selected+'\n'+names.map(n=>`exports.${n}=${n}`).join(';'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
  new Function('exports',js)(exports)
  return exports
}
const ordered=oracle('native/bounded-polyline/tests/reference.ts',['orderedSegmentDeviation','douglasPeuckerIndexed'])
const face=oracle('native/bounded-polyline/tests/reference.ts',['decimate','simplifyRange'])
const closed=oracle('native/bounded-polyline/tests/reference.ts',['simplifyClosedRing'],'const EPS=1e-9;')
function stage(slot,values,integer=false) {
  const Type=integer?Uint32Array:Float64Array, ptr=integer?m.bp_u32(slot,values.length):m.bp_f64(slot,values.length)
  new Type(m.memory.buffer,ptr,values.length).set(values)
}
function create(xy) {stage(0,xy);const id=m.bp_create();assert(id);return id}
function select(id,offsets,eps,flags) {
  stage(0,offsets,true);stage(1,flags,true);stage(1,eps)
  const status=m.bp_simplify(id)
  assert.equal(status,0)
  const resultOffsets=new Uint32Array(m.memory.buffer,m.bp_offsets(),offsets.length).slice()
  return {indices:new Uint32Array(m.memory.buffer,m.bp_kept(),resultOffsets.at(-1)).slice(),offsets:resultOffsets,
    originals:new Uint32Array(m.memory.buffer,m.bp_originals(),flags.length).slice()}
}
const bytes=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength)
const pack=points=>Float64Array.from(points.flatMap(p=>[p.x,p.y]))
const points=rows=>rows.map(([x,y])=>({x,y}))
const cases=[[],[[0,0]],[[0,0],[1,0]],[[0,0],[1,.5],[2,0]],[[0,0],[1,.5000000000000001],[2,0]],
  [[0,0],[2,0],[1,0],[3,0]],[[0,0],[0,0],[0,0],[0,0]],[[0,0],[1,0],[1,1],[0,1],[0,0]],
  [[0,0],[1,1],[2,0],[1,-1]],[[0,0],[1,1],[2,1.0000000000000002],[3,0]],
  [[0,0],[1e-6,1e-7],[2e-6,0],[1e-6,-1e-7]],[[0,0],[1e-5,1e-6],[2e-5,0],[1e-5,-1e-6]],
  [[0,0],[2e-7,1e-7],[8e-7,2e-7],[1e-6,0]],
  [[0,0],[Math.sqrt(1e-9)/2,1e-7],[Math.sqrt(1e-9),0],[Math.sqrt(1e-9)/2,-1e-7]],
  [[1e100,-1e100],[2e100,0],[1e100,1e100],[0,0]],[[-0,0],[0,-0],[NaN,0],[Infinity,-Infinity]]].map(points)

test('ordered and open-span indices, closed-ring bytes, strict thresholds, seams and near ties',()=>{
  for(const run of cases) for(const epsilon of [0,.5,1e-7,10,NaN,Infinity]) {
    const xy=pack(run), id=create(xy)
    try {
      for(const policy of [0,1,2]) {
        const result=select(id,[0,run.length],[epsilon],[policy])
        const kept=Array.from(result.indices), label=`policy=${policy},epsilon=${epsilon},input=${JSON.stringify(run)}`
        if(policy===0){assert.deepEqual(kept,ordered.douglasPeuckerIndexed(run,epsilon),label);assert.equal(result.originals[0],0,label)}
        if(policy===1){const expected=face.decimate(run,epsilon);assert.deepEqual(kept,expected.map(p=>run.indexOf(p)),label);assert.equal(Boolean(result.originals[0]),expected===run,label)}
        if(policy===2) {
          const expected=closed.simplifyClosedRing(xy,epsilon)
          assert.deepEqual(kept,closed.closedIndices(xy,epsilon),label)
          assert.deepEqual(bytes(Float64Array.from(kept.flatMap(i=>[xy[2*i],xy[2*i+1]]))),bytes(expected),label)
          assert.equal(Boolean(result.originals[0]),expected===xy,label)
        }
      }
    }finally{m.bp_release(id)}
  }
})
test('ordered deviation retains complete binary64 results and first-worst indices',()=>{
  for(const run of cases) {
    const id=create(pack(run))
    try {
      for(let lo=0;lo<run.length;lo++)for(let hi=lo;hi<run.length;hi++) {
        const ptr=m.bp_deviation(id,lo,hi), expected=ordered.orderedSegmentDeviation(run,lo,hi)
        assert(ptr)
        assert.deepEqual(bytes(new Float64Array(m.memory.buffer,ptr,2)),bytes(Float64Array.of(expected.dist,expected.index)))
      }
    }finally{m.bp_release(id)}
  }
})
test('ordered reversal has positive deviation',()=>{
  const id=create(pack(cases[5]))
  try{assert.deepEqual(select(id,[0,4],[.5],[0]).indices,Uint32Array.of(0,1,2,3))}finally{m.bp_release(id)}
})
test('mixed independent runs retain global input indices, ordering and empty-run offsets',()=>{
  const runs=[cases[5],cases[7],cases[8],cases[0],cases[1]], flags=[0,1,2,0,2], eps=[.5,.1,.1,.5,.1]
  const xy=Float64Array.from(runs.flatMap(run=>Array.from(pack(run)))), offsets=[0]
  runs.forEach(run=>offsets.push(offsets.at(-1)+run.length))
  const id=create(xy)
  try {
    const result=select(id,offsets,eps,flags)
    runs.forEach((run,i)=>{
      const child=create(pack(run))
      try{assert.deepEqual(result.indices.slice(result.offsets[i],result.offsets[i+1]),select(child,[0,run.length],[eps[i]],[flags[i]]).indices.map(v=>v+offsets[i]))}
      finally{m.bp_release(child)}
    })
  }finally{m.bp_release(id)}
})
test('published copies and immutable owners survive scratch growth, another owner and disposal',()=>{
  const xy=pack(cases[3]), id=create(xy)
  xy.fill(999)
  const first=select(id,[0,3],[.5],[0]), saved=first.indices.slice()
  const previousMemory=m.memory.buffer, previousBytes=previousMemory.byteLength
  const large=create(new Float64Array(200_000))
  assert.notEqual(m.memory.buffer,previousMemory)
  assert(m.memory.buffer.byteLength>previousBytes)
  try {
    select(large,[0,100_000],[.5],[0])
    assert.deepEqual(first.indices,saved)
    assert.deepEqual(new Float64Array(m.memory.buffer,m.bp_deviation(id,0,2),2),Float64Array.of(.5,1))
  }finally{m.bp_release(large);m.bp_release(id);m.bp_release(id)}
  assert.equal(m.bp_deviation(id,0,2),0)
  assert.equal(m.bp_simplify(id),1)
  assert.deepEqual(first.indices,Uint32Array.of(0,2))
  const next=create(pack(cases[3]));assert.notEqual(next,id);m.bp_release(next)
})
test('malformed batches and negative ordered tolerance fail without partial success',()=>{
  const id=create(new Float64Array(8))
  try {
    stage(0,[0,5],true);stage(1,[0],true);stage(1,[1]);assert.equal(m.bp_simplify(id),2)
    stage(0,[0,4],true);stage(1,[9],true);assert.equal(m.bp_simplify(id),2)
    stage(1,[0],true);stage(1,[-1]);assert.equal(m.bp_simplify(id),3)
    assert.equal(m.bp_deviation(id,0,4),0)
  }finally{m.bp_release(id)}
  stage(0,[1]);assert.equal(m.bp_create(),0)
})
