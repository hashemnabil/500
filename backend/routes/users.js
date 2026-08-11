const express = require('express');
const bcrypt = require('bcryptjs');
const { nanoid } = require('nanoid');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

function publicUser(u) {
  return { id: u.id, name: u.name, username: u.username, role: u.role, avatar: u.avatar || '', studentId: u.studentId || null };
}

// Admin: list all users
router.get('/', requireAuth, requireRole('admin'), (req, res) => {
  res.json(db.users.all().map(publicUser));
});

// Admin: create a user (teacher / exam / parent / admin)
router.post('/', requireAuth, requireRole('admin'), (req, res) => {
  const { name, username, password, role, studentId } = req.body || {};
  if (!name || !username || !password || !role) {
    return res.status(400).json({ error: 'الرجاء تعبئة جميع الحقول' });
  }
  if (!['admin', 'teacher', 'exam', 'parent'].includes(role)) {
    return res.status(400).json({ error: 'دور غير صالح' });
  }
  if (db.users.findByUsername(username)) {
    return res.status(409).json({ error: 'اسم المستخدم مستخدم من قبل' });
  }
  if (role === 'parent' && !studentId) {
    return res.status(400).json({ error: 'الرجاء اختيار الطالب المرتبط بولي الأمر' });
  }
  const user = db.users.insert({
    id: 'u_' + nanoid(10),
    name, username,
    passwordHash: bcrypt.hashSync(password, 10),
    role,
    avatar: '',
    studentId: role === 'parent' ? studentId : null,
    createdAt: new Date().toISOString()
  });
  res.status(201).json(publicUser(user));
});

// Admin: edit any user (reset password, rename, change role/linked student)
router.put('/:id', requireAuth, requireRole('admin'), (req, res) => {
  const existing = db.users.findById(req.params.id);
  if (!existing) return res.status(404).json({ error: 'المستخدم غير موجود' });
  const { name, password, role, studentId } = req.body || {};
  const patch = {};
  if (name) patch.name = name;
  if (password) patch.passwordHash = bcrypt.hashSync(password, 10);
  if (role) patch.role = role;
  if (role === 'parent') patch.studentId = studentId || existing.studentId;
  if (role && role !== 'parent') patch.studentId = null;
  const updated = db.users.update(req.params.id, patch);
  res.json(publicUser(updated));
});

// Admin: delete a user (cannot delete self)
router.delete('/:id', requireAuth, requireRole('admin'), (req, res) => {
  if (req.params.id === req.user.id) return res.status(400).json({ error: 'لا يمكنك حذف حسابك الخاص' });
  if (!db.users.findById(req.params.id)) return res.status(404).json({ error: 'المستخدم غير موجود' });
  db.users.remove(req.params.id);
  res.json({ ok: true });
});

// Any authenticated user: update own profile (name, password, avatar)
router.put('/me/profile', requireAuth, (req, res) => {
  const { name, password, avatar } = req.body || {};
  const patch = {};
  if (name) patch.name = name;
  if (password) patch.passwordHash = bcrypt.hashSync(password, 10);
  if (avatar !== undefined) patch.avatar = avatar;
  const updated = db.users.update(req.user.id, patch);
  res.json(publicUser(updated));
});

module.exports = router;
