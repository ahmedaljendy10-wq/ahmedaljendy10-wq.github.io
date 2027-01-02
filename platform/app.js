// منصة الأستاذ أحمد الجندي — واجهة المرحلة الأولى.
(function () {
  'use strict'
  var API = '/api'
  var app = document.getElementById('app')
  var GOALS = { arabic: 'اللغة العربية', grammar: 'النحو', quran: 'القرآن الكريم', other: 'غير ذلك' }
  var state = { token: localStorage.getItem('platform.token') || '', me: null, adminExists: true }

  // ---------- أدوات ----------
  function h(tag, attrs) {
    var el = document.createElement(tag)
    var kids = Array.prototype.slice.call(arguments, 2)
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k]
      if (v == null || v === false) return
      if (k === 'class') el.className = v
      else if (k === 'text') el.textContent = v
      else if (k.slice(0, 2) === 'on') el.addEventListener(k.slice(2), v)
      else el.setAttribute(k, v === true ? '' : v)
    })
    kids.forEach(function (c) {
      if (c == null || c === false) return
      if (Array.isArray(c)) c.forEach(function (x) { if (x) el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x) })
      else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c)
    })
    return el
  }
  function show(nodes) {
    app.textContent = ''
    ;[].concat(nodes).forEach(function (n) { if (n) app.appendChild(n) })
    window.scrollTo(0, 0)
  }
  function fromTemplate(id) { return document.getElementById(id).content.cloneNode(true) }
  function date(iso) {
    if (!iso) return ''
    try { return new Date(iso).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' }) } catch (e) { return iso.slice(0, 10) }
  }
  function mb(n) {
    if (n < 1048576) return Math.max(1, Math.ceil(n / 1024)).toLocaleString('ar-EG') + ' كيلوبايت'
    return (n / 1048576).toLocaleString('ar-EG', { maximumFractionDigits: 1 }) + ' ميغابايت'
  }

  function call(method, path, body, raw) {
    var opts = { method: method, headers: {} }
    if (state.token) opts.headers.authorization = 'Bearer ' + state.token
    if (raw) { opts.body = raw; opts.headers['content-type'] = 'application/octet-stream' }
    else if (body) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json' }
    return fetch(API + path, opts).then(function (r) {
      var type = r.headers.get('content-type') || ''
      if (type.indexOf('application/json') === -1) {
        if (!r.ok) throw new Error(r.status === 404 ? 'الخادم غير متاح في هذه النسخة.' : 'تعذّر الاتصال بالخادم.')
        return r
      }
      return r.json().then(function (d) {
        if (r.status === 401 && state.token) { signOut(true) }
        if (!r.ok) throw new Error(d.error || 'حدث خطأ.')
        return d
      })
    }, function () { throw new Error('تعذّر الاتصال. تأكّد من الإنترنت وحاول مرة أخرى.') })
  }

  function formData(form) {
    var out = {}
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name) return
      if (el.type === 'radio') { if (el.checked) out[el.name] = el.value }
      else out[el.name] = el.value
    })
    return out
  }
  // يربط النموذج بطلب، ويعرض الخطأ داخله.
  function bindForm(form, action) {
    var err = form.querySelector('.err')
    var btn = form.querySelector('button[type=submit]')
    form.addEventListener('submit', function (e) {
      e.preventDefault()
      err.textContent = ''
      var missing = Array.prototype.filter.call(form.elements, function (el) { return el.required && !el.value.trim() })
      if (missing.length) { err.textContent = 'أكمل الحقول المطلوبة.'; missing[0].focus(); return }
      btn.disabled = true
      Promise.resolve().then(function () { return action(formData(form)) })
        .catch(function (x) { err.textContent = x.message })
        .then(function () { btn.disabled = false })
    })
  }

  function signIn(d) {
    state.token = d.token
    localStorage.setItem('platform.token', d.token)
    state.me = d.me
    location.hash = ''
    render()
  }
  function signOut(expired) {
    state.token = ''
    state.me = null
    localStorage.removeItem('platform.token')
    location.hash = '#login'
    render()
    if (expired) { var e = app.querySelector('#f-login .err'); if (e) e.textContent = 'انتهت الجلسة. سجِّل الدخول من جديد.' }
  }
  document.getElementById('logout').addEventListener('click', function () { signOut(false) })

  function header() {
    var who = document.getElementById('who')
    var out = document.getElementById('logout')
    var roles = { admin: 'المشرف', teacher: 'المعلّم', student: 'الطالب' }
    if (state.me) { who.textContent = state.me.name + ' (' + roles[state.me.role] + ')'; who.hidden = false; out.hidden = false }
    else { who.hidden = true; out.hidden = true }
  }

  // ---------- الشاشات قبل الدخول ----------
  function loginScreen() {
    var f = fromTemplate('t-login')
    var form = f.querySelector('#f-login')
    bindForm(form, function (d) { return call('POST', '/login', d).then(signIn) })
    var card = f.querySelector('.card')
    if (!state.adminExists) card.appendChild(h('p', { class: 'setup-link' }, h('a', { href: '#setup', text: 'إعداد حساب المشرف (مرة واحدة)' })))
    show(f)
  }
  function studentScreen() {
    var f = fromTemplate('t-student')
    bindForm(f.querySelector('#f-student'), function (d) { return call('POST', '/signup/student', d).then(signIn) })
    show(f)
  }
  function teacherScreen() {
    var f = fromTemplate('t-teacher')
    bindForm(f.querySelector('#f-teacher'), function (d) { return call('POST', '/apply/teacher', d).then(signIn) })
    show(f)
  }
  function setupScreen() {
    if (state.adminExists) { location.hash = '#login'; return }
    var f = fromTemplate('t-setup')
    bindForm(f.querySelector('#f-setup'), function (d) {
      return call('POST', '/setup-admin', d).then(function (r) { state.adminExists = true; signIn(r) })
    })
    show(f)
  }

  // ---------- الطالب ----------
  function studentHome(me) {
    var t = me.teacher
    show([
      h('section', { class: 'card' },
        h('h1', { text: 'أهلًا بك يا ' + me.name }),
        h('p', { class: 'lead', text: 'تدرس: ' + (GOALS[me.goal] || GOALS.other) + ' · البلد: ' + me.country })),
      h('section', { class: 'card' },
        h('h2', { text: 'معلّمك' }),
        t ? h('div', { class: 'row' }, h('div', { class: 'meta' }, h('b', { text: 'الأستاذ ' + t.name }), t.about ? h('span', { text: t.about }) : null))
          : h('p', { class: 'empty', text: 'لم يُحدَّد معلّمك بعد. سيختار لك المشرف معلّمًا قريبًا، وسيظهر اسمه هنا.' })),
      h('section', { class: 'card' },
        h('h2', { text: 'قريبًا في المنصة' }),
        h('p', { class: 'lead', text: 'الرسائل مع المعلّم، والواجبات، والحضور، والتنبيهات.' })),
    ])
  }

  // ---------- المعلّم ----------
  function teacherHome(me) {
    if (me.status === 'active') return teacherActive(me)
    if (me.status === 'rejected') {
      return show(h('section', { class: 'card narrow' },
        h('h1', { text: 'نتيجة طلبك' }),
        h('p', { text: 'نشكرك على اهتمامك. لم يُقبل طلبك في هذه المرة.' }),
        me.note ? h('p', { class: 'lead', text: 'ملاحظة المشرف: ' + me.note }) : null))
    }
    if (me.application.submitted) {
      return show(h('section', { class: 'card narrow' },
        h('h1', { text: 'طلبك قيد المراجعة' }),
        h('p', { text: 'وصل طلبك إلى المشرف بتاريخ ' + date(me.application.submittedAt) + '. ستظهر النتيجة هنا عند الدخول.' }),
        h('span', { class: 'badge', text: 'قيد المراجعة' })))
    }
    return teacherUpload(me)
  }

  function teacherActive(me) {
    var list = me.students || []
    show([
      h('section', { class: 'card' },
        h('h1', { text: 'أهلًا بك يا أستاذ ' + me.name }),
        h('p', { class: 'lead', text: 'يظهر هنا الطلاب الذين عيّنهم لك المشرف.' })),
      h('section', { class: 'card' },
        h('h2', { text: 'طلابك (' + list.length.toLocaleString('ar-EG') + ')' }),
        list.length ? h('ul', { class: 'list' }, list.map(function (s) {
          return h('li', { class: 'row' }, h('div', { class: 'meta' },
            h('b', { text: s.name }),
            h('span', { text: (GOALS[s.goal] || GOALS.other) + ' · ' + s.country + ' · منذ ' + date(s.since) })))
        })) : h('p', { class: 'empty', text: 'لا طلاب بعد.' })),
    ])
  }

  function teacherUpload(me) {
    var app_ = me.application
    var files = app_.files || []
    var err = h('p', { class: 'err', role: 'alert' })
    function section(kind, title, hint, accept, multiple) {
      var mine = files.filter(function (f) { return f.kind === kind })
      var input = h('input', { type: 'file', accept: accept, multiple: multiple || null, 'aria-label': title })
      var prog = h('progress', { max: 100, value: 0, hidden: true })
      input.addEventListener('change', function () {
        var list = Array.prototype.slice.call(input.files)
        if (!list.length) return
        err.textContent = ''
        input.disabled = true
        prog.hidden = false
        list.reduce(function (p, file) { return p.then(function () { return upload(kind, file, prog) }) }, Promise.resolve())
          .then(function () { return reload() }, function (x) {
            return reload(true).then(function () { var e = app.querySelector('.err'); if (e) e.textContent = x.message })
          })
      })
      return h('div', { class: 'files' },
        h('h3', { text: title }),
        h('p', { class: 'lead', text: hint }),
        mine.map(function (f) {
          return h('div', { class: 'file' },
            h('div', null, h('b', { text: f.name }), ' ', h('span', { text: mb(f.size) + (f.done ? '' : ' · لم يكتمل الرفع') })),
            h('button', { class: 'btn btn-line btn-sm', type: 'button', text: 'حذف', onclick: function () {
              call('DELETE', '/files/' + f.id).then(reload, function (x) { err.textContent = x.message })
            } }))
        }),
        input, prog)
    }
    var demoLink = h('input', { type: 'url', dir: 'ltr', placeholder: 'https://youtu.be/…', value: app_.demoLink || '', 'aria-label': 'رابط الدرس التجريبي' })
    var hasDemoFile = files.some(function (f) { return f.kind === 'demo' })
    var modeUpload = h('input', { type: 'radio', name: 'demo', value: 'upload', checked: hasDemoFile || null })
    var modeLink = h('input', { type: 'radio', name: 'demo', value: 'link', checked: !hasDemoFile || null })
    var demoUp = section('demo', 'فيديو قصير', 'حتى دقيقتين تقريبًا، بصيغة MP4 أو MOV، وبحجم لا يزيد على ٨٠ ميغابايت.', 'video/mp4,video/quicktime,video/webm,video/x-m4v,video/3gpp')
    var demoLn = h('label', null, 'رابط الدرس', demoLink, h('small', { text: 'مثل فيديو على يوتيوب «غير مُدرج».' }))
    function syncDemo() { demoUp.hidden = !modeUpload.checked; demoLn.hidden = !modeLink.checked }
    modeUpload.addEventListener('change', syncDemo); modeLink.addEventListener('change', syncDemo)
    var submit = h('button', { class: 'btn btn-green', type: 'button', text: 'إرسال الطلب إلى المشرف' })
    submit.addEventListener('click', function () {
      err.textContent = ''
      submit.disabled = true
      call('POST', '/apply/submit', { demoLink: modeLink.checked ? demoLink.value.trim() : '' })
        .then(function (d) { state.me = d.me; render() }, function (x) { err.textContent = x.message; submit.disabled = false })
    })
    show(h('section', { class: 'card narrow' },
      h('h1', { text: 'أرفق ملفات طلبك' }),
      h('p', { class: 'lead', text: 'الخطوة الأخيرة: السيرة الذاتية، والشهادات، ودرس تجريبي قصير. يمكنك الخروج والعودة لاحقًا لإكمالها.' }),
      h('div', { class: 'form' },
        section('cv', 'السيرة الذاتية', 'ملف PDF واحد، حتى ١٠ ميغابايت.', 'application/pdf'),
        section('cert', 'الشهادات', 'ملفات PDF أو صور، حتى ست شهادات، وكل ملف حتى ١٠ ميغابايت.', 'application/pdf,image/jpeg,image/png,image/webp', true),
        h('fieldset', { class: 'fset' }, h('legend', { text: 'الدرس التجريبي' }),
          h('label', { class: 'inline' }, modeUpload, ' رفع فيديو قصير'),
          h('label', { class: 'inline' }, modeLink, ' وضع رابط')),
        demoUp, demoLn, err, submit)))
    syncDemo()
  }

  function upload(kind, file, prog) {
    return call('POST', '/files/start', { kind: kind, name: file.name, type: file.type, size: file.size }).then(function (s) {
      var i = 0
      function next() {
        if (i >= s.chunks) return Promise.resolve()
        var part = file.slice(i * s.chunkSize, Math.min(file.size, (i + 1) * s.chunkSize))
        return call('PUT', '/files/' + s.id + '/' + i, null, part).then(function () {
          i++
          prog.value = Math.round((i / s.chunks) * 100)
          return next()
        })
      }
      return next()
    })
  }

  function reload(quiet) {
    return call('GET', '/me').then(function (d) { state.me = d.me; render() }, function (x) { if (!quiet) alertBox(x.message) })
  }
  function alertBox(msg) { show(h('section', { class: 'card narrow' }, h('p', { class: 'err', text: msg }))) }

  // ---------- المشرف ----------
  function adminHome() {
    show(h('p', { class: 'loading', text: 'جارٍ تحميل لوحة المشرف…' }))
    call('GET', '/admin/overview').then(function (d) {
      var c = d.counts
      var tOptions = function (selected) {
        return [h('option', { value: '', text: 'اختر المعلّم' })].concat(d.teachers.map(function (t) {
          return h('option', { value: t.id, selected: t.id === selected || null, text: t.name + ' (' + t.students.toLocaleString('ar-EG') + ')' })
        }))
      }
      function assignRow(s, label) {
        var sel = h('select', { 'aria-label': 'معلّم ' + s.name }, tOptions(s.teacherId))
        var msg = h('span', { class: 'okmsg' })
        var btn = h('button', { class: 'btn btn-gold btn-sm', type: 'button', text: label })
        btn.addEventListener('click', function () {
          if (!sel.value && label === 'عيِّن') { msg.textContent = 'اختر معلّمًا أولًا.'; return }
          btn.disabled = true
          call('POST', '/admin/assign', { studentId: s.id, teacherId: sel.value || null }).then(adminHome, function (x) { msg.textContent = x.message; btn.disabled = false })
        })
        return h('li', { class: 'row' },
          h('div', { class: 'meta' }, h('b', { text: s.name }),
            h('span', { text: (GOALS[s.goal] || GOALS.other) + ' · ' + s.country + ' · ' + s.email + ' · سجّل ' + date(s.created) }),
            s.notes ? h('span', { text: 'ملاحظاته: ' + s.notes }) : null),
          h('div', { class: 'acts' }, sel, btn, msg))
      }
      var unassigned = d.students.filter(function (s) { return !s.teacherId })
      var assigned = d.students.filter(function (s) { return s.teacherId })
      show([
        h('section', { class: 'card' }, h('h1', { text: 'لوحة المشرف' }),
          h('div', { class: 'stats' },
            stat(c.students, 'طالبًا'), stat(c.teachers, 'معلّمًا معتمدًا'), stat(c.pending, 'طلبات معلّمين في الانتظار'), stat(c.unassigned, 'طلاب بلا معلّم'))),
        h('section', { class: 'card', id: 'apps' }, h('h2', { text: 'طلبات المعلّمين الجديدة' }),
          d.applications.length ? h('ul', { class: 'list' }, d.applications.map(function (a) {
            return h('li', { class: 'row' },
              h('div', { class: 'meta' }, h('b', { text: a.name }), h('span', { text: a.subjects + ' · وصل ' + date(a.submittedAt) })),
              h('div', { class: 'acts' }, h('button', { class: 'btn btn-green btn-sm', type: 'button', text: 'اعرض الطلب', onclick: function () { applicationView(a.id) } })))
          })) : h('p', { class: 'empty', text: 'لا طلبات جديدة.' })),
        h('section', { class: 'card' }, h('h2', { text: 'طلاب جدد في انتظار التوزيع' }),
          d.teachers.length ? null : h('p', { class: 'lead', text: 'وافق على معلّم واحد على الأقل لتتمكّن من التوزيع.' }),
          unassigned.length ? h('ul', { class: 'list' }, unassigned.map(function (s) { return assignRow(s, 'عيِّن') })) : h('p', { class: 'empty', text: 'كل الطلاب لهم معلّمون.' })),
        h('section', { class: 'card' }, h('h2', { text: 'المعلّمون المعتمدون' }),
          d.teachers.length ? h('ul', { class: 'list' }, d.teachers.map(function (t) {
            return h('li', { class: 'row' }, h('div', { class: 'meta' }, h('b', { text: t.name }), h('span', { text: t.subjects + ' · ' + t.email })),
              h('span', { class: 'badge ok', text: t.students.toLocaleString('ar-EG') + ' طالب' }))
          })) : h('p', { class: 'empty', text: 'لا معلّمين معتمدين بعد.' })),
        assigned.length ? h('section', { class: 'card' }, h('h2', { text: 'الطلاب ومعلّموهم' }),
          h('p', { class: 'lead', text: 'لتغيير معلّم طالب، اختر معلّمًا آخر واضغط «غيِّر». ولإلغاء التعيين اختر «اختر المعلّم».' }),
          h('ul', { class: 'list' }, assigned.map(function (s) { return assignRow(s, 'غيِّر') }))) : null,
      ])
    }, function (x) { alertBox(x.message) })
  }
  function stat(n, label) { return h('div', { class: 'stat' }, h('b', { text: Number(n).toLocaleString('ar-EG') }), h('span', { text: label })) }

  function applicationView(id) {
    show(h('p', { class: 'loading', text: 'جارٍ فتح الطلب…' }))
    call('GET', '/admin/application/' + id).then(function (d) {
      var a = d.application
      var viewer = h('div', { class: 'viewer' })
      var err = h('p', { class: 'err', role: 'alert' })
      var note = h('textarea', { rows: 2, maxlength: 500, 'aria-label': 'ملاحظة للمعلّم' })
      function decide(decision, btn) {
        btn.disabled = true
        call('POST', '/admin/application/' + id + '/decide', { decision: decision, note: note.value }).then(adminHome, function (x) { err.textContent = x.message; btn.disabled = false })
      }
      var yes = h('button', { class: 'btn btn-green', type: 'button', text: 'وافِق' })
      var no = h('button', { class: 'btn btn-danger', type: 'button', text: 'ارفض' })
      yes.addEventListener('click', function () { decide('approve', yes) })
      no.addEventListener('click', function () { decide('reject', no) })
      var kinds = { cv: 'السيرة الذاتية', cert: 'شهادة', demo: 'الدرس التجريبي (فيديو)' }
      show([
        h('section', { class: 'card' },
          h('a', { class: 'back', href: '#', text: 'رجوع إلى لوحة المشرف', onclick: function (e) { e.preventDefault(); adminHome() } }),
          h('h1', { text: 'طلب: ' + a.name }),
          h('dl', { class: 'facts' },
            h('dt', { text: 'البريد' }), h('dd', { text: a.email, dir: 'ltr' }),
            h('dt', { text: 'البلد' }), h('dd', { text: a.country }),
            h('dt', { text: 'ما يدرّسه' }), h('dd', { text: a.subjects }),
            h('dt', { text: 'الخبرة' }), h('dd', { text: a.experience }),
            h('dt', { text: 'نبذة' }), h('dd', { text: a.about }),
            h('dt', { text: 'وصل' }), h('dd', { text: date(a.submittedAt) }))),
        h('section', { class: 'card' }, h('h2', { text: 'الملفات' }),
          h('div', { class: 'files' },
            a.files.map(function (f) {
              return h('div', { class: 'file' }, h('div', null, h('b', { text: kinds[f.kind] }), ' ', h('span', { text: f.name + ' · ' + mb(f.size) })),
                h('button', { class: 'btn btn-line btn-sm', type: 'button', text: 'افتح', onclick: function (e) { openFile(f, viewer, e.currentTarget) } }))
            }),
            a.demoLink ? h('div', { class: 'file' }, h('div', null, h('b', { text: 'الدرس التجريبي (رابط)' }), ' ', h('span', { text: a.demoLink, dir: 'ltr' })),
              h('a', { class: 'btn btn-line btn-sm', href: a.demoLink, target: '_blank', rel: 'noopener noreferrer', text: 'افتح الرابط' })) : null),
          viewer),
        h('section', { class: 'card' }, h('h2', { text: 'القرار' }),
          h('label', { class: 'form' }, 'ملاحظة للمعلّم (اختياري)', note),
          err, h('div', { class: 'acts row' }, yes, no)),
      ])
    }, function (x) { alertBox(x.message) })
  }

  // يجمع أجزاء الملف ثم يعرضه داخل الصفحة.
  function openFile(f, viewer, btn) {
    viewer.textContent = ''
    var prog = h('progress', { max: 100, value: 0 })
    viewer.appendChild(prog)
    btn.disabled = true
    call('GET', '/files/' + f.id).then(function (d) {
      var parts = []
      var i = 0
      function next() {
        if (i >= d.file.chunks) return Promise.resolve()
        return call('GET', '/files/' + f.id + '/' + i).then(function (r) { return r.arrayBuffer() }).then(function (b) {
          parts.push(b); i++; prog.value = Math.round(i / d.file.chunks * 100); return next()
        })
      }
      return next().then(function () {
        var url = URL.createObjectURL(new Blob(parts, { type: d.file.type }))
        viewer.textContent = ''
        var t = d.file.type
        if (t.indexOf('video/') === 0) viewer.appendChild(h('video', { src: url, controls: true, playsinline: true }))
        else if (t.indexOf('image/') === 0) viewer.appendChild(h('img', { src: url, alt: f.name }))
        else viewer.appendChild(h('iframe', { src: url, title: f.name }))
        viewer.appendChild(h('p', null, h('a', { href: url, download: f.name, text: 'تنزيل الملف' })))
        viewer.scrollIntoView({ behavior: 'smooth', block: 'start' })
      })
    }).catch(function (x) { viewer.textContent = ''; viewer.appendChild(h('p', { class: 'err', text: x.message })) })
      .then(function () { btn.disabled = false })
  }

  // ---------- التوجيه ----------
  function render() {
    header()
    var route = location.hash.replace('#', '')
    if (state.me) {
      if (state.me.role === 'admin') return adminHome()
      if (state.me.role === 'teacher') return teacherHome(state.me)
      return studentHome(state.me)
    }
    if (route === 'student') return studentScreen()
    if (route === 'teacher') return teacherScreen()
    if (route === 'setup') return setupScreen()
    return loginScreen()
  }
  window.addEventListener('hashchange', function () { if (!state.me) render() })

  function start() {
    call('GET', '/status').then(function (s) { state.adminExists = s.adminExists }, function () {})
      .then(function () { return state.token ? call('GET', '/me').then(function (d) { state.me = d.me }, function () {}) : null })
      .then(render)
  }
  start()
})()
