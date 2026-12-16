process.env.NODE_ENV = 'test';
process.env.DB_PATH = ':memory:';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const { db } = require('../src/db');

describe('카페 재고·발주 관리 API 및 업무 규칙 통합 테스트', () => {
  let managerToken;
  let staff1Token;
  let staff2Token;
  let beanItemId;
  let syrupItemId;
  let unusedItemId;

  beforeEach(async () => {
    db.exec(`
      DELETE FROM order_items;
      DELETE FROM orders;
      DELETE FROM items;
      DELETE FROM users;
    `);

    const hash = bcrypt.hashSync('1234', 10);
    const insertUser = db.prepare(
      'INSERT INTO users (login_id, password_hash, name, role) VALUES (?, ?, ?, ?)'
    );
    insertUser.run('manager1', hash, '김점장', 'MANAGER');
    insertUser.run('staff1', hash, '이알바', 'STAFF');
    insertUser.run('staff2', hash, '박알바', 'STAFF');

    const insertItem = db.prepare(
      'INSERT INTO items (category, name, unit, current_stock, safety_stock) VALUES (?, ?, ?, ?, ?)'
    );
    beanItemId = Number(insertItem.run('원두', '에스프레소 원두', 'kg', 3, 5).lastInsertRowid);
    syrupItemId = Number(insertItem.run('시럽', '바닐라 시럽', '병', 2, 4).lastInsertRowid);
    unusedItemId = Number(insertItem.run('토핑', '시나몬 파우더', '통', 5, 2).lastInsertRowid);

    const mRes = await request(app)
      .post('/api/auth/login')
      .send({ login_id: 'manager1', password: '1234' });
    managerToken = mRes.body.token;

    const s1Res = await request(app)
      .post('/api/auth/login')
      .send({ login_id: 'staff1', password: '1234' });
    staff1Token = s1Res.body.token;

    const s2Res = await request(app)
      .post('/api/auth/login')
      .send({ login_id: 'staff2', password: '1234' });
    staff2Token = s2Res.body.token;
  });

  it('1. [정상 처리] 재고 소모 차감 및 발주 신청 -> 점장 승인 -> 입고 완료 시 다중 품목 재고 일괄 증가', async () => {
    // 알바생 재고 소모 차감 (원두 3kg -> 2kg)
    const consumeRes = await request(app)
      .patch(`/api/items/${beanItemId}/consume`)
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({ qty: 1 });
    assert.equal(consumeRes.status, 200);
    assert.equal(consumeRes.body.item.current_stock, 2);

    // 알바생 다중 품목 발주 신청 (원두 +5kg, 시럽 +4병)
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({
        items: [
          { item_id: beanItemId, request_qty: 5 },
          { item_id: syrupItemId, request_qty: 4 },
        ],
        note: '주말 대비 발주',
      });
    assert.equal(createRes.status, 201);
    const orderId = createRes.body.order.id;

    // 점장 발주 승인 (REQUESTED -> APPROVED)
    const approveRes = await request(app)
      .patch(`/api/orders/${orderId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`);
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.order.status, 'APPROVED');

    // 점장 입고 완료 처리 (APPROVED -> COMPLETED 및 재고 합산)
    const completeRes = await request(app)
      .patch(`/api/orders/${orderId}/complete`)
      .set('Authorization', `Bearer ${managerToken}`);
    assert.equal(completeRes.status, 200);
    assert.equal(completeRes.body.order.status, 'COMPLETED');

    const beanAfter = db.prepare('SELECT current_stock FROM items WHERE id = ?').get(beanItemId);
    const syrupAfter = db.prepare('SELECT current_stock FROM items WHERE id = ?').get(syrupItemId);
    assert.equal(beanAfter.current_stock, 7); // 2 + 5
    assert.equal(syrupAfter.current_stock, 6); // 2 + 4
  });

  it('2. [인증·권한 위반] 일반 알바생의 승인 시도 및 타인 발주 취소 시도는 서버에서 거절', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({ items: [{ item_id: beanItemId, request_qty: 3 }] });
    const orderId = createRes.body.order.id;

    // 알바생(staff1)이 점장 전용 승인 API 호출 -> 403
    const forbiddenApprove = await request(app)
      .patch(`/api/orders/${orderId}/approve`)
      .set('Authorization', `Bearer ${staff1Token}`);
    assert.equal(forbiddenApprove.status, 403);

    // 다른 알바생(staff2)이 staff1의 발주 취소 시도 -> 403
    const forbiddenCancel = await request(app)
      .patch(`/api/orders/${orderId}/cancel`)
      .set('Authorization', `Bearer ${staff2Token}`);
    assert.equal(forbiddenCancel.status, 403);
  });

  it('3. [입력·상태 오류] 보유 재고 초과 차감 및 승인 전 입고 완료 시도 거절', async () => {
    // 현재 재고(3kg)보다 많은 10kg 차감 시도 -> 400
    const overConsume = await request(app)
      .patch(`/api/items/${beanItemId}/consume`)
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({ qty: 10 });
    assert.equal(overConsume.status, 400);

    // REQUESTED 상태에서 바로 입고 완료 호출 -> 400
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({ items: [{ item_id: beanItemId, request_qty: 2 }] });
    const orderId = createRes.body.order.id;

    const invalidComplete = await request(app)
      .patch(`/api/orders/${orderId}/complete`)
      .set('Authorization', `Bearer ${managerToken}`);
    assert.equal(invalidComplete.status, 400);
  });

  it('4. [중복 요청 방지] 이미 발주 진행 중인 품목에 대한 중복 발주 신청 거절', async () => {
    const firstOrder = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({ items: [{ item_id: beanItemId, request_qty: 4 }] });
    assert.equal(firstOrder.status, 201);

    // 같은 원두 품목을 다른 알바생이 다시 발주 신청 -> 409 Conflict
    const duplicateOrder = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${staff2Token}`)
      .send({ items: [{ item_id: beanItemId, request_qty: 2 }] });
    assert.equal(duplicateOrder.status, 409);
  });

  it('5. [트랜잭션 일관성] 입고 처리 도중 DB 오류 발생 시 첫 번째 품목 재고 증가까지 전부 롤백', async () => {
    const createRes = await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({
        items: [
          { item_id: beanItemId, request_qty: 5 },
          { item_id: syrupItemId, request_qty: 4 },
        ],
      });
    const orderId = createRes.body.order.id;

    await request(app)
      .patch(`/api/orders/${orderId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`);

    // 강제 DB 오류 헤더로 입고 요청 -> 500 실패 및 전체 롤백 검증
    const failComplete = await request(app)
      .patch(`/api/orders/${orderId}/complete`)
      .set('Authorization', `Bearer ${managerToken}`)
      .set('x-simulate-db-error', 'true');
    assert.equal(failComplete.status, 500);

    const orderAfter = db.prepare('SELECT status FROM orders WHERE id = ?').get(orderId);
    const beanAfter = db.prepare('SELECT current_stock FROM items WHERE id = ?').get(beanItemId);
    const syrupAfter = db.prepare('SELECT current_stock FROM items WHERE id = ?').get(syrupItemId);

    assert.equal(orderAfter.status, 'APPROVED'); // COMPLETED로 바뀌지 않고 유지
    assert.equal(beanAfter.current_stock, 3);    // 첫 품목도 증가하지 않고 원상복구
    assert.equal(syrupAfter.current_stock, 2);
  });

  it('6. [삭제 불가 규칙] 발주 이력이 있는 품목은 비활성화, 이력이 없는 품목은 영구 삭제', async () => {
    await request(app)
      .post('/api/orders')
      .set('Authorization', `Bearer ${staff1Token}`)
      .send({ items: [{ item_id: beanItemId, request_qty: 2 }] });

    // 발주 이력이 있는 원두 삭제 -> DEACTIVATED
    const delUsed = await request(app)
      .delete(`/api/items/${beanItemId}`)
      .set('Authorization', `Bearer ${managerToken}`);
    assert.equal(delUsed.status, 200);
    assert.equal(delUsed.body.action, 'DEACTIVATED');

    // 발주 이력이 없는 시나몬 파우더 삭제 -> DELETED
    const delUnused = await request(app)
      .delete(`/api/items/${unusedItemId}`)
      .set('Authorization', `Bearer ${managerToken}`);
    assert.equal(delUnused.status, 200);
    assert.equal(delUnused.body.action, 'DELETED');
  });
});