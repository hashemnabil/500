const Database = require('better-sqlite3');
const path = require('path');
const bcrypt = require('bcryptjs');
const { nanoid } = require('nanoid');

const dbPath = path.join(__dirname, 'data', 'school.db');
const raw = new Database(dbPath);

// WAL mode lets reads and writes happen concurrently — important once many
// teachers/parents/committee members are hitting the API at the same time.
raw.pragma('journal_mode = WAL');
raw.pragma('foreign_keys = ON');

raw.exec(`
  CREATE TABLE IF NOT EXISTS school (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    name TEXT, tagline TEXT, logo TEXT, phone TEXT, whatsapp TEXT,
    facebook TEXT, instagram TEXT, whatsapp_group TEXT
  );

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL,
    avatar TEXT DEFAULT '',
    student_id TEXT,
    created_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);
  CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

  CREATE TABLE IF NOT EXISTS students (
    id TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    national_id TEXT,
    father_national_id TEXT,
    phone TEXT,
    age TEXT,
    birth_date TEXT,
    last_memorization TEXT,
    level TEXT,
    teacher_id TEXT,
    teacher_name TEXT,
    attendance TEXT DEFAULT '{}',
    exam_status TEXT DEFAULT 'none',
    exam_request TEXT,
    exam_result TEXT,
    suspension TEXT,
    suspension_request TEXT,
    class_transfer_request TEXT,
    created_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_students_teacher ON students(teacher_id);
  CREATE INDEX IF NOT EXISTS idx_students_exam_status ON students(exam_status);

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    channel TEXT NOT NULL,
    sender_id TEXT,
    sender_name TEXT,
    sender_role TEXT,
    recipient_id TEXT,
    recipient_name TEXT,
    text TEXT,
    created_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel, created_at);
`);

/* ---------------- row <-> JS object mapping helpers ---------------- */
const j = (v) => (v === null || v === undefined ? null : JSON.parse(v));
const s = (v) => (v === null || v === undefined ? null : JSON.stringify(v));

function userRow(r) {
  if (!r) return null;
  return { id: r.id, name: r.name, username: r.username, passwordHash: r.password_hash, role: r.role, avatar: r.avatar || '', studentId: r.student_id, createdAt: r.created_at };
}
function studentRow(r) {
  if (!r) return null;
  return {
    id: r.id, fullName: r.full_name, nationalId: r.national_id, fatherNationalId: r.father_national_id,
    phone: r.phone, age: r.age, birthDate: r.birth_date, lastMemorization: r.last_memorization, level: r.level,
    teacherId: r.teacher_id, teacherName: r.teacher_name,
    attendance: j(r.attendance) || {}, examStatus: r.exam_status, examRequest: j(r.exam_request),
    examResult: j(r.exam_result), suspension: j(r.suspension), suspensionRequest: j(r.suspension_request),
    classTransferRequest: j(r.class_transfer_request), createdAt: r.created_at
  };
}
function messageRow(r) {
  if (!r) return null;
  return { id: r.id, channel: r.channel, senderId: r.sender_id, senderName: r.sender_name, senderRole: r.sender_role, recipientId: r.recipient_id, recipientName: r.recipient_name, text: r.text, createdAt: r.created_at };
}

/* ---------------- school ---------------- */
const school = {
  get() {
    const r = raw.prepare('SELECT * FROM school WHERE id = 1').get();
    return r ? { name: r.name, tagline: r.tagline, logo: r.logo, phone: r.phone, whatsapp: r.whatsapp, facebook: r.facebook, instagram: r.instagram, whatsappGroup: r.whatsapp_group } : null;
  },
  set(v) {
    raw.prepare(`
      INSERT INTO school (id, name, tagline, logo, phone, whatsapp, facebook, instagram, whatsapp_group)
      VALUES (1, @name, @tagline, @logo, @phone, @whatsapp, @facebook, @instagram, @whatsappGroup)
      ON CONFLICT(id) DO UPDATE SET name=@name, tagline=@tagline, logo=@logo, phone=@phone, whatsapp=@whatsapp, facebook=@facebook, instagram=@instagram, whatsapp_group=@whatsappGroup
    `).run(v);
    return school.get();
  }
};

/* ---------------- users ---------------- */
const users = {
  all() { return raw.prepare('SELECT * FROM users ORDER BY created_at').all().map(userRow); },
  findById(id) { return userRow(raw.prepare('SELECT * FROM users WHERE id = ?').get(id)); },
  findByUsername(u) { return userRow(raw.prepare('SELECT * FROM users WHERE username = ?').get(u)); },
  insert(u) {
    raw.prepare(`
      INSERT INTO users (id, name, username, password_hash, role, avatar, student_id, created_at)
      VALUES (@id, @name, @username, @passwordHash, @role, @avatar, @studentId, @createdAt)
    `).run(u);
    return users.findById(u.id);
  },
  update(id, patch) {
    const cur = raw.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!cur) return null;
    const next = {
      name: patch.name ?? cur.name,
      password_hash: patch.passwordHash ?? cur.password_hash,
      role: patch.role ?? cur.role,
      avatar: patch.avatar !== undefined ? patch.avatar : cur.avatar,
      student_id: patch.studentId !== undefined ? patch.studentId : cur.student_id
    };
    raw.prepare('UPDATE users SET name=?, password_hash=?, role=?, avatar=?, student_id=? WHERE id=?')
      .run(next.name, next.password_hash, next.role, next.avatar, next.student_id, id);
    return users.findById(id);
  },
  remove(id) { raw.prepare('DELETE FROM users WHERE id = ?').run(id); }
};

/* ---------------- students ---------------- */
const students = {
  all() { return raw.prepare('SELECT * FROM students ORDER BY created_at').all().map(studentRow); },
  byTeacher(teacherId) { return raw.prepare('SELECT * FROM students WHERE teacher_id = ? ORDER BY created_at').all(teacherId).map(studentRow); },
  byId(id) { const r = raw.prepare('SELECT * FROM students WHERE id = ?').get(id); return studentRow(r); },
  insert(st) {
    raw.prepare(`
      INSERT INTO students (id, full_name, national_id, father_national_id, phone, age, birth_date, last_memorization, level,
        teacher_id, teacher_name, attendance, exam_status, exam_request, exam_result, suspension, suspension_request, class_transfer_request, created_at)
      VALUES (@id, @fullName, @nationalId, @fatherNationalId, @phone, @age, @birthDate, @lastMemorization, @level,
        @teacherId, @teacherName, @attendance, @examStatus, @examRequest, @examResult, @suspension, @suspensionRequest, @classTransferRequest, @createdAt)
    `).run({
      ...st,
      attendance: s(st.attendance || {}),
      examRequest: s(st.examRequest), examResult: s(st.examResult),
      suspension: s(st.suspension), suspensionRequest: s(st.suspensionRequest), classTransferRequest: s(st.classTransferRequest)
    });
    return students.byId(st.id);
  },
  update(id, patch) {
    const cur = raw.prepare('SELECT * FROM students WHERE id = ?').get(id);
    if (!cur) return null;
    const map = {
      fullName: 'full_name', nationalId: 'national_id', fatherNationalId: 'father_national_id', phone: 'phone',
      age: 'age', birthDate: 'birth_date', lastMemorization: 'last_memorization', level: 'level',
      teacherId: 'teacher_id', teacherName: 'teacher_name', examStatus: 'exam_status'
    };
    const jsonMap = { attendance: 'attendance', examRequest: 'exam_request', examResult: 'exam_result', suspension: 'suspension', suspensionRequest: 'suspension_request', classTransferRequest: 'class_transfer_request' };
    const sets = [], vals = [];
    for (const [k, col] of Object.entries(map)) { if (patch[k] !== undefined) { sets.push(`${col} = ?`); vals.push(patch[k]); } }
    for (const [k, col] of Object.entries(jsonMap)) { if (patch[k] !== undefined) { sets.push(`${col} = ?`); vals.push(s(patch[k])); } }
    if (sets.length) {
      vals.push(id);
      raw.prepare(`UPDATE students SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
    }
    return students.byId(id);
  },
  remove(id) { raw.prepare('DELETE FROM students WHERE id = ?').run(id); }
};

/* ---------------- messages ---------------- */
const messages = {
  byChannel(channel) { return raw.prepare('SELECT * FROM messages WHERE channel = ? ORDER BY created_at').all(channel).map(messageRow); },
  insert(m) {
    raw.prepare(`
      INSERT INTO messages (id, channel, sender_id, sender_name, sender_role, recipient_id, recipient_name, text, created_at)
      VALUES (@id, @channel, @senderId, @senderName, @senderRole, @recipientId, @recipientName, @text, @createdAt)
    `).run(m);
    return messageRow(raw.prepare('SELECT * FROM messages WHERE id = ?').get(m.id));
  }
};

/* ---------------- seed ---------------- */
if (!school.get()) {
  school.set({ name: 'مدرسة تحفيظ القرآن الكريم', tagline: 'نظام إدارة الطلاب والحفظ والاختبارات', logo: '', phone: '', whatsapp: '', facebook: '', instagram: '', whatsappGroup: '' });
}
if (users.all().length === 0) {
  users.insert({
    id: 'u_' + nanoid(10), name: 'مدير النظام', username: 'admin',
    passwordHash: bcrypt.hashSync('admin123', 10), role: 'admin', avatar: '', studentId: null,
    createdAt: new Date().toISOString()
  });
  console.log('✔ تم إنشاء حساب إدارة افتراضي — اسم المستخدم: admin | كلمة المرور: admin123 (يرجى تغييرها فوراً)');
}

module.exports = { raw, school, users, students, messages };
