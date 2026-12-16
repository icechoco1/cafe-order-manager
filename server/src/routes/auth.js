const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { db } = require('../db');
const { authenticate, JWT_SECRET } = require('../middleware/auth');

const router = express.Router();

// 회원가입
router.post('/register', (req, res) => {
  const { login_id, password, name, role } = req.body;

  if (!login_id || !password || !name) {
    return res.status(400).json({ message: '아이디, 비밀번호, 이름은 필수 입력 항목입니다.' });
  }
  if (password.length < 4) {
    return res.status(400).json({ message: '비밀번호는 4자 이상이어야 합니다.' });
  }
  const userRole = role === 'MANAGER' ? 'MANAGER' : 'STAFF';

  const existing = db.prepare('SELECT id FROM users WHERE login_id = ?').get(login_id.trim());
  if (existing) {
    return res.status(409).json({ message: '이미 사용 중인 아이디입니다.' });
  }

  const passwordHash = bcrypt.hashSync(password, 10);
  const info = db
    .prepare('INSERT INTO users (login_id, password_hash, name, role) VALUES (?, ?, ?, ?)')
    .run(login_id.trim(), passwordHash, name.trim(), userRole);

  const user = {
    id: Number(info.lastInsertRowid),
    login_id: login_id.trim(),
    name: name.trim(),
    role: userRole,
  };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '12h' });

  return res.status(201).json({ message: '회원가입이 완료되었습니다.', token, user });
});

// 로그인
router.post('/login', (req, res) => {
  const { login_id, password } = req.body;
  if (!login_id || !password) {
    return res.status(400).json({ message: '아이디와 비밀번호를 입력해주세요.' });
  }

  const row = db.prepare('SELECT * FROM users WHERE login_id = ?').get(login_id.trim());
  if (!row || !bcrypt.compareSync(password, row.password_hash)) {
    return res.status(401).json({ message: '아이디 또는 비밀번호가 올바르지 않습니다.' });
  }

  const user = {
    id: row.id,
    login_id: row.login_id,
    name: row.name,
    role: row.role,
  };
  const token = jwt.sign(user, JWT_SECRET, { expiresIn: '12h' });

  return res.json({ token, user });
});

// 현재 로그인 사용자 조회
router.get('/me', authenticate, (req, res) => {
  return res.json({ user: req.user });
});

module.exports = router;