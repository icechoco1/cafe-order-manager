const express = require('express');
const { db } = require('../db');
const { authenticate, requireManager } = require('../middleware/auth');

const router = express.Router();

function getOrderWithItems(orderId) {
  const order = db
    .prepare(
      `
      SELECT
        o.*,
        req_u.name AS requester_name,
        req_u.login_id AS requester_login_id,
        app_u.name AS approver_name
      FROM orders o
      JOIN users req_u ON req_u.id = o.requester_id
      LEFT JOIN users app_u ON app_u.id = o.approver_id
      WHERE o.id = ?
      `
    )
    .get(orderId);

  if (!order) return null;

  const items = db
    .prepare(
      `
      SELECT
        oi.id,
        oi.item_id,
        oi.request_qty,
        i.category,
        i.name AS item_name,
        i.unit,
        i.current_stock,
        i.safety_stock
      FROM order_items oi
      JOIN items i ON i.id = oi.item_id
      WHERE oi.order_id = ?
      ORDER BY i.category ASC, i.name ASC
      `
    )
    .all(orderId);

  return { ...order, items };
}

// 발주 목록 조회
router.get('/', authenticate, (req, res) => {
  const { status } = req.query;
  const params = [];
  let where = '';

  if (status && status !== 'ALL') {
    where = 'WHERE o.status = ?';
    params.push(status);
  }

  const orderRows = db
    .prepare(
      `
      SELECT
        o.*,
        req_u.name AS requester_name,
        req_u.login_id AS requester_login_id,
        app_u.name AS approver_name
      FROM orders o
      JOIN users req_u ON req_u.id = o.requester_id
      LEFT JOIN users app_u ON app_u.id = o.approver_id
      ${where}
      ORDER BY
        CASE o.status
          WHEN 'REQUESTED' THEN 0
          WHEN 'APPROVED' THEN 1
          ELSE 2
        END,
        o.id DESC
      `
    )
    .all(...params);

  const selectItems = db.prepare(
    `
    SELECT
      oi.id,
      oi.item_id,
      oi.request_qty,
      i.category,
      i.name AS item_name,
      i.unit,
      i.current_stock,
      i.safety_stock
    FROM order_items oi
    JOIN items i ON i.id = oi.item_id
    WHERE oi.order_id = ?
    ORDER BY i.category ASC, i.name ASC
    `
  );

  const orders = orderRows.map((o) => ({
    ...o,
    items: selectItems.all(o.id),
  }));

  return res.json({ orders });
});

// 발주 신청 (여러 품목 일괄 생성 트랜잭션 + 진행 중 중복 발주 차단)
router.post('/', authenticate, (req, res) => {
  const { items, note } = req.body;

  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ message: '최소 1개 이상의 발주 품목을 선택해야 합니다.' });
  }

  const seenIds = new Set();
  for (const entry of items) {
    const itemId = Number(entry.item_id);
    const qty = Number(entry.request_qty);
    if (!Number.isInteger(itemId) || !Number.isInteger(qty) || qty <= 0) {
      return res.status(400).json({ message: '모든 품목의 발주 수량은 1 이상의 정수여야 합니다.' });
    }
    if (seenIds.has(itemId)) {
      return res.status(400).json({ message: '동일한 품목이 중복으로 포함되어 있습니다.' });
    }
    seenIds.add(itemId);
  }

  try {
    const createOrderTx = db.transaction(() => {
      for (const entry of items) {
        const item = db
          .prepare('SELECT id, name, is_active FROM items WHERE id = ?')
          .get(entry.item_id);

        if (!item || item.is_active !== 1) {
          const err = new Error('존재하지 않거나 비활성화된 품목이 포함되어 있습니다.');
          err.status = 400;
          throw err;
        }

        // 업무 규칙: 이미 REQUESTED 또는 APPROVED 상태인 발주에 포함된 품목은 중복 발주 불가
        const activeOrder = db
          .prepare(
            `
            SELECT o.id, o.status
            FROM order_items oi
            JOIN orders o ON o.id = oi.order_id
            WHERE oi.item_id = ? AND o.status IN ('REQUESTED', 'APPROVED')
            `
          )
          .get(item.id);

        if (activeOrder) {
          const err = new Error(
            `'${item.name}' 품목은 이미 발주 진행 중(발주 #${activeOrder.id})이므로 중복 신청할 수 없습니다.`
          );
          err.status = 409;
          throw err;
        }
      }

      const orderInfo = db
        .prepare(`INSERT INTO orders (requester_id, status, note) VALUES (?, 'REQUESTED', ?)`)
        .run(req.user.id, note ? String(note).trim() : '');

      const orderId = Number(orderInfo.lastInsertRowid);
      const insertOrderItem = db.prepare(
        'INSERT INTO order_items (order_id, item_id, request_qty) VALUES (?, ?, ?)'
      );

      for (const entry of items) {
        insertOrderItem.run(orderId, entry.item_id, entry.request_qty);
      }

      return orderId;
    });

    const newOrderId = createOrderTx();
    const createdOrder = getOrderWithItems(newOrderId);
    return res.status(201).json({
      message: `발주 신청(#${newOrderId})이 완료되었습니다.`,
      order: createdOrder,
    });
  } catch (err) {
    return res.status(err.status || 500).json({ message: err.message || '발주 신청 중 오류 발생' });
  }
});

// 발주 취소 (신청 본인만, REQUESTED 상태일 때만 가능)
router.patch('/:id/cancel', authenticate, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) {
    return res.status(404).json({ message: '발주 내역을 찾을 수 없습니다.' });
  }
  if (order.requester_id !== req.user.id) {
    return res.status(403).json({ message: '본인이 신청한 발주만 취소할 수 있습니다.' });
  }
  if (order.status !== 'REQUESTED') {
    return res.status(400).json({
      message: `현재 상태(${order.status})에서는 발주를 취소할 수 없습니다. (승인 대기 상태만 취소 가능)`,
    });
  }

  db.prepare(
    `UPDATE orders SET status = 'CANCELED', updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(order.id);

  return res.json({
    message: `발주 #${order.id}가 취소되었습니다.`,
    order: getOrderWithItems(order.id),
  });
});

// 발주 승인 (점장 전용, REQUESTED -> APPROVED)
router.patch('/:id/approve', authenticate, requireManager, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) {
    return res.status(404).json({ message: '발주 내역을 찾을 수 없습니다.' });
  }
  if (order.status !== 'REQUESTED') {
    return res.status(400).json({
      message: `현재 상태(${order.status})에서는 승인할 수 없습니다. (승인 대기 상태만 가능)`,
    });
  }

  db.prepare(
    `UPDATE orders
     SET status = 'APPROVED', approver_id = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(req.user.id, order.id);

  return res.json({
    message: `발주 #${order.id}가 승인되었습니다.`,
    order: getOrderWithItems(order.id),
  });
});

// 발주 거절 (점장 전용, REQUESTED -> REJECTED)
router.patch('/:id/reject', authenticate, requireManager, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) {
    return res.status(404).json({ message: '발주 내역을 찾을 수 없습니다.' });
  }
  if (order.status !== 'REQUESTED') {
    return res.status(400).json({
      message: `현재 상태(${order.status})에서는 거절할 수 없습니다. (승인 대기 상태만 가능)`,
    });
  }

  db.prepare(
    `UPDATE orders
     SET status = 'REJECTED', approver_id = ?, updated_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(req.user.id, order.id);

  return res.json({
    message: `발주 #${order.id}가 거절되었습니다.`,
    order: getOrderWithItems(order.id),
  });
});

// 입고 완료 및 재고 일괄 반영 (점장 전용, APPROVED -> COMPLETED + 모든 품목 재고 증가 트랜잭션)
router.patch('/:id/complete', authenticate, requireManager, (req, res) => {
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(req.params.id);
  if (!order) {
    return res.status(404).json({ message: '발주 내역을 찾을 수 없습니다.' });
  }
  if (order.status !== 'APPROVED') {
    return res.status(400).json({
      message: `승인 완료(APPROVED) 상태인 발주만 입고 처리할 수 있습니다. (현재: ${order.status})`,
    });
  }

  const orderItems = db
    .prepare('SELECT item_id, request_qty FROM order_items WHERE order_id = ?')
    .all(order.id);

  const simulateError =
    process.env.NODE_ENV === 'test' && req.headers['x-simulate-db-error'] === 'true';

  try {
    const completeTx = db.transaction(() => {
      db.prepare(
        `UPDATE orders
         SET status = 'COMPLETED', updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(order.id);

      const addStock = db.prepare(
        `UPDATE items
         SET current_stock = current_stock + ?, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      );

      for (let i = 0; i < orderItems.length; i += 1) {
        const line = orderItems[i];
        addStock.run(line.request_qty, line.item_id);

        // 트랜잭션 일관성 테스트용 중간 오류 시뮬레이션 (첫 품목 반영 직후 강제 예외)
        if (simulateError && i === 0) {
          throw new Error('입고 처리 도중 데이터베이스 오류가 발생하여 전체 롤백되었습니다.');
        }
      }
    });

    completeTx();

    return res.json({
      message: `발주 #${order.id} 입고가 완료되어 ${orderItems.length}개 품목 재고가 반영되었습니다.`,
      order: getOrderWithItems(order.id),
    });
  } catch (err) {
    return res.status(500).json({ message: err.message || '입고 처리 중 오류가 발생했습니다.' });
  }
});

module.exports = router;