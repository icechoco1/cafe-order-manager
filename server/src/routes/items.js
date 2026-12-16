const express = require('express');
const { db } = require('../db');
const { authenticate, requireManager } = require('../middleware/auth');

const router = express.Router();

// 재고 목록 조회 (카테고리 필터 + 진행 중인 발주 상태 포함)
router.get('/', authenticate, (req, res) => {
  const { category, includeInactive } = req.query;
  const conditions = [];
  const params = [];

  if (includeInactive !== 'true') {
    conditions.push('i.is_active = 1');
  }
  if (category && category !== '전체') {
    conditions.push('i.category = ?');
    params.push(category);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const rows = db
    .prepare(
      `
      SELECT
        i.*,
        (
          SELECT o.id
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          WHERE oi.item_id = i.id AND o.status IN ('REQUESTED', 'APPROVED')
          ORDER BY o.id DESC
          LIMIT 1
        ) AS active_order_id,
        (
          SELECT o.status
          FROM order_items oi
          JOIN orders o ON o.id = oi.order_id
          WHERE oi.item_id = i.id AND o.status IN ('REQUESTED', 'APPROVED')
          ORDER BY o.id DESC
          LIMIT 1
        ) AS active_order_status
      FROM items i
      ${whereClause}
      ORDER BY
        CASE WHEN i.current_stock <= i.safety_stock THEN 0 ELSE 1 END,
        i.category ASC,
        i.name ASC
      `
    )
    .all(...params);

  const items = rows.map((item) => ({
    ...item,
    is_low_stock: item.current_stock <= item.safety_stock,
  }));

  return res.json({ items });
});

// 신규 품목 등록 (점장 전용)
router.post('/', authenticate, requireManager, (req, res) => {
  const { category, name, unit, current_stock, safety_stock } = req.body;

  if (!category || !name || !unit) {
    return res.status(400).json({ message: '카테고리, 품목명, 단위는 필수입니다.' });
  }
  const cur = Number(current_stock ?? 0);
  const safe = Number(safety_stock ?? 0);
  if (Number.isNaN(cur) || Number.isNaN(safe) || cur < 0 || safe < 0) {
    return res.status(400).json({ message: '재고 수량은 0 이상의 숫자여야 합니다.' });
  }

  const dup = db.prepare('SELECT id FROM items WHERE name = ?').get(name.trim());
  if (dup) {
    return res.status(409).json({ message: '이미 등록된 품목명입니다.' });
  }

  const info = db
    .prepare(
      `INSERT INTO items (category, name, unit, current_stock, safety_stock)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(category.trim(), name.trim(), unit.trim(), cur, safe);

  const created = db.prepare('SELECT * FROM items WHERE id = ?').get(info.lastInsertRowid);
  return res.status(201).json({ message: '품목이 등록되었습니다.', item: created });
});

// 품목 기준 정보 수정 (점장 전용)
router.patch('/:id', authenticate, requireManager, (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!item) {
    return res.status(404).json({ message: '해당 품목을 찾을 수 없습니다.' });
  }

  const category = req.body.category !== undefined ? String(req.body.category).trim() : item.category;
  const name = req.body.name !== undefined ? String(req.body.name).trim() : item.name;
  const unit = req.body.unit !== undefined ? String(req.body.unit).trim() : item.unit;
  const current_stock =
    req.body.current_stock !== undefined ? Number(req.body.current_stock) : item.current_stock;
  const safety_stock =
    req.body.safety_stock !== undefined ? Number(req.body.safety_stock) : item.safety_stock;
  const is_active =
    req.body.is_active !== undefined ? (req.body.is_active ? 1 : 0) : item.is_active;

  if (!category || !name || !unit || current_stock < 0 || safety_stock < 0) {
    return res.status(400).json({ message: '입력값이 올바르지 않습니다.' });
  }

  try {
    db.prepare(
      `UPDATE items
       SET category = ?, name = ?, unit = ?, current_stock = ?, safety_stock = ?,
           is_active = ?, updated_at = datetime('now', 'localtime')
       WHERE id = ?`
    ).run(category, name, unit, current_stock, safety_stock, is_active, item.id);
  } catch (err) {
    return res.status(409).json({ message: '동일한 이름의 품목이 이미 존재합니다.' });
  }

  const updated = db.prepare('SELECT * FROM items WHERE id = ?').get(item.id);
  return res.json({ message: '품목 정보가 수정되었습니다.', item: updated });
});

// 재고 소모 차감 (알바생/점장 공용)
router.patch('/:id/consume', authenticate, (req, res) => {
  const qty = Number(req.body.qty);
  if (!Number.isInteger(qty) || qty <= 0) {
    return res.status(400).json({ message: '차감 수량은 1 이상의 정수여야 합니다.' });
  }

  const item = db.prepare('SELECT * FROM items WHERE id = ? AND is_active = 1').get(req.params.id);
  if (!item) {
    return res.status(404).json({ message: '활성 상태의 품목을 찾을 수 없습니다.' });
  }
  if (item.current_stock < qty) {
    return res.status(400).json({
      message: `현재 재고(${item.current_stock}${item.unit})보다 많이 차감할 수 없습니다.`,
    });
  }

  db.prepare(
    `UPDATE items
     SET current_stock = current_stock - ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(qty, item.id);

  const updated = db.prepare('SELECT * FROM items WHERE id = ?').get(item.id);
  return res.json({
    message: `${item.name} ${qty}${item.unit} 소모 처리되었습니다.`,
    item: updated,
  });
});

// 품목 삭제 또는 비활성화 (점장 전용 - 발주 이력이 있으면 비활성화 처리)
router.delete('/:id', authenticate, requireManager, (req, res) => {
  const item = db.prepare('SELECT * FROM items WHERE id = ?').get(req.params.id);
  if (!item) {
    return res.status(404).json({ message: '해당 품목을 찾을 수 없습니다.' });
  }

  const history = db
    .prepare('SELECT COUNT(*) AS cnt FROM order_items WHERE item_id = ?')
    .get(item.id);

  if (history.cnt > 0) {
    db.prepare(
      `UPDATE items SET is_active = 0, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(item.id);
    return res.json({
      action: 'DEACTIVATED',
      message: '기존 발주 이력이 남아 있어 완전 삭제 대신 비활성화 처리되었습니다.',
    });
  }

  db.prepare('DELETE FROM items WHERE id = ?').run(item.id);
  return res.json({
    action: 'DELETED',
    message: '발주 이력이 없는 품목이므로 영구 삭제되었습니다.',
  });
});

module.exports = router;