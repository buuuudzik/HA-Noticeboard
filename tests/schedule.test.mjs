import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'

const source = await readFile(new URL('../noticeboard/web/board.js',import.meta.url),'utf8')
const {visibleNow,taskLists,deadlineStatus,adjacentPage,nextMarkedPage,markCenter,pageCurtains,moveCurtain} = await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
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

test('document navigation crosses file boundaries in both directions in the saved order',()=>{
  const first={id:'a',pages:2,markedPages:[2,1]}, second={id:'b',markedPages:[1]}
  const files=[first,second]
  assert.deepEqual(adjacentPage(files,'a',1,1),{file:first,page:2})
  assert.deepEqual(adjacentPage(files,'a',2,1),{file:second,page:1})
  assert.deepEqual(adjacentPage(files,'b',1,-1),{file:first,page:2})
  assert.equal(adjacentPage(files,'b',1,1),undefined)
  assert.deepEqual(adjacentPage([second,first],'b',1,1),{file:first,page:1})
  assert.equal(nextMarkedPage(files,'a',1,1).page,2)
  assert.equal(nextMarkedPage(files,'a',2,1).file,second)
  assert.equal(nextMarkedPage(files,'a',1,-1).file,second)
  assert.deepEqual(markCenter({points:[[.25,.25],[.75,.5]]}),{x:.5,y:.375})
})

test('deadline countdown respects a local due time and the estimated duration',()=>{
  const task={dueTime:'17:00',durationMinutes:60}
  const due='2026-12-06'
  assert.equal(deadlineStatus(task,due,local(2026,12,6,15,59)).startNow,false)
  assert.equal(deadlineStatus(task,due,local(2026,12,6,16,0)).startNow,true)
  assert.equal(deadlineStatus(task,due,local(2026,12,6,16,10)).tight,true)
  assert.equal(deadlineStatus(task,due,local(2026,12,6,17,0)).late,true)
  assert.equal(deadlineStatus({},due,local(2026,12,6,23,59)).minutes,1)
})

test('curtain handles push one another and preserve a visible gap at the page edges',()=>{
  const existing = pageCurtains(42)
  assert.deepEqual(existing,{top:42,bottom:null})
  assert.deepEqual(moveCurtain(existing,'top',100),{top:99,bottom:null})
  const pair = moveCurtain(existing,'bottom',75)
  assert.deepEqual(moveCurtain(pair,'top',80),{top:80,bottom:85})
  assert.deepEqual(moveCurtain(pair,'bottom',30),{top:25,bottom:30})
  assert.deepEqual(moveCurtain(pair,'top',100),{top:94,bottom:99})
  assert.deepEqual(moveCurtain(pair,'bottom',0),{top:1,bottom:6})
})
