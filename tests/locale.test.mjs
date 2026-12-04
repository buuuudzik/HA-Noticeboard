import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source = await readFile(new URL('../noticeboard/web/locale.js',import.meta.url),'utf8')
const {homeAssistantLanguage,resolveLanguage} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))

test('supported Home Assistant languages are normalized with an English fallback',()=>{
  assert.equal(resolveLanguage('auto','pl-PL'),'pl')
  assert.equal(resolveLanguage('auto','de_AT'),'de')
  assert.equal(resolveLanguage('auto','fr-FR'),'en')
  assert.equal(resolveLanguage('auto',undefined),'en')
  assert.equal(resolveLanguage('en','pl-PL'),'en')
})

test('detects Home Assistant through iframe wrappers and tolerates a blocked parent',()=>{
  const top = {document:{querySelector:()=>({hass:{locale:{language:'pl'}}}),documentElement:{lang:'en'}}}
  top.parent=top
  const middle = {parent:top,document:{querySelector:()=>null,documentElement:{lang:'en'}}}
  assert.equal(homeAssistantLanguage({parent:middle}),'pl')
  const blocked = {get document() {throw Error('Cross origin')}}
  assert.equal(homeAssistantLanguage({parent:blocked}),undefined)
})
