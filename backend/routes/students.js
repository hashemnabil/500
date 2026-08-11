const express = require('express');
const { nanoid } = require('nanoid');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

function canEditStudent(user, student) {
  if (user.role === 'admin') return true;
  if (user.role === 'teacher' && student.teacherId === user.id) return true;
  return false;
}

const today = () => new Date().toISOString().slice(0, 10);

// Lazily lift any suspension whose duration has passed. Runs on every read
// so the "مفصول" badge disappears on its own once the period ends.
function expireOldSuspensions() {
  const t = today();
  db.students.all().forEach(s => {
    if (s.suspension && s.suspension.endDate && s.suspension.endDate < t) {
      db.students.update(s.id, { suspension: null });
    }
  });
}

// List students — scoped by role
router.get('/', requireAuth, (req, res) => {
  expireOldSuspensions();
  const u = req.user;
  if (u.role === 'admin' || u.role === 'exam') return res.json(db.students.all());
  if (u.role === 'teacher') return res.json(db.students.byTeacher(u.id));
  if (u.role === 'parent') return res.json(u.studentId ? [db.students.byId(u.studentId)].filter(Boolean) : []);
  res.json([]);
});

// Create a student (teacher -> assigns self; admin -> must specify teacherId)
router.post('/', requireAuth, requireRole('admin', 'teacher'), (req, res) => {
  const b = req.body || {};
  if (!b.fullName || !b.nationalId) {
    return res.status(400).json({ error: 'الاسم الرباعي ورقم الهوية مطلوبان' });
  }
  let teacherId, teacherName;
  if (req.user.role === 'teacher') {
    teacherId = req.user.id;
    teacherName = req.user.name;
  } else {
    if (!b.teacherId) return res.status(400).json({ error: 'الرجاء اختيار المحفّظ المسؤول' });
    const teacher = db.users.findById(b.teacherId);
    if (!teacher || teacher.role !== 'teacher') return res.status(400).json({ error: 'المحفّظ المحدد غير موجود' });
    teacherId = teacher.id;
    teacherName = teacher.name;
  }
  const student = db.students.insert({
    id: 's_' + nanoid(10),
    fullName: b.fullName,
    nationalId: b.nationalId,
    fatherNationalId: b.fatherNationalId || '',
    phone: b.phone || '',
    age: b.age || '',
    birthDate: b.birthDate || '',
    lastMemorization: b.lastMemorization || '',
    level: b.level || 'مبتدئ',
    teacherId, teacherName,
    attendance: {},
    examStatus: 'none',
    examRequest: null,
    examResult: null,
    suspension: null,
    suspensionRequest: null,
    classTransferRequest: null,
    createdAt: new Date().toISOString()
  });
  res.status(201).json(student);
});

// Update a student's core info (owning teacher or admin). Admin may also reassign teacher.
router.put('/:id', requireAuth, (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!canEditStudent(req.user, student)) return res.status(403).json({ error: 'لا تملك صلاحية تعديل هذا الطالب' });
  const b = req.body || {};
  const patch = {};
  ['fullName', 'nationalId', 'fatherNationalId', 'phone', 'age', 'birthDate', 'lastMemorization', 'level']
    .forEach(k => { if (b[k] !== undefined) patch[k] = b[k]; });
  if (req.user.role === 'admin' && b.teacherId) {
    const teacher = db.users.findById(b.teacherId);
    if (teacher && teacher.role === 'teacher') { patch.teacherId = teacher.id; patch.teacherName = teacher.name; }
  }
  const updated = db.students.update(req.params.id, patch);
  res.json(updated);
});

// Delete a student (owning teacher or admin)
router.delete('/:id', requireAuth, (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!canEditStudent(req.user, student)) return res.status(403).json({ error: 'لا تملك صلاحية حذف هذا الطالب' });
  db.students.remove(req.params.id);
  res.json({ ok: true });
});

// Mark attendance for one day
router.post('/:id/attendance', requireAuth, (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!canEditStudent(req.user, student)) return res.status(403).json({ error: 'لا تملك صلاحية تسجيل حضور هذا الطالب' });
  const { date, status } = req.body || {};
  if (!date || !['present', 'absent'].includes(status)) {
    return res.status(400).json({ error: 'بيانات الحضور غير صالحة' });
  }
  const attendance = Object.assign({}, student.attendance, { [date]: status });
  const updated = db.students.update(req.params.id, { attendance });
  res.json(updated);
});

// Transfer a student to the exam committee
router.post('/:id/transfer', requireAuth, requireRole('admin', 'teacher'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!canEditStudent(req.user, student)) return res.status(403).json({ error: 'لا تملك صلاحية تحويل هذا الطالب' });
  const { juz, hizb, note } = req.body || {};
  const updated = db.students.update(req.params.id, {
    examStatus: 'pending',
    examRequest: { juz, hizb, note: note || '', date: today() },
    examResult: null
  });
  res.json(updated);
});

// Exam committee (or admin) sets the day/time the student will sit the exam,
// while the student stays in the waiting list (examStatus stays 'pending')
router.post('/:id/schedule-exam', requireAuth, requireRole('admin', 'exam'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (student.examStatus !== 'pending' || !student.examRequest) {
    return res.status(400).json({ error: 'هذا الطالب ليس في قائمة انتظار الاختبار' });
  }
  const { scheduledDate, scheduledTime } = req.body || {};
  if (!scheduledDate) return res.status(400).json({ error: 'الرجاء تحديد تاريخ الاختبار' });
  const examRequest = Object.assign({}, student.examRequest, { scheduledDate, scheduledTime: scheduledTime || '' });
  const updated = db.students.update(req.params.id, { examRequest });
  res.json(updated);
});

// Exam committee records a result
router.post('/:id/exam-result', requireAuth, requireRole('admin', 'exam'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  const { score, level, note } = req.body || {};
  if (score === undefined || score === '') return res.status(400).json({ error: 'الرجاء إدخال العلامة' });
  const updated = db.students.update(req.params.id, {
    examStatus: 'done',
    examResult: { score, level, note: note || '', date: today() }
  });
  res.json(updated);
});

/* ---------------- Suspension ("فصل") workflow ---------------- */

// Teacher requests a student's suspension, with a reason, for admin to review
router.post('/:id/suspension-request', requireAuth, requireRole('admin', 'teacher'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!canEditStudent(req.user, student)) return res.status(403).json({ error: 'لا تملك صلاحية تقديم هذا الطلب' });
  const { reason } = req.body || {};
  if (!reason || !reason.trim()) return res.status(400).json({ error: 'الرجاء ذكر سبب الفصل' });
  const updated = db.students.update(req.params.id, {
    suspensionRequest: {
      reason: reason.trim(),
      requestedByTeacherId: req.user.id,
      requestedByTeacherName: req.user.name,
      date: today(),
      status: 'pending'
    }
  });
  res.json(updated);
});

// Admin approves or rejects a pending suspension request. On approval, admin sets the duration.
router.post('/:id/suspension-decision', requireAuth, requireRole('admin'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!student.suspensionRequest || student.suspensionRequest.status !== 'pending') {
    return res.status(400).json({ error: 'لا يوجد طلب فصل بانتظار المراجعة لهذا الطالب' });
  }
  const { approve, durationDays } = req.body || {};
  let updated;
  if (approve) {
    const days = parseInt(durationDays, 10);
    if (!days || days < 1) return res.status(400).json({ error: 'الرجاء تحديد مدة فصل صحيحة (بالأيام)' });
    const start = today();
    const end = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    updated = db.students.update(req.params.id, {
      suspension: { reason: student.suspensionRequest.reason, durationDays: days, startDate: start, endDate: end, approvedBy: req.user.name },
      suspensionRequest: Object.assign({}, student.suspensionRequest, { status: 'approved' })
    });
  } else {
    updated = db.students.update(req.params.id, {
      suspensionRequest: Object.assign({}, student.suspensionRequest, { status: 'rejected' })
    });
  }
  res.json(updated);
});

// Admin lifts an active suspension immediately (regardless of remaining duration)
router.post('/:id/restore', requireAuth, requireRole('admin'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  const updated = db.students.update(req.params.id, { suspension: null, suspensionRequest: null });
  res.json(updated);
});

/* ---------------- Move to another حلقة (class-transfer) workflow ---------------- */

// Teacher requests moving a student to a different حلقة/teacher, with a reason.
// The student's data, attendance, and exam history are untouched — only teacherId changes on approval.
router.post('/:id/class-transfer-request', requireAuth, requireRole('admin', 'teacher'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!canEditStudent(req.user, student)) return res.status(403).json({ error: 'لا تملك صلاحية تقديم هذا الطلب' });
  const { reason } = req.body || {};
  if (!reason || !reason.trim()) return res.status(400).json({ error: 'الرجاء ذكر سبب النقل' });
  const updated = db.students.update(req.params.id, {
    classTransferRequest: {
      reason: reason.trim(),
      requestedByTeacherId: req.user.id,
      requestedByTeacherName: req.user.name,
      date: today(),
      status: 'pending'
    }
  });
  res.json(updated);
});

// Admin approves (choosing the destination teacher) or rejects a class-transfer request
router.post('/:id/class-transfer-decision', requireAuth, requireRole('admin'), (req, res) => {
  const student = db.students.byId(req.params.id);
  if (!student) return res.status(404).json({ error: 'الطالب غير موجود' });
  if (!student.classTransferRequest || student.classTransferRequest.status !== 'pending') {
    return res.status(400).json({ error: 'لا يوجد طلب نقل بانتظار المراجعة لهذا الطالب' });
  }
  const { approve, toTeacherId } = req.body || {};
  let updated;
  if (approve) {
    const teacher = db.users.findById(toTeacherId);
    if (!teacher || teacher.role !== 'teacher') return res.status(400).json({ error: 'الرجاء اختيار المحفّظ الذي سينتقل إليه الطالب' });
    updated = db.students.update(req.params.id, {
      teacherId: teacher.id,
      teacherName: teacher.name,
      classTransferRequest: Object.assign({}, student.classTransferRequest, { status: 'approved', toTeacherName: teacher.name })
    });
  } else {
    updated = db.students.update(req.params.id, {
      classTransferRequest: Object.assign({}, student.classTransferRequest, { status: 'rejected' })
    });
  }
  res.json(updated);
});

module.exports = router;
