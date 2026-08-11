const express = require('express');
const db = require('../db');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();

// Public — needed to render the login page branding before anyone logs in
router.get('/', (req, res) => {
  res.json(db.school.get());
});

router.put('/', requireAuth, requireRole('admin'), (req, res) => {
  const { name, tagline, logo, phone, whatsapp, facebook, instagram, whatsappGroup } = req.body || {};
  const current = db.school.get();
  const updated = db.school.set({
    name: name ?? current.name,
    tagline: tagline ?? current.tagline,
    logo: logo ?? current.logo,
    phone: phone ?? current.phone,
    whatsapp: whatsapp ?? current.whatsapp,
    facebook: facebook ?? current.facebook,
    instagram: instagram ?? current.instagram,
    whatsappGroup: whatsappGroup ?? current.whatsappGroup
  });
  res.json(updated);
});

module.exports = router;
