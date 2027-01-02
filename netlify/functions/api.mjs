// خادم منصة الأستاذ أحمد الجندي — المرحلة الأولى.
// الحسابات (طالب، معلّم، مشرف)، طلبات المعلّمين بملفاتها، وتوزيع الطلاب على المعلّمين.
// التخزين في Netlify Blobs (مخزن "platform")، ولا شيء هنا يلمس بيانات أخرى.
import { getStore } from '@netlify/blobs'
import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHmac, createHash } from 'node:crypto'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)
const CHUNK = 4 * 1024 * 1024 // أقصى حجم لقطعة الرفع
const LIMITS = {
  cv: { max: 10 * 1024 * 1024, types: ['application/pdf'], count: 1 },
  cert: { max: 10 * 1024 * 1024, types: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], count: 6 },
  demo: { max: 80 * 1024 * 1024, types: ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v', 'video/3gpp'], count: 1 },
}
const GOALS = ['arabic', 'quran', 'grammar', 'other']

let storeCache
function store() {
  if (!storeCache) storeCache = getStore({ name: 'platform', consistency: 'strong' })
  return storeCache
}

// ---------- أدوات عامة ----------
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } })
const fail = (status, message) => json({ error: message }, status)
class HttpError extends Error { constructor(status, message) { super(message); this.status = status } }
const bad = (m) => { throw new HttpError(400, m) }

function str(v, max, label, required = true) {
  const s = typeof v === 'string' ? v.trim() : ''
  if (required && !s) bad(`حقل «${label}» مطلوب.`)
  if (s.length > max) bad(`حقل «${label}» أطول من المسموح.`)
  return s
}
function email(v) {
  const e = str(v, 200, 'البريد الإلكتروني').toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)) bad('البريد الإلكتروني غير صحيح.')
  return e
}
function password(v) {
  if (typeof v !== 'string' || v.length < 8) bad('كلمة المرور ثمانية أحرف على الأقل.')
  if (v.length > 200) bad('كلمة المرور أطول من المسموح.')
  return v
}
const emailKey = (e) => `email/${createHash('sha256').update(e).digest('hex')}`

async function hashPassword(pw) {
  const salt = randomBytes(16)
  const hash = await scryptAsync(pw, salt, 64)
  return { salt: salt.toString('base64'), hash: Buffer.from(hash).toString('base64') }
}
async function checkPassword(pw, rec) {
  if (!rec?.salt) return false
  const hash = await scryptAsync(pw, Buffer.from(rec.salt, 'base64'), 64)
  const want = Buffer.from(rec.hash, 'base64')
  return want.length === hash.length && timingSafeEqual(Buffer.from(hash), want)
}

async function secret() {
  const s = store()
  let v = await s.get('cfg/secret')
  if (!v) {
    await s.set('cfg/secret', randomBytes(32).toString('hex'), { onlyIfNew: true })
    v = await s.get('cfg/secret')
  }
  return v
}
const b64u = (b) => Buffer.from(b).toString('base64url')
async function makeToken(uid) {
  const body = b64u(JSON.stringify({ uid, exp: Date.now() + 30 * 24 * 3600 * 1000 }))
  const sig = createHmac('sha256', await secret()).update(body).digest('base64url')
  return `${body}.${sig}`
}
async function readToken(req) {
  const h = req.headers.get('authorization') || ''
  const t = h.startsWith('Bearer ') ? h.slice(7) : ''
  const [body, sig] = t.split('.')
  if (!body || !sig) return null
  const want = createHmac('sha256', await secret()).update(body).digest('base64url')
  if (want.length !== sig.length || !timingSafeEqual(Buffer.from(want), Buffer.from(sig))) return null
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString())
    if (!p.uid || p.exp < Date.now()) return null
    return p.uid
  } catch { return null }
}

const getUser = (id) => store().get(`users/${id}`, { type: 'json' })
const putUser = (u) => store().setJSON(`users/${u.id}`, u)
async function allUsers() {
  const { blobs } = await store().list({ prefix: 'users/' })
  const list = await Promise.all(blobs.map((b) => store().get(b.key, { type: 'json' })))
  return list.filter(Boolean)
}

async function me(req) {
  const uid = await readToken(req)
  const u = uid ? await getUser(uid) : null
  if (!u) throw new HttpError(401, 'انتهت الجلسة. سجِّل الدخول من جديد.')
  return u
}
async function admin(req) {
  const u = await me(req)
  if (u.role !== 'admin') throw new HttpError(403, 'هذه الصفحة للمشرف وحده.')
  return u
}

// إنشاء حساب جديد مع حجز البريد حتى لا يتكرر.
async function createAccount(fields, pw) {
  const id = randomUUID()
  const { modified } = await store().set(emailKey(fields.email), id, { onlyIfNew: true })
  if (!modified) bad('هذا البريد مسجَّل من قبل. سجِّل الدخول بدلًا من إنشاء حساب جديد.')
  const user = { id, ...fields, pass: await hashPassword(pw), created: new Date().toISOString() }
  await putUser(user)
  return user
}

// ---------- ما يراه كل دور ----------
const fileInfo = (f) => ({ id: f.id, kind: f.kind, name: f.name, type: f.type, size: f.size, done: !!f.done })
async function filesOf(u) {
  const ids = u.application?.files || []
  const list = await Promise.all(ids.map((id) => store().get(`files/${id}/meta`, { type: 'json' })))
  return list.filter(Boolean).map(fileInfo)
}

async function view(u) {
  const base = { id: u.id, role: u.role, status: u.status, name: u.name, email: u.email }
  if (u.role === 'student') {
    const t = u.teacherId ? await getUser(u.teacherId) : null
    return {
      ...base, country: u.country, goal: u.goal,
      teacher: t && t.role === 'teacher' && t.status === 'active' ? { name: t.name, about: t.application?.about || '' } : null,
    }
  }
  if (u.role === 'teacher') {
    const out = { ...base, application: { ...(u.application || {}), files: await filesOf(u) }, note: u.decisionNote || '' }
    if (u.status === 'active') {
      const students = (await allUsers()).filter((s) => s.role === 'student' && s.teacherId === u.id)
      out.students = students.map((s) => ({ id: s.id, name: s.name, country: s.country, goal: s.goal, since: s.assignedAt || s.created }))
    }
    return out
  }
  return base
}

// ---------- المسارات ----------
const routes = []
const on = (method, pattern, fn) => routes.push({ method, re: new RegExp(`^${pattern}$`), fn })

on('GET', '/api/status', async () => json({ adminExists: !!(await store().get('cfg/admin')) }))

// أول مشرف: لا يُنشأ إلا مرة واحدة، ولا يُنشأ إلا من داخل معاينة محمية بدخول فريق Netlify.
on('POST', '/api/setup-admin', async (req, ctx, body) => {
  const local = ctx.deploy?.context === 'dev'
  if (!ctx.user && !local) throw new HttpError(403, 'إنشاء حساب المشرف متاح فقط وأنت مسجَّل الدخول في حساب Netlify الخاص بالموقع.')
  if (await store().get('cfg/admin')) throw new HttpError(409, 'حساب المشرف موجود بالفعل.')
  const fields = { role: 'admin', status: 'active', name: str(body.name, 100, 'الاسم'), email: email(body.email) }
  const pw = password(body.password)
  const { modified } = await store().set('cfg/admin', 'pending', { onlyIfNew: true })
  if (!modified) throw new HttpError(409, 'حساب المشرف موجود بالفعل.')
  try {
    const u = await createAccount(fields, pw)
    await store().set('cfg/admin', u.id)
    return json({ token: await makeToken(u.id), me: await view(u) })
  } catch (e) {
    await store().delete('cfg/admin')
    throw e
  }
})

on('POST', '/api/signup/student', async (req, ctx, body) => {
  const goal = GOALS.includes(body.goal) ? body.goal : 'other'
  const fields = {
    role: 'student', status: 'active', name: str(body.name, 100, 'الاسم'), email: email(body.email),
    country: str(body.country, 80, 'البلد'), goal, notes: str(body.notes, 1000, 'ملاحظات', false), teacherId: null,
  }
  const u = await createAccount(fields, password(body.password))
  return json({ token: await makeToken(u.id), me: await view(u) })
})

on('POST', '/api/apply/teacher', async (req, ctx, body) => {
  const application = {
    country: str(body.country, 80, 'البلد'),
    subjects: str(body.subjects, 300, 'ما تدرّسه'),
    experience: str(body.experience, 80, 'سنوات الخبرة'),
    about: str(body.about, 2000, 'نبذة عنك'),
    demoLink: '', files: [], submitted: false,
  }
  const fields = { role: 'teacher', status: 'pending', name: str(body.name, 100, 'الاسم'), email: email(body.email), application }
  const u = await createAccount(fields, password(body.password))
  return json({ token: await makeToken(u.id), me: await view(u) })
})

on('POST', '/api/login', async (req, ctx, body) => {
  const e = email(body.email)
  const id = await store().get(emailKey(e))
  const u = id ? await getUser(id) : null
  if (!u || !(await checkPassword(String(body.password || ''), u.pass))) throw new HttpError(401, 'البريد أو كلمة المرور غير صحيحين.')
  return json({ token: await makeToken(u.id), me: await view(u) })
})

on('GET', '/api/me', async (req) => json({ me: await view(await me(req)) }))

// ---------- رفع ملفات طلب المعلّم ----------
function editableApplication(u) {
  if (u.role !== 'teacher' || u.status !== 'pending' || u.application?.submitted) throw new HttpError(403, 'لا يمكن تعديل الطلب الآن.')
}

on('POST', '/api/files/start', async (req, ctx, body) => {
  const u = await me(req)
  editableApplication(u)
  const kind = body.kind
  const lim = LIMITS[kind]
  if (!lim) bad('نوع الملف غير معروف.')
  const size = Number(body.size)
  const type = String(body.type || '')
  if (!lim.types.includes(type)) bad(kind === 'demo' ? 'الفيديو يكون بصيغة MP4 أو MOV أو WebM.' : kind === 'cv' ? 'السيرة الذاتية تكون ملف PDF.' : 'الشهادة تكون PDF أو صورة.')
  if (!(size > 0) || size > lim.max) bad(`حجم الملف أكبر من ${Math.round(lim.max / 1048576)} ميغابايت.`)
  const existing = await filesOf(u)
  const same = existing.filter((f) => f.kind === kind)
  if (same.length >= lim.count) {
    if (lim.count === 1) { // يحلّ الملف الجديد محل القديم
      await removeFile(u, same[0].id)
    } else bad('وصلت إلى أقصى عدد من الشهادات.')
  }
  const id = randomUUID()
  const meta = { id, owner: u.id, kind, name: str(body.name, 200, 'اسم الملف'), type, size, chunks: Math.ceil(size / CHUNK), done: false, created: new Date().toISOString() }
  await store().setJSON(`files/${id}/meta`, meta)
  u.application.files = [...(u.application.files || []), id]
  await putUser(u)
  return json({ id, chunkSize: CHUNK, chunks: meta.chunks })
})

async function removeFile(u, id) {
  const meta = await store().get(`files/${id}/meta`, { type: 'json' })
  if (meta) for (let i = 0; i < meta.chunks; i++) await store().delete(`files/${id}/${i}`)
  await store().delete(`files/${id}/meta`)
  u.application.files = (u.application.files || []).filter((f) => f !== id)
}

on('DELETE', '/api/files/([\\w-]+)', async (req, ctx, body, [id]) => {
  const u = await me(req)
  editableApplication(u)
  if (!(u.application.files || []).includes(id)) throw new HttpError(404, 'الملف غير موجود.')
  await removeFile(u, id)
  await putUser(u)
  return json({ ok: true })
})

on('PUT', '/api/files/([\\w-]+)/(\\d+)', async (req, ctx, body, [id, n]) => {
  const u = await me(req)
  editableApplication(u)
  const meta = await store().get(`files/${id}/meta`, { type: 'json' })
  const i = Number(n)
  if (!meta || meta.owner !== u.id) throw new HttpError(404, 'الملف غير موجود.')
  if (i >= meta.chunks) bad('رقم القطعة غير صحيح.')
  const buf = await req.arrayBuffer()
  const expected = i === meta.chunks - 1 ? meta.size - i * CHUNK : CHUNK
  if (buf.byteLength !== expected) bad('حجم القطعة غير صحيح.')
  await store().set(`files/${id}/${i}`, buf)
  if (i === meta.chunks - 1) {
    const { blobs } = await store().list({ prefix: `files/${id}/` })
    const have = blobs.filter((b) => /\/\d+$/.test(b.key)).length
    if (have === meta.chunks) { meta.done = true; await store().setJSON(`files/${id}/meta`, meta) }
  }
  return json({ ok: true, done: meta.done })
})

// قراءة الملف: لصاحبه وللمشرف فقط، قطعةً قطعة.
async function fileFor(req, id) {
  const u = await me(req)
  const meta = await store().get(`files/${id}/meta`, { type: 'json' })
  if (!meta || (u.role !== 'admin' && meta.owner !== u.id)) throw new HttpError(404, 'الملف غير موجود.')
  return meta
}
on('GET', '/api/files/([\\w-]+)', async (req, ctx, body, [id]) => {
  const meta = await fileFor(req, id)
  return json({ file: { ...fileInfo(meta), chunks: meta.chunks } })
})
on('GET', '/api/files/([\\w-]+)/(\\d+)', async (req, ctx, body, [id, n]) => {
  const meta = await fileFor(req, id)
  const data = await store().get(`files/${id}/${Number(n)}`, { type: 'arrayBuffer' })
  if (!data) throw new HttpError(404, 'الجزء غير موجود.')
  return new Response(data, { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-file-type': meta.type } })
})

on('POST', '/api/apply/submit', async (req, ctx, body) => {
  const u = await me(req)
  editableApplication(u)
  const files = await filesOf(u)
  const link = str(body.demoLink, 500, 'رابط الدرس التجريبي', false)
  if (link && !/^https:\/\/\S+$/.test(link)) bad('الرابط يبدأ بـ https://')
  if (!files.some((f) => f.kind === 'cv' && f.done)) bad('ارفع السيرة الذاتية أولًا.')
  if (!files.some((f) => f.kind === 'cert' && f.done)) bad('ارفع شهادة واحدة على الأقل.')
  if (!link && !files.some((f) => f.kind === 'demo' && f.done)) bad('أضف الدرس التجريبي: فيديو قصير أو رابط.')
  u.application.demoLink = link
  u.application.submitted = true
  u.application.submittedAt = new Date().toISOString()
  await putUser(u)
  return json({ me: await view(u) })
})

// ---------- المشرف ----------
on('GET', '/api/admin/overview', async (req) => {
  await admin(req)
  const users = await allUsers()
  const teachers = users.filter((u) => u.role === 'teacher')
  const active = teachers.filter((t) => t.status === 'active')
  const students = users.filter((u) => u.role === 'student')
  const name = Object.fromEntries(active.map((t) => [t.id, t.name]))
  const count = (id) => students.filter((s) => s.teacherId === id).length
  const apps = teachers.filter((t) => t.status === 'pending' && t.application?.submitted)
  return json({
    counts: { students: students.length, teachers: active.length, pending: apps.length, unassigned: students.filter((s) => !name[s.teacherId]).length },
    applications: apps.sort((a, b) => (a.application.submittedAt < b.application.submittedAt ? -1 : 1))
      .map((t) => ({ id: t.id, name: t.name, email: t.email, subjects: t.application.subjects, submittedAt: t.application.submittedAt })),
    teachers: active.map((t) => ({ id: t.id, name: t.name, email: t.email, subjects: t.application?.subjects || '', students: count(t.id) })),
    students: students.sort((a, b) => (a.created < b.created ? 1 : -1))
      .map((s) => ({ id: s.id, name: s.name, email: s.email, country: s.country, goal: s.goal, notes: s.notes || '', created: s.created, teacherId: name[s.teacherId] ? s.teacherId : null })),
    rejected: teachers.filter((t) => t.status === 'rejected').length,
  })
})

on('GET', '/api/admin/application/([\\w-]+)', async (req, ctx, body, [id]) => {
  await admin(req)
  const t = await getUser(id)
  if (!t || t.role !== 'teacher') throw new HttpError(404, 'الطلب غير موجود.')
  return json({ application: { id: t.id, name: t.name, email: t.email, status: t.status, ...t.application, files: await filesOf(t) } })
})

on('POST', '/api/admin/application/([\\w-]+)/decide', async (req, ctx, body, [id]) => {
  await admin(req)
  const t = await getUser(id)
  if (!t || t.role !== 'teacher' || t.status !== 'pending' || !t.application?.submitted) throw new HttpError(404, 'الطلب غير موجود أو تمت مراجعته.')
  if (!['approve', 'reject'].includes(body.decision)) bad('القرار غير معروف.')
  t.status = body.decision === 'approve' ? 'active' : 'rejected'
  t.decisionNote = str(body.note, 500, 'ملاحظة', false)
  t.decidedAt = new Date().toISOString()
  await putUser(t)
  return json({ ok: true, status: t.status })
})

on('POST', '/api/admin/assign', async (req, ctx, body) => {
  await admin(req)
  const s = await getUser(String(body.studentId || ''))
  if (!s || s.role !== 'student') throw new HttpError(404, 'الطالب غير موجود.')
  if (body.teacherId) {
    const t = await getUser(String(body.teacherId))
    if (!t || t.role !== 'teacher' || t.status !== 'active') bad('المعلّم غير موجود أو لم تتم الموافقة عليه.')
    s.teacherId = t.id
    s.assignedAt = new Date().toISOString()
  } else {
    s.teacherId = null
    s.assignedAt = null
  }
  await putUser(s)
  return json({ ok: true })
})

// ---------- نقطة الدخول ----------
export default async (req, ctx) => {
  const path = new URL(req.url).pathname.replace(/\/+$/, '')
  for (const r of routes) {
    if (r.method !== req.method) continue
    const m = path.match(r.re)
    if (!m) continue
    try {
      let body = {}
      if (req.method === 'POST' && (req.headers.get('content-type') || '').includes('application/json')) {
        try { body = await req.json() } catch { return fail(400, 'الطلب غير مقروء.') }
        if (!body || typeof body !== 'object') body = {}
      }
      return await r.fn(req, ctx || {}, body, m.slice(1))
    } catch (e) {
      if (e instanceof HttpError) return fail(e.status, e.message)
      console.error(e)
      return fail(500, 'حدث خطأ في الخادم. حاول مرة أخرى بعد قليل.')
    }
  }
  return fail(404, 'غير موجود.')
}

export const config = { path: '/api/*' }
