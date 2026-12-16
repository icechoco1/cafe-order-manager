const bcrypt = require('bcryptjs');
const { db } = require('./db');

const runSeed = db.transaction(() => {
  db.exec(`
    DELETE FROM order_items;
    DELETE FROM orders;
    DELETE FROM items;
    DELETE FROM users;
    DELETE FROM sqlite_sequence WHERE name IN ('users', 'items', 'orders', 'order_items');
  `);

  const hash = bcrypt.hashSync('1234', 10);
  const insertUser = db.prepare(`
    INSERT INTO users (login_id, password_hash, name, role)
    VALUES (?, ?, ?, ?)
  `);

  insertUser.run('manager1', hash, '사장님', 'MANAGER');
  const staff1Id = insertUser.run('staff1', hash, '알바', 'STAFF').lastInsertRowid;

  const insertItem = db.prepare(`
    INSERT INTO items (category, name, unit, current_stock, safety_stock, is_active)
    VALUES (?, ?, ?, ?, ?, 1)
  `);

  const initialItems = [
    // 1. 원두
    ['원두', '카페인 원두', 'kg', 3, 5],
    ['원두', '디카페인 원두', 'kg', 4, 2],

    // 2. 시럽
    ['시럽', '바닐라 시럽', '병', 2, 4],
    ['시럽', '헤이즐넛 시럽', '병', 5, 3],
    ['시럽', '설탕 시럽', '병', 4, 2],

    // 3. 파우더
    ['파우더', '밀크쉐이크 파우더', 'kg', 2, 3],
    ['파우더', '요거트 파우더', 'kg', 4, 2],
    ['파우더', '자바칩 파우더', 'kg', 3, 2],
    ['파우더', '녹차 파우더', 'kg', 1, 2],
    ['파우더', '곡물 파우더', 'kg', 3, 2],

    // 4. 컵
    ['컵', '20oz 플라스틱 컵', '박스', 2, 4],
    ['컵', '20oz 종이컵', '박스', 5, 3],
    ['컵', '32oz 플라스틱 컵', '박스', 3, 2],
    ['컵', '14oz 플라스틱 컵', '박스', 4, 2],

    // 5. 뚜껑
    ['뚜껑', '20oz 플라스틱 뚜껑', '박스', 2, 4],
    ['뚜껑', '20oz 종이컵 뚜껑', '박스', 5, 3],
    ['뚜껑', '32oz 플라스틱 뚜껑', '박스', 3, 2],
    ['뚜껑', '14oz 플라스틱 뚜껑', '박스', 4, 2],

    // 6. 일회용품
    ['일회용품', '비닐 1구 캐리어', '박스', 4, 2],
    ['일회용품', '비닐 2구 캐리어', '박스', 1, 3],
    ['일회용품', '종이 2구 캐리어', '박스', 3, 2],
    ['일회용품', '20oz 빨대', '박스', 2, 3],
    ['일회용품', '32oz 빨대', '박스', 4, 2],
    ['일회용품', '핫 빨대', '박스', 3, 2],

    // 7. 유제품
    ['유제품', '우유', '팩', 4, 8],
    ['유제품', '저지방 우유', '팩', 5, 3],
    ['유제품', '오트밀', '팩', 2, 4],
    ['유제품', '아몬드 브리즈', '팩', 4, 2],

    // 8. 냉장제품
    ['냉장제품', '사이다', '박스', 3, 2],
    ['냉장제품', '콜드브루', '병', 2, 4],
    ['냉장제품', '디카페인 콜드브루', '병', 3, 2],

    // 9. 냉동제품
    ['냉동제품', '냉동 딸기', 'kg', 2, 4],
    ['냉동제품', '냉동 망고', 'kg', 5, 3],
    ['냉동제품', '냉동 블루베리', 'kg', 4, 2],

    // 10. 디저트
    ['디저트', '붕어빵', '개', 10, 15],
    ['디저트', '빵', '개', 12, 8],
    ['디저트', '와플', '개', 6, 10],
  ];

  const itemIds = {};
  for (const item of initialItems) {
    const info = insertItem.run(...item);
    itemIds[item[1]] = info.lastInsertRowid;
  }

  const insertOrder = db.prepare(`
    INSERT INTO orders (requester_id, status, note)
    VALUES (?, 'REQUESTED', ?)
  `);
  const orderId = insertOrder.run(staff1Id, '주말 대비 원두 및 우유 보충 요청드립니다.').lastInsertRowid;

  const insertOrderItem = db.prepare(`
    INSERT INTO order_items (order_id, item_id, request_qty)
    VALUES (?, ?, ?)
  `);
  insertOrderItem.run(orderId, itemIds['카페인 원두'], 5);
  insertOrderItem.run(orderId, itemIds['우유'], 6);

  console.log('초기 데이터 적재 완료:');
  console.log('- 테스트 계정 (비밀번호: 1234): manager1(사장님), staff1(알바)');
  console.log(`- 등록된 재고 품목: ${initialItems.length}종 (10개 카테고리)`);
  console.log(`- 대기 중 샘플 발주서: #${orderId}`);
});

runSeed();