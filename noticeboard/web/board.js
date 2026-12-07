export const tones = {yellow:'#ffda35', pink:'#ff78a2', green:'#7ad998', blue:'#75b2ff'}
const pad = value => String(value).padStart(2,'0')
const iso = (year,month,day) => `${year}-${pad(month)}-${pad(day)}`

export function todayISO(now = new Date()) {
  return iso(now.getFullYear(),now.getMonth()+1,now.getDate())
}

function monthDay(year,month,day) {
  return iso(year,month,Math.min(day,new Date(Date.UTC(year,month,0)).getUTCDate()))
}

export function monthlyWindow(task,year,month) {
  const start = monthDay(year,month,task.startDay)
  if (task.dueDay < task.startDay) {
    if (++month > 12) {month = 1;year++}
  }
  return {start,due:monthDay(year,month,task.dueDay)}
}

export function deadlineStatus(task,due,now=new Date()) {
  const end = new Date(due+'T'+(task.dueTime || '00:00')+':00')
  if (!task.dueTime) end.setDate(end.getDate()+1)
  const remaining = end-now
  return {
    today:due===todayISO(now),
    late:remaining<=0,
    minutes:Math.max(0,Math.ceil(remaining/60000)),
    startNow:remaining>0 && task.durationMinutes>0 && remaining<=task.durationMinutes*60000,
    tight:task.durationMinutes>0 && remaining<task.durationMinutes*60000,
  }
}

export function taskLists(tasks,today) {
  const active = [], upcoming = [], completed = []
  for (const task of tasks) {
    for (const [start,done] of Object.entries(task.completed)) completed.push({task,start,done})
    if (task.kind === 'once') {
      if (!task.completed[task.start]) (task.start <= today ? active : upcoming).push({task,start:task.start,due:task.due})
      continue
    }
    const [y,m] = task.createdOn.split('-').map(Number)
    const [nowYear,nowMonth] = today.split('-').map(Number)
    const beginning = y*12+m-2
    const end = Math.max(nowYear*12+nowMonth,beginning+2)
    for (let cursor = beginning;cursor <= end;cursor++) {
      const window = monthlyWindow(task,Math.floor(cursor/12),cursor%12+1)
      if (window.due < task.createdOn || task.completed[window.start]) continue
      (window.start <= today ? active : upcoming).push({task,...window})
      break
    }
  }
  active.sort((a,b) => a.due.localeCompare(b.due) || (a.task.dueTime || '24:00').localeCompare(b.task.dueTime || '24:00'))
  upcoming.sort((a,b) => a.start.localeCompare(b.start))
  completed.sort((a,b) => b.done.localeCompare(a.done) || b.start.localeCompare(a.start))
  return {active,upcoming,completed}
}

export function visibleNow(schedule,now = new Date()) {
  if (!schedule) return false
  let day = now
  const {frequency,fromTime,toTime} = schedule
  const localTime = pad(now.getHours())+':'+pad(now.getMinutes())
  if (fromTime && toTime && fromTime > toTime) {
    if (localTime < toTime) day = new Date(now.getFullYear(),now.getMonth(),now.getDate()-1,12)
    else if (localTime < fromTime) return false
  } else if (fromTime !== toTime &&
      ((fromTime && localTime < fromTime) || (toTime && localTime >= toTime))) return false

  const year = day.getFullYear(), month = day.getMonth()+1, date = day.getDate()
  if (frequency === 'daily') return true
  if (frequency === 'weekly') return schedule.days.includes(day.getDay())
  const {fromDay,toDay,fromMonth,toMonth} = schedule
  if (frequency === 'monthly') {
    const last = new Date(Date.UTC(year,month,0)).getUTCDate()
    const first = Math.min(fromDay,last), lastDay = Math.min(toDay,last)
    return fromDay > toDay ? date >= first || date <= lastDay : date >= first && date <= lastDay
  }
  if (frequency === 'yearly') {
    const today = todayISO(day)
    const start = monthDay(year,fromMonth,fromDay), end = monthDay(year,toMonth,toDay)
    const wraps = fromMonth > toMonth || (fromMonth === toMonth && fromDay > toDay)
    return wraps ? today >= start || today <= end : today >= start && today <= end
  }
  return false
}

export function drawMarks(canvas,strokes) {
  const g = canvas.getContext('2d')
  const {width,height} = canvas
  g.clearRect(0,0,width,height)
  g.lineCap = 'round'
  g.lineJoin = 'round'
  g.globalAlpha = .44
  for (const {color,width:weight,points} of strokes) {
    g.beginPath()
    g.strokeStyle = tones[color]
    g.fillStyle = tones[color]
    g.lineWidth = Math.min(width,height)*weight
    const [x,y] = points[0]
    if (points.length === 1) {
      g.arc(x*width,y*height,g.lineWidth/2,0,Math.PI*2)
      g.fill()
      continue
    }
    g.moveTo(x*width,y*height)
    for (const [x,y] of points.slice(1)) g.lineTo(x*width,y*height)
    g.stroke()
  }
  g.globalAlpha = 1
}

export function nextMarkedPage(files,fileId,page,direction) {
  const current=files.findIndex(file=>file.id===fileId)
  const pages=files.flatMap((file,index)=>[...(file.markedPages ?? [])].sort((a,b)=>a-b)
    .map(page=>({file,index,page})))
  if (direction>0) return pages.find(item=>item.index>current || (item.index===current && item.page>page)) ?? pages[0]
  return pages.findLast(item=>item.index<current || (item.index===current && item.page<page)) ?? pages.at(-1)
}

export function markCenter(stroke) {
  if (!stroke?.points.length) return undefined
  const x=stroke.points.map(point=>point[0])
  const y=stroke.points.map(point=>point[1])
  return {x:(Math.min(...x)+Math.max(...x))/2,y:(Math.min(...y)+Math.max(...y))/2}
}


export function adjacentPage(files,fileId,page,direction) {
  const index=files.findIndex(file=>file.id===fileId)
  if (index<0) return undefined
  const file=files[index]
  const next=page+direction
  if (next>=1 && next<=(file.pages ?? 1)) return {file,page:next}
  const neighbor=files[index+direction]
  if (neighbor) return {file:neighbor,page:direction>0?1:neighbor.pages ?? 1}
}

export const curtainGap = 5

export function pageCurtains(value) {
  const position = entry => Number.isInteger(entry) && entry>=1 && entry<=99 ? entry : null
  return {top:position(Number.isInteger(value)?value:value?.top),bottom:position(value?.bottom)}
}

export function moveCurtain(curtains,edge,position) {
  const next = {...curtains}
  const min = edge==='bottom' && next.top!==null ? 1+curtainGap : 1
  const max = edge==='top' && next.bottom!==null ? 99-curtainGap : 99
  next[edge] = Math.max(min,Math.min(max,Math.round(position)))
  if (next.top!==null && next.bottom!==null && next.bottom-next.top<curtainGap) {
    if (edge==='top') next.bottom=next.top+curtainGap
    else next.top=next.bottom-curtainGap
  }
  return next
}
