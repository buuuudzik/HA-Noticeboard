import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source = await readFile(new URL('../noticeboard/web/board.js',import.meta.url),'utf8')
const {visibleNow,taskLists} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const local = (year,month,day,hour=12,minute=0) => new Date(year,month-1,day,hour,minute)

test('weekly schedules use the day the overnight window started',()=>{
  const thursday = {frequency:'weekly',days:[4],fromTime:'22:00',toTime:'06:00'}
  assert.equal(visibleNow(thursday,local(2026,12,3,21)),false)
  assert.equal(visibleNow(thursday,local(2026,12,3,23)),true)
  assert.equal(visibleNow(thursday,local(2026,12,4,5)),true)
  assert.equal(visibleNow(thursday,local(2026,12,4,6)),false)
})

test('monthly and yearly visibility ranges cross boundaries and handle short months',()=>{
  const monthly = {frequency:'monthly',fromDay:30,toDay:6}
  assert.equal(visibleNow(monthly,local(2026,2,28)),true)
  assert.equal(visibleNow(monthly,local(2026,3,6)),true)
  assert.equal(visibleNow(monthly,local(2026,3,7)),false)
  const winter = {frequency:'yearly',fromMonth:12,fromDay:1,toMonth:2,toDay:29}
  assert.equal(visibleNow(winter,local(2027,2,28)),true)
  assert.equal(visibleNow(winter,local(2027,3,1)),false)
  assert.equal(visibleNow(null,local(2027,3,1)),false)
})

test('monthly deadlines remain visible when overdue and complete one occurrence',()=>{
  const task = {kind:'monthly',createdOn:'2026-02-02',startDay:30,dueDay:6,completed:{}}
  assert.equal(taskLists([task],'2026-02-08').active[0].due,'2026-02-06')
  task.completed['2026-01-30']='2026-02-08'
  assert.equal(taskLists([task],'2026-02-08').upcoming[0].start,'2026-02-28')
})
