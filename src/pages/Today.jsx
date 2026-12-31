import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { sendSMS } from '../lib/sms'
import { format } from 'date-fns'

const CATS = {
  'Grounds & Landscaping': { bg: '#EAF3DE', color: '#3B6D11' },
  'Structures & Facilities': { bg: '#E6F1FB', color: '#0C447C' },
  'Equipment & Vehicles': { bg: '#FAEEDA', color: '#633806' },
  'Wildlife & Hunting': { bg: '#FBEAF0', color: '#72243E' },
  'Mechanical Systems': { bg: '#EEEDFE', color: '#3C3489' },
  'Pest Control': { bg: '#FAECE7', color: '#712B13' },
  'Security & Surveillance': { bg: '#F1EFE8', color: '#444441' },
  'Fuel & Utilities': { bg: '#EAF3DE', color: '#3B6D11' },
  'Firearms & Range': { bg: '#FAEEDA', color: '#633806' },
  'Safety & Emergency': { bg: '#E6F1FB', color: '#0C447C' },
  'Seasonal Projects': { bg: '#E1F5EE', color: '#085041' },
}

async function notifyTaskAlert(supabase, taskTitle, action, note) {
  const { data: profiles } = await supabase
    .from('profiles')
    .select('full_name, phone')
    .in('full_name', ['Lain Hancock', 'Trace'])
    .not('phone', 'is', null)
  const noteText = note ? ` — "${note}"` : ''
  const msg = `Alligator Landing: Task "${taskTitle}" was marked ${action}${noteText}. View at alligatorlanding.com. Reply STOP to opt out.`
  for (const p of profiles || []) {
    await sendSMS(p.phone, msg)
  }
}

async function handleIveLeft(supabase, session, setIvedLeftSent, setIvedLeftLoading, loadTasks) {
  setIvedLeftLoading(true)

  // Create departure tasks for today
  const cstNow = new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' })
  const cstDate = new Date(cstNow)
  const todayDate = `${cstDate.getFullYear()}-${String(cstDate.getMonth()+1).padStart(2,'0')}-${String(cstDate.getDate()).padStart(2,'0')}`

  const departureTasks = [
    { title: 'Fill all UTVs with fuel', instructions: 'Fill all UTVs with fuel after owner departure. Check all UTV fuel levels and top off as needed. Take photo of fuel gauge on each.' },
    { title: 'Wash and clean all UTVs', instructions: 'Wash and clean all UTVs after owner departure. Rinse, soap, rinse again. Clean interior. Take photo when complete.' },
    { title: 'Pull boat(s) from pond', instructions: 'Pull boat(s) from the pond after owner departure. Trailer and secure properly.' },
    { title: 'Clean boat(s)', instructions: 'Clean boat(s) after pulling from pond. Rinse hull, clean interior, wipe down surfaces. Take photo when complete.' },
    { title: 'Put boat battery/batteries on charge', instructions: 'Connect boat battery/batteries to charger after cleaning. Confirm charger is showing charging indicator. Take photo.' },
  ]

  // Insert as task occurrences for today (one-off)
  for (const t of departureTasks) {
    // First create a one-off task
    const { data: task } = await supabase.from('tasks').insert({
      title: t.title,
      instructions: t.instructions,
      frequency: 'one_time',
      priority: 'high',
      photo_required: true,
      assigned_to_name: 'Scott Holcomb',
      default_assignee_id: 'd7eede49-d0f1-4ac8-9e0a-3974ef782322',
      active: true,
      created_by: session.user.id
    }).select().single()

    if (task) {
      await supabase.from('task_occurrences').insert({
        task_id: task.id,
        due_date: todayDate,
        status: 'pending',
        assigned_to: 'd7eede49-d0f1-4ac8-9e0a-3974ef782322'
      })
    }
  }

  // Send SMS to Scott and Trace
  const { data: profiles } = await supabase
    .from('profiles')
    .select('phone, full_name')
    .in('full_name', ['Scott Holcomb', 'Trace'])
    .not('phone', 'is', null)

  const msg = `Alligator Landing: Lain has left the property. Please complete the following: (1) Fill all UTVs with fuel, (2) Wash all UTVs, (3) Pull boat(s) from pond, (4) Clean boat(s), (5) Put boat battery/batteries on charge. Tasks are in the app. Reply STOP to opt out.`

  for (const p of profiles || []) {
    await fetch('https://oaqkevbmyioofceopytr.supabase.co/functions/v1/send-sms', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im9hcWtldmJteWlvb2ZjZW9weXRyIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODA0OTQwMjUsImV4cCI6MjA5NjA3MDAyNX0.LWBKy1-q7od9zOdH7M4hSa1TPL5NuwU8zyfmjG_9XW8'
      },
      body: JSON.stringify({ to: p.phone, message: msg })
    })
  }

  setIvedLeftLoading(false)
  setIvedLeftSent(true)
  loadTasks()
}

export default function Today({ session }) {
  const [tasks, setTasks] = useState([])
  const [profile, setProfile] = useState(null)
  const [filter, setFilter] = useState('all')
  const [ivedLeftSent, setIvedLeftSent] = useState(false)
  const [ivedLeftLoading, setIvedLeftLoading] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [selected, setSelected] = useState(null)
  const [signOff, setSignOff] = useState(false)
  const [note, setNote] = useState('')
  const [photoTaken, setPhotoTaken] = useState(false)
  const [taskComments, setTaskComments] = useState([])
  const [taskMedia, setTaskMedia] = useState([])
  const [commentText, setCommentText] = useState('')
  const taskFileRef = useRef()
  const [uploadingMedia, setUploadingMedia] = useState(false)

  useEffect(() => {
    loadProfile()
    loadTasks()
  }, [])

  async function loadProfile() {
    const { data } = await supabase.from('profiles').select('*').eq('id', session.user.id).single()
    setProfile(data)
  }

  async function loadTasks() {
    setLoading(true)
    setError(null)
    // Use CST date (UTC-6)
    const today = new Date(new Date().toLocaleString('en-US', {timeZone: 'America/Chicago'})).toLocaleDateString('en-CA')

    // Step 1 — get occurrences
    const { data: occurrences, error: occErr } = await supabase
      .from('task_occurrences')
      .select('*')
      .order('due_date', { ascending: true })

    if (occErr) { setError('Occurrences error: ' + occErr.message); setLoading(false); return }
    if (!occurrences || occurrences.length === 0) { setTasks([]); setLoading(false); return }
    // Filter to today and past, dedupe overdue to show only most recent per task
    const filtered = occurrences.filter(o => o.due_date <= today)
    const todayOccs = filtered.filter(o => o.due_date === today && o.status !== 'completed')
    const completedOccs = filtered.filter(o => o.due_date === today && o.status === 'completed')
    const pastOccs = filtered.filter(o => o.due_date < today && (o.status === 'pending' || o.status === 'needs_attention' || o.status === 'skipped'))

    // Keep only most recent past occurrence per task, skip if task already has a today occurrence
    const todayTaskIds = new Set(todayOccs.map(o => o.task_id))
    const seenTasks = new Set()
    const dedupedPast = []
    for (const o of [...pastOccs].sort((a,b) => b.due_date.localeCompare(a.due_date))) {
      if (!seenTasks.has(o.task_id) && !todayTaskIds.has(o.task_id)) {
        seenTasks.add(o.task_id)
        dedupedPast.push(o)
      }
    }

    const toUse = [...dedupedPast, ...todayOccs]

    // Step 2 — get task details for each occurrence
    const taskIds = [...new Set(toUse.map(o => o.task_id))]
    const occurrenceIds = toUse.map(o => o.id)

    const [
      { data: taskData, error: taskErr },
      { data: completionData }
    ] = await Promise.all([
      supabase.from('tasks').select('*, category:categories(*), asset:assets(*)').in('id', taskIds),
      supabase.from('task_completions').select('occurrence_id, completed_by, profiles!task_completions_completed_by_fkey(full_name)').in('occurrence_id', occurrenceIds)
    ])

    if (taskErr) { setError('Tasks error: ' + taskErr.message); setLoading(false); return }

    // Step 3 — merge
    const taskMap = {}
    taskData?.forEach(t => { taskMap[t.id] = t })

    const completionMap = {}
    completionData?.forEach(c => { completionMap[c.occurrence_id] = c })

    const merged = toUse.map(o => ({
      ...o,
      task: taskMap[o.task_id] || null,
      completion: completionMap[o.id] || null
    }))

    setTasks(merged)
    setLoading(false)
  }

  async function loadTaskComments(occurrenceId) {
    const { data } = await supabase
      .from('task_occurrence_comments')
      .select('*, created_profile:profiles!task_occurrence_comments_created_by_fkey(full_name, avatar_initials)')
      .eq('occurrence_id', occurrenceId)
      .order('created_at', { ascending: true })
    if (data) setTaskComments(data)
  }

  async function loadTaskMedia(occurrenceId) {
    const { data } = await supabase
      .from('task_photos')
      .select('*')
      .eq('occurrence_id', occurrenceId)
    if (data) {
      const withUrls = data.map(m => {
        const { data: urlData } = supabase.storage.from('task-photos').getPublicUrl(m.storage_path)
        return { ...m, url: urlData?.publicUrl }
      })
      setTaskMedia(withUrls)
    }
  }

  async function addTaskComment() {
    if (!commentText.trim() || !selected) return
    await supabase.from('task_occurrence_comments').insert({
      occurrence_id: selected.id,
      comment_text: commentText.trim(),
      created_by: session.user.id
    })
    setCommentText('')
    loadTaskComments(selected.id)
  }

  async function deleteTaskComment(id, occurrenceId) {
    await supabase.from('task_occurrence_comments').delete().eq('id', id)
    loadTaskComments(occurrenceId)
  }

  async function deleteTaskMedia(id, path, occurrenceId) {
    await supabase.storage.from('task-photos').remove([path])
    await supabase.from('task_photos').delete().eq('id', id)
    loadTaskMedia(occurrenceId)
  }

  async function uploadTaskMedia(e) {
    const files = Array.from(e.target.files)
    if (!files.length || !selected) return
    setUploadingMedia(true)
    for (const file of files) {
      const ext = file.name.split('.').pop()
      const path = `tasks/${selected.id}/${Date.now()}.${ext}`
      const { error } = await supabase.storage.from('task-photos').upload(path, file, { contentType: file.type })
      if (!error) {
        await supabase.from('task_photos').insert({
          occurrence_id: selected.id,
          storage_path: path,
          file_name: file.name,
          file_type: file.type.startsWith('video/') ? 'video' : 'image',
          uploaded_by: session.user.id
        })
      }
    }
    setUploadingMedia(false)
    loadTaskMedia(selected.id)
    e.target.value = ''
  }

  async function completeTask(uploadedFiles = []) {
    if (!selected) return
    const { data: completion } = await supabase.from('task_completions').insert({
      occurrence_id: selected.id,
      completed_by: session.user.id,
      notes: note
    }).select().single()

    // Save photo records
    if (completion && uploadedFiles.length > 0) {
      await supabase.from('task_photos').insert(
        uploadedFiles.map(f => ({
          occurrence_id: selected.id,
          completion_id: completion.id,
          storage_path: f.path,
          file_name: f.name,
          file_type: f.type,
          uploaded_by: session.user.id
        }))
      )
    }

    await supabase.from('task_occurrences').update({ status: 'completed' }).eq('id', selected.id)
    await supabase.from('audit_log').insert({
      actor_id: session.user.id,
      action: 'task_completed',
      entity_type: 'task_occurrence',
      entity_id: selected.id
    })
    setSignOff(false)
    setSelected(null)
    setNote('')
    setPhotoTaken(false)
    loadTasks()
  }

  // Use CST date (UTC-6)
  const today = new Date(new Date().toLocaleString('en-US', {timeZone: 'America/Chicago'})).toLocaleDateString('en-CA')
  // due_date may come back as full timestamp — normalize to date string
  const normalize = (d) => d ? d.substring(0, 10) : ''
  const needsAttn = tasks.filter(t => t.status === 'needs_attention')
  const skipped = tasks.filter(t => t.status === 'skipped')
  const overdue = tasks.filter(t => t.status === 'pending' && normalize(t.due_date) < today)
  const pending = tasks.filter(t => t.status === 'pending' && normalize(t.due_date) === today)
  const done = tasks.filter(t => t.status === 'completed')
  const total = tasks.length
  const doneCount = done.length

  const applyFilter = (list) => {
    if (filter === 'all') return list
    return list
  }

  if (signOff && selected) return (
    <SignOffScreen
      selected={selected}
      session={session}
      onComplete={completeTask}
      onCancel={() => setSignOff(false)}
      note={note}
      setNote={setNote}
      photoTaken={photoTaken}
      setPhotoTaken={setPhotoTaken}
    />
  )

  if (selected) return (
    <div>
      <div className="topbar">
        <button onClick={() => setSelected(null)} style={{background:'none',border:'none',color:'#fff',fontSize:13,cursor:'pointer',marginBottom:10,display:'flex',alignItems:'center',gap:4}}>← Back</button>
        <h1>{selected.task?.title}</h1>
        <p>{selected.task?.category?.name} · {selected.task?.asset?.name || '—'}</p>
      </div>
      <div className="content">
        <div style={{marginBottom:10}}>
          {selected.status === 'completed' ? <span className="badge badge-done">Completed</span>
          : selected.due_date < today ? <span className="badge badge-overdue">Overdue</span>
          : <span className="badge badge-due">Due today</span>}
        </div>
        {selected.task?.instructions && (
          <div style={{background:'#f8f8f8',borderRadius:8,padding:12,marginBottom:12}}>
            <p style={{fontSize:12,fontWeight:500,color:'#555',marginBottom:4}}>Instructions</p>
            <p style={{fontSize:13,color:'#333',lineHeight:1.55}}>{selected.task.instructions}</p>
          </div>
        )}
        <div style={{background:'#f8f8f8',borderRadius:8,padding:10,display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:12}}>
          <div><p style={{fontSize:10,color:'#888'}}>Asset</p><p style={{fontSize:12,fontWeight:500}}>{selected.task?.asset?.name || '—'}</p></div>
          <div><p style={{fontSize:10,color:'#888'}}>Frequency</p><p style={{fontSize:12,fontWeight:500}}>{selected.task?.frequency}</p></div>
          <div><p style={{fontSize:10,color:'#888'}}>Assigned to</p><p style={{fontSize:12,fontWeight:500}}>{selected.task?.assigned_to_name || selected.assigned_profile?.full_name || 'Unassigned'}</p></div>
          <div><p style={{fontSize:10,color:'#888'}}>Priority</p><p style={{fontSize:12,fontWeight:500}}>{selected.task?.priority || 'normal'}</p></div>
          <div><p style={{fontSize:10,color:'#888'}}>Photo req.</p><p style={{fontSize:12,fontWeight:500}}>{selected.task?.photo_required ? 'Yes' : 'No'}</p></div>
          <div><p style={{fontSize:10,color:'#888'}}>Completed by</p><p style={{fontSize:12,fontWeight:500}}>{selected.status==='completed'?(selected.completion?.profiles?.full_name||selected.assigned_profile?.full_name||'—'):'Pending'}</p></div>
        </div>
        {selected.status === 'needs_attention' && selected.attention_note && (
          <div style={{background:'#FEF3E2',borderRadius:8,padding:'10px 12px',marginBottom:12,border:'0.5px solid #EF9F27'}}>
            <div style={{fontSize:10,color:'#854F0B',marginBottom:3,fontWeight:600}}>⚠ Needs attention</div>
            <div style={{fontSize:13,color:'#333'}}>{selected.attention_note}</div>
          </div>
        )}
        {selected.status === 'skipped' && selected.skip_note && (
          <div style={{background:'#f5f5f5',borderRadius:8,padding:'10px 12px',marginBottom:12}}>
            <div style={{fontSize:10,color:'#888',marginBottom:3}}>Skip note</div>
            <div style={{fontSize:13,color:'#333'}}>{selected.skip_note}</div>
          </div>
        )}
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:8,marginBottom:12}}>
        </div>
        {selected.status !== 'completed' && (
          <>
            <button className="btn btn-success" onClick={() => setSignOff(true)}>✓ Mark complete</button>
            <button className="btn btn-warn" onClick={async () => {
              const reason = window.prompt('What needs attention?')
              if (reason === null) return // cancelled
              await supabase.from('task_occurrences').update({
                status:'needs_attention',
                attention_note: reason || null
              }).eq('id', selected.id)
              notifyTaskAlert(supabase, selected.task?.title || 'Task', 'Needs attention', reason)
              setSelected(null); loadTasks()
            }}>⚠ Needs attention</button>
            <button className="btn btn-secondary" onClick={async () => {
              const note = window.prompt('Reason for skipping (optional):')
              await supabase.from('task_occurrences').update({
                status:'skipped',
                skip_note: note || null
              }).eq('id', selected.id)
              notifyTaskAlert(supabase, selected.task?.title || 'Task', 'Skipped', note)
              setSelected(null); loadTasks()
            }}>Skip with note</button>
          </>
        )}

        {/* Photos & videos */}
        <div className="section-label">Photos & videos</div>
        {taskMedia.length > 0 && (
          <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:6,marginBottom:8}}>
            {taskMedia.map(m => (
              <div key={m.id} style={{aspectRatio:'1',borderRadius:8,overflow:'hidden',background:'#f0f0f0',position:'relative'}}>
                {m.file_type==='video'
                  ? <div style={{width:'100%',height:'100%',display:'flex',alignItems:'center',justifyContent:'center',background:'#1a1a1a',flexDirection:'column',gap:4}}><span style={{fontSize:20}}>▶</span><span style={{fontSize:9,color:'#aaa'}}>VIDEO</span></div>
                  : m.url ? <img src={m.url} alt="" style={{width:'100%',height:'100%',objectFit:'cover'}}/> : null}
                <button onClick={()=>{ if(window.confirm('Delete this photo?')) deleteTaskMedia(m.id, m.storage_path, selected.id) }} style={{position:'absolute',top:3,right:3,width:20,height:20,borderRadius:'50%',border:'none',background:'rgba(0,0,0,0.6)',color:'#fff',fontSize:11,cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center',lineHeight:1}}>×</button>
              </div>
            ))}
          </div>
        )}
        <input ref={taskFileRef} type="file" accept="image/*,video/*" multiple style={{display:'none'}} onChange={uploadTaskMedia}/>
        <button onClick={() => taskFileRef.current.click()} disabled={uploadingMedia} style={{
          width:'100%',padding:'8px 14px',borderRadius:8,border:'0.5px solid #ddd',
          background:'#f8f8f8',color:'#555',fontSize:12,cursor:'pointer',
          fontFamily:'inherit',marginBottom:12,opacity:uploadingMedia?0.6:1,
          display:'flex',alignItems:'center',justifyContent:'center',gap:6
        }}>
          {uploadingMedia ? '⏳ Uploading…' : '📎 Attach photo / video'}
        </button>

        {/* Comments */}
        <div className="section-label">Comments ({taskComments.length})</div>
        <div style={{background:'#fff',border:'0.5px solid #ddd',borderRadius:8,padding:'0 12px',marginBottom:8}}>
          {taskComments.length === 0
            ? <p style={{padding:'12px 0',fontSize:12,color:'#aaa',textAlign:'center'}}>No comments yet.</p>
            : taskComments.map(c => (
              <div key={c.id} style={{padding:'9px 0',borderBottom:'0.5px solid #f5f5f5'}}>
                <div style={{display:'flex',alignItems:'center',gap:7,marginBottom:4}}>
                  <div style={{width:22,height:22,borderRadius:'50%',background:'#E6F1FB',color:'#0C447C',display:'flex',alignItems:'center',justifyContent:'center',fontSize:9,fontWeight:600,flexShrink:0}}>
                    {c.created_profile?.avatar_initials || '?'}
                  </div>
                  <span style={{fontSize:11,fontWeight:500,color:'#333'}}>{c.created_profile?.full_name || 'Unknown'}</span>
                  <span style={{fontSize:10,color:'#aaa'}}>{format(new Date(c.created_at),'MMM d · h:mm a')}</span>
                  {(c.created_by === session.user.id || profile?.role === 'owner' || profile?.role === 'admin') && (
                    <button onClick={()=>deleteTaskComment(c.id, selected.id)} style={{marginLeft:'auto',padding:'2px 7px',borderRadius:6,border:'0.5px solid #ddd',background:'#FCEBEB',color:'#A32D2D',fontSize:10,cursor:'pointer',fontFamily:'inherit'}}>Delete</button>
                  )}
                </div>
                <div style={{fontSize:12,color:'#444',lineHeight:1.5,paddingLeft:29}}>{c.comment_text}</div>
              </div>
            ))
          }
        </div>
        <div style={{display:'flex',gap:8,marginBottom:12}}>
          <input className="form-input" style={{flex:1}} value={commentText}
            onChange={e => setCommentText(e.target.value)}
            placeholder="Add a comment…"
            onKeyDown={e => e.key==='Enter' && addTaskComment()}/>
          <button onClick={addTaskComment} style={{padding:'9px 14px',borderRadius:8,border:'none',background:'#1A4F8A',color:'#fff',fontSize:12,cursor:'pointer',fontFamily:'inherit',fontWeight:500,flexShrink:0}}>Post</button>
        </div>
      </div>
    </div>
  )

  function openTask(t) {
    setSelected(t)
    setTaskComments([])
    setTaskMedia([])
    setCommentText('')
    loadTaskComments(t.id)
    loadTaskMedia(t.id)
  }

  return (
    <div>
      <div className="topbar">
        <div className="topbar-row">
          <div>
            <h1>Alligator Landing</h1>
            <p>{format(new Date(), 'EEEE, MMMM d')}</p>
          </div>
          <div className="avatar" style={{width:28,height:28,fontSize:11,background:'rgba(255,255,255,0.25)',color:'#fff'}}>
            {profile?.avatar_initials || '?'}
          </div>
        </div>
      </div>
      <div className="content">

        {/* Summary ring */}
        <div className="summary-card">
          <svg width="60" height="60" viewBox="0 0 60 60">
            <circle cx="30" cy="30" r="24" fill="none" stroke="#B5D4F4" strokeWidth="5"/>
            <circle cx="30" cy="30" r="24" fill="none" stroke="#1A4F8A" strokeWidth="5"
              strokeDasharray="150.8"
              strokeDashoffset={total > 0 ? (150.8 - (150.8 * doneCount / total)).toFixed(2) : 150.8}
              strokeLinecap="round" transform="rotate(-90 30 30)"/>
            <text x="30" y="34" textAnchor="middle" fontSize="12" fontWeight="600" fill="#0C447C">
              {doneCount}/{total}
            </text>
          </svg>
          <div>
            <div style={{fontSize:15,fontWeight:600,color:'#0C447C'}}>{doneCount} of {total} tasks done</div>
            <div style={{fontSize:12,color:'#185FA5',marginTop:2}}>{needsAttn.length>0?`${needsAttn.length} needs attention · `:''}{overdue.length} overdue · {pending.length} remaining</div>
          </div>
        </div>

        {/* I've left button — owner/admin only */}
        {(profile?.role === 'owner' || profile?.role === 'admin') && (
          <div style={{marginBottom:12}}>
            {ivedLeftSent ? (
              <div style={{background:'#EAF3DE',border:'0.5px solid #3B6D11',borderRadius:8,padding:'10px 14px',fontSize:12,color:'#3B6D11',textAlign:'center',fontWeight:500}}>
                ✓ Crew notified — departure tasks added to today's list
              </div>
            ) : (
              <button
                onClick={() => {
                  if (window.confirm('Send departure notification to Scott and Trace and add departure tasks?')) {
                    handleIveLeft(supabase, session, setIvedLeftSent, setIvedLeftLoading, loadTasks)
                  }
                }}
                disabled={ivedLeftLoading}
                style={{
                  width:'100%', padding:'11px 14px', borderRadius:8,
                  background: ivedLeftLoading ? '#ccc' : '#854F0B',
                  color:'#fff', border:'none', fontSize:13, fontWeight:600,
                  cursor: ivedLeftLoading ? 'default' : 'pointer',
                  fontFamily:'inherit', display:'flex', alignItems:'center', justifyContent:'center', gap:8
                }}>
                {ivedLeftLoading ? "Sending…" : "🚗 I've left — notify crew"}
              </button>
            )}
          </div>
        )}

        {/* Filter pills */}
        <div style={{display:'flex',gap:5,marginBottom:10,flexWrap:'wrap'}}>
          {[
            {key:'all', label:'All'},
            {key:'attention', label:'⚠ Needs attention'},
            {key:'overdue', label:'Overdue'},
            {key:'pending', label:'Today'},
            {key:'skipped', label:'Skipped'},
          ].map(f => (
            <button key={f.key} className={`filter-pill${filter===f.key?' active':''}`} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>

        {/* Error state */}
        {error && (
          <div style={{background:'#FCEBEB',borderRadius:8,padding:12,marginBottom:10,fontSize:12,color:'#A32D2D'}}>
            ⚠ {error}
          </div>
        )}

        {loading ? (
          <p style={{textAlign:'center',color:'#888',padding:'32px 0',fontSize:13}}>Loading tasks…</p>
        ) : overdue.length === 0 && pending.length === 0 && needsAttn.length === 0 && skipped.length === 0 ? (
          <div style={{textAlign:'center',padding:'48px 0'}}>
            <p style={{fontSize:32,marginBottom:10}}>✅</p>
            <p style={{fontSize:15,fontWeight:600,color:'#333',marginBottom:4}}>All caught up!</p>
            <p style={{fontSize:13,color:'#888'}}>{done.length > 0 ? `${done.length} task${done.length!==1?'s':''} completed today.` : 'No tasks due today.'}</p>
            {done.length > 0 && (
              <button onClick={() => setFilter('done')} style={{marginTop:8,padding:'6px 16px',borderRadius:20,border:'0.5px solid #ddd',background:'none',color:'#888',fontSize:12,cursor:'pointer',fontFamily:'inherit'}}>
                View completed
              </button>
            )}
          </div>
        ) : (
          <>
            {(filter === 'all' || filter === 'attention') && needsAttn.length > 0 && (
              <>
                <div className="section-label">⚠ Needs attention ({needsAttn.length})</div>
                {needsAttn.map(t => <TaskCard key={t.id} task={t} onClick={() => openTask(t)} />)}
              </>
            )}
            {(filter === 'all' || filter === 'skipped') && skipped.length > 0 && (
              <>
                <div className="section-label">Skipped ({skipped.length})</div>
                {skipped.map(t => <TaskCard key={t.id} task={t} onClick={() => openTask(t)} />)}
              </>
            )}
            {(filter === 'all' || filter === 'overdue') && overdue.length > 0 && (
              <>
                <div className="section-label">Overdue ({overdue.length})</div>
                {overdue.map(t => <TaskCard key={t.id} task={t} onClick={() => openTask(t)} />)}
              </>
            )}
            {(filter === 'all' || filter === 'pending') && pending.length > 0 && (
              <>
                <div className="section-label">Today ({pending.length})</div>
                {pending.map(t => <TaskCard key={t.id} task={t} onClick={() => openTask(t)} />)}
              </>
            )}
            {(filter === 'all') && done.length > 0 && (
              <>
                <div className="section-label">Completed ({done.length})</div>
                {done.map(t => <TaskCard key={t.id} task={t} onClick={() => openTask(t)} />)}
              </>
            )}
          </>
        )}
      </div>
    </div>
  )
}

function SignOffScreen({ selected, session, onComplete, onCancel, note, setNote, photoTaken, setPhotoTaken }) {
  const fileRef = useRef()
  const [uploading, setUploading] = useState(false)
  const [uploadedFiles, setUploadedFiles] = useState([])

  async function handleFiles(e) {
    const files = Array.from(e.target.files)
    if (!files.length) return
    setUploading(true)
    const newFiles = []
    for (const file of files) {
      const ext = file.name.split('.').pop()
      const path = `tasks/${selected.id}/${Date.now()}.${ext}`
      const { error } = await supabase.storage.from('task-photos').upload(path, file, { contentType: file.type })
      if (!error) {
        newFiles.push({ path, name: file.name, type: file.type.startsWith('video/') ? 'video' : 'image' })
      }
    }
    setUploadedFiles(prev => [...prev, ...newFiles])
    setPhotoTaken(true)
    setUploading(false)
    e.target.value = ''
  }

  return (
    <div>
      <div className="topbar">
        <button onClick={onCancel} style={{background:'none',border:'none',color:'#fff',fontSize:13,cursor:'pointer',marginBottom:10,display:'flex',alignItems:'center',gap:4}}>← Back</button>
        <h1>Sign off task</h1>
        <p>{selected.task?.title}</p>
      </div>
      <div className="content">
        <p style={{fontSize:13,color:'#666',marginBottom:12}}>Confirm completion with a photo and notes.</p>

        {/* Photo upload */}
        <input ref={fileRef} type="file" accept="image/*,video/*" multiple style={{display:'none'}} onChange={handleFiles}/>
        <div style={{marginBottom:12}}>
          {uploadedFiles.length > 0 && (
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:6,marginBottom:8}}>
              {uploadedFiles.map((f,i) => (
                <div key={i} style={{aspectRatio:'1',borderRadius:8,background:'#EAF3DE',display:'flex',alignItems:'center',justifyContent:'center',flexDirection:'column',gap:4}}>
                  <span style={{fontSize:20}}>{f.type==='video'?'🎥':'📷'}</span>
                  <span style={{fontSize:9,color:'#3B6D11',textAlign:'center',padding:'0 4px',overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap',maxWidth:'100%'}}>{f.name}</span>
                </div>
              ))}
            </div>
          )}
          <button onClick={() => fileRef.current.click()} disabled={uploading} style={{
            width:'100%',padding:12,borderRadius:8,
            border:`1.5px dashed ${photoTaken?'#3B6D11':'#ccc'}`,
            background:photoTaken?'#EAF3DE':'none',
            color:photoTaken?'#3B6D11':'#888',
            fontSize:13,cursor:'pointer',fontFamily:'inherit'
          }}>
            {uploading ? '⏳ Uploading…' : photoTaken ? `✓ ${uploadedFiles.length} file${uploadedFiles.length!==1?'s':''} attached — tap to add more` : '📷 Tap to take photo or choose from library'}
          </button>
        </div>

        <div className="form-group">
          <label className="form-label">Notes (optional)</label>
          <textarea value={note} onChange={e => setNote(e.target.value)} className="form-input" rows={3} placeholder="Any observations or issues…" style={{resize:'none'}}/>
        </div>
        <div style={{background:'#f5f5f5',borderRadius:8,padding:10,marginBottom:14,fontSize:12,color:'#666'}}>
          📍 GPS location will be recorded · {format(new Date(), 'h:mm a')}
        </div>
        <button className="btn btn-success" onClick={() => onComplete(uploadedFiles)}>✓ Confirm sign-off</button>
        <button className="btn btn-secondary" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  )
}

function TaskCard({ task, onClick }) {
  const cat = CATS[task.task?.category?.name] || { bg: '#f0f0f0', color: '#444' }
  const status = task.status
  return (
    <div className="task-card" onClick={onClick}>
      <div className="task-icon" style={{background: cat.bg, color: cat.color}}>
        {task.task?.category?.name?.charAt(0) || '?'}
      </div>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:13,fontWeight:500,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>
          {task.task?.title || 'Unknown task'}
        </div>
        <div style={{fontSize:11,color:'#666',marginTop:2}}>
          {status === 'completed' ? <span className="badge badge-done">Done</span>
          : task.status === 'needs_attention' ? <span className="badge badge-warn">⚠ Needs attention</span>
          : task.status === 'skipped' ? <span className="badge" style={{background:'#f0f0f0',color:'#888'}}>Skipped</span>
          : status === 'overdue' ? <span className="badge badge-overdue">Overdue</span>
          : <span className="badge badge-due">Due</span>}
          {task.task?.asset?.name ? ` · ${task.task.asset.name}` : ''}
          {status === 'completed' && task.completion?.profiles?.full_name ? ` · ${task.completion.profiles.full_name}` : ''}
          {task.status === 'needs_attention' && task.attention_note ? <div style={{fontSize:11,color:'#854F0B',marginTop:2}}>⚠ {task.attention_note}</div> : null}
          {task.status === 'skipped' && task.skip_note ? <div style={{fontSize:11,color:'#888',marginTop:2}}>Skipped: {task.skip_note}</div> : null}
        </div>
      </div>
      <div className={`check-btn${status==='completed'?' done':''}`}>
        {status === 'completed' && '✓'}
      </div>
    </div>
  )
}
