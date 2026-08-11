const express = require('express');
const { nanoid } = require('nanoid');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

function dmChannel(a, b) { return 'dm:' + [a, b].sort().join('_'); }

// List other users to start a private conversation with
router.get('/contacts', requireAuth, (req, res) => {
  const others = db.users.all()
    .filter(u => u.id !== req.user.id)
    .map(u => ({ id: u.id, name: u.name, role: u.role, avatar: u.avatar || '' }));
  res.json(others);
});

// Fetch messages for a channel ('general' or 'dm:<idA>_<idB>')
router.get('/', requireAuth, (req, res) => {
  const channel = req.query.channel || 'general';
  if (channel !== 'general') {
    if (!channel.startsWith('dm:') || !channel.includes(req.user.id)) {
      return res.status(403).json({ error: 'لا تملك صلاحية عرض هذه المحادثة' });
    }
  }
  res.json(db.messages.byChannel(channel));
});

router.post('/', requireAuth, (req, res) => {
  const { channel, text, recipientId } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'الرسالة فارغة' });
  let finalChannel, recipientName = '';
  if (channel === 'general') {
    finalChannel = 'general';
  } else if (recipientId) {
    finalChannel = dmChannel(req.user.id, recipientId);
    const recipient = db.users.findById(recipientId);
    if (!recipient) return res.status(404).json({ error: 'المستلم غير موجود' });
    recipientName = recipient.name;
  } else {
    return res.status(400).json({ error: 'قناة الرسالة غير صالحة' });
  }
  const msg = db.messages.insert({
    id: 'm_' + nanoid(10),
    channel: finalChannel,
    senderId: req.user.id,
    senderName: req.user.name,
    senderRole: req.user.role,
    recipientId: recipientId || null,
    recipientName,
    text: text.trim(),
    createdAt: new Date().toISOString()
  });
  res.status(201).json(msg);
});

module.exports = router;
