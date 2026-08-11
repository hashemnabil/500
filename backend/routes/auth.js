const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../db');
const { requireAuth, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();

function publicUser(u) {
  return { id: u.id, name: u.name, username: u.username, role: u.role, avatar: u.avatar || '', studentId: u.studentId || null };
}

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'الرجاء إدخال اسم المستخدم وكلمة المرور' });
  const user = db.users.findByUsername(username);
  if (!user || !bcrypt.compareSync(password, user.passwordHash)) {
    return res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
  }
  const token = jwt.sign(
    { id: user.id, username: user.username, role: user.role, name: user.name, studentId: user.studentId || null },
    JWT_SECRET,
    { expiresIn: '30d' }
  );
  res.json({ token, user: publicUser(user) });
});

// Verify an existing token / fetch fresh profile (used for auto-login on page load)
router.get('/me', requireAuth, (req, res) => {
  const user = db.users.findById(req.user.id);
  if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
  res.json({ user: publicUser(user) });
});

module.exports = router;
