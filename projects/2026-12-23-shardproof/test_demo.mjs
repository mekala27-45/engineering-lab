import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {faultMessage,nearest,pathPoints,svgPath} from './demo/model.js'

const results=JSON.parse(await readFile(new URL('./demo/results.json',import.meta.url)))

test('published evidence has explicit recovery denominators',()=>{
  assert.equal(results.holdout_examples,400)
  assert.deepEqual([results.checkpoint.stress_exact,results.checkpoint.stress_total],[25,25])
  assert.equal(results.recovery.verified.model_sha256,results.recovery.uninterrupted.model_sha256)
  assert.notEqual(results.recovery.model_only.model_sha256,results.recovery.uninterrupted.model_sha256)
})

test('plot maps the first and final optimizer steps to fixed bounds',()=>{
  const points=pathPoints(results.traces.verified)
  assert.equal(points[0].x,50)
  assert.equal(points.at(-1).x,810)
  assert.match(svgPath(points),/^M50\.00 /)
  assert.equal(nearest(results.traces.verified,97).step,97)
})

test('every selectable fault has measured evidence and an explanation',()=>{
  for(const row of results.faults){
    assert.equal(row.held,true)
    assert.ok(faultMessage(row.fault).length>20)
  }
})

test('HTML connects the required accessible controls',async()=>{
  const html=await readFile(new URL('./demo/index.html',import.meta.url),'utf8')
  for(const id of ['plotTitle','plotDesc','step','fault-title','evidence-title','selfTest']){
    assert.match(html,new RegExp('id="'+id+'"'))
  }
  assert.match(html,/aria-live="polite"/)
})

test('input decisions agree with the measured row counts and full fingerprints',()=>{
  assert.equal(results.input_trials.length,6)
  for(const trial of results.input_trials){
    assert.match(trial.input.sha256,/^[0-9a-f]{64}$/)
    assert.equal(trial.count_accepts,trial.input.rows===results.training_input.rows)
    assert.equal(trial.resume_accepts,trial.input.sha256===results.training_input.sha256)
    assert.equal(trial.step_after,results.crash_step+Number(trial.resume_accepts))
  }
})

test('fresh-process restart evidence distinguishes failed baseline and exact replay',()=>{
  const run=results.restart
  assert.equal(run.baseline_resumed,false)
  assert.equal(run.full_state_exact,true)
  assert.equal(run.input_preserved,true)
  assert.equal(run.state_sha256,run.reference_sha256)
  assert.equal(run.replayed_steps,run.target_step-run.source_step)
  assert.deepEqual(run.attempts.map(row=>row.reason),['unpublished-staging','invalid-generation','selected'])
})
