import React, { useState, useEffect, useCallback } from 'react';

const CATEGORIES = ['전체', '원두', '시럽', '파우더', '컵', '뚜껑', '일회용품', '유제품', '냉장제품', '냉동제품', '디저트'];

const STATUS_LABELS = {
  REQUESTED: '승인 대기',
  APPROVED: '승인 완료 (입고 대기)',
  COMPLETED: '입고 완료',
  CANCELED: '신청 취소',
  REJECTED: '발주 거절',
};

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('cafe_token') || '');
  const [user, setUser] = useState(() => {
    const saved = localStorage.getItem('cafe_user');
    return saved ? JSON.parse(saved) : null;
  });

  const [loginForm, setLoginForm] = useState({ login_id: '', password: '' });

  const [activeTab, setActiveTab] = useState('inventory');
  const [selectedCategory, setSelectedCategory] = useState('전체');
  const [items, setItems] = useState([]);
  const [orders, setOrders] = useState([]);
  const [orderStatusFilter, setOrderStatusFilter] = useState('ALL');

  // 하단 발주 바구니: { [itemId]: request_qty }
  const [basket, setBasket] = useState({});
  const [orderNote, setOrderNote] = useState('');

  // 사장님 전용 품목 등록/수정 상태
  const [showNewItemForm, setShowNewItemForm] = useState(false);
  const [newItem, setNewItem] = useState({
    category: '원두',
    name: '',
    unit: 'kg',
    current_stock: 0,
    safety_stock: 2,
  });
  const [editingItem, setEditingItem] = useState(null);

  const [banner, setBanner] = useState(null);

  const showMessage = (type, text) => {
    setBanner({ type, text });
  };

  const apiFetch = useCallback(
    async (url, options = {}) => {
      const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }
      const res = await fetch(url, { ...options, headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 && token) {
          setToken('');
          setUser(null);
          localStorage.removeItem('cafe_token');
          localStorage.removeItem('cafe_user');
        }
        throw new Error(data.message || '요청 처리 중 오류가 발생했습니다.');
      }
      return data;
    },
    [token]
  );

  const loadData = useCallback(async () => {
    if (!token) return;
    try {
      const [itemData, orderData] = await Promise.all([
        apiFetch('/api/items'),
        apiFetch('/api/orders'),
      ]);
      setItems(itemData.items || []);
      setOrders(orderData.orders || []);
    } catch (err) {
      showMessage('error', err.message);
    }
  }, [token, apiFetch]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setBanner(null);
    try {
      const data = await apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(loginForm),
      });
      setToken(data.token);
      setUser(data.user);
      localStorage.setItem('cafe_token', data.token);
      localStorage.setItem('cafe_user', JSON.stringify(data.user));
    } catch (err) {
      showMessage('error', err.message);
    }
  };

  const handleLogout = () => {
    setToken('');
    setUser(null);
    setBasket({});
    setBanner(null);
    localStorage.removeItem('cafe_token');
    localStorage.removeItem('cafe_user');
  };

  const toggleItemInBasket = (item) => {
    if (item.active_order_id) return;
    setBasket((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        const suggestedQty = Math.max(1, item.safety_stock - item.current_stock + 2);
        next[item.id] = suggestedQty;
      }
      return next;
    });
  };

  const handleSelectAllLowStock = () => {
    const next = { ...basket };
    let added = 0;
    for (const item of items) {
      if (item.is_low_stock && !item.active_order_id && !next[item.id]) {
        next[item.id] = Math.max(1, item.safety_stock - item.current_stock + 2);
        added += 1;
      }
    }
    setBasket(next);
    if (added > 0) {
      showMessage('success', `발주 가능한 부족 품목 ${added}종을 하단 발주 목록에 담았습니다.`);
    } else {
      showMessage('error', '새로 담을 수 있는 안전재고 미달 품목이 없습니다.');
    }
  };

  const updateBasketQty = (itemId, rawVal) => {
    const qty = Math.max(1, parseInt(rawVal, 10) || 1);
    setBasket((prev) => ({ ...prev, [itemId]: qty }));
  };

  const removeFromBasket = (itemId) => {
    setBasket((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const handleSubmitOrder = async (e) => {
    e.preventDefault();
    const orderItems = Object.entries(basket).map(([id, qty]) => ({
      item_id: Number(id),
      request_qty: Number(qty),
    }));
    if (orderItems.length === 0) {
      showMessage('error', '위 재고 표에서 발주할 재료를 먼저 체크해주세요.');
      return;
    }

    try {
      const data = await apiFetch('/api/orders', {
        method: 'POST',
        body: JSON.stringify({ items: orderItems, note: orderNote }),
      });
      setBasket({});
      setOrderNote('');
      showMessage('success', data.message);
      await loadData();
    } catch (err) {
      showMessage('error', err.message);
    }
  };

  const handleConsume = async (item, qty = 1) => {
    try {
      const data = await apiFetch(`/api/items/${item.id}/consume`, {
        method: 'PATCH',
        body: JSON.stringify({ qty }),
      });
      showMessage('success', data.message);
      await loadData();
    } catch (err) {
      showMessage('error', err.message);
    }
  };

  const handleCreateItem = async (e) => {
    e.preventDefault();
    try {
      const data = await apiFetch('/api/items', {
        method: 'POST',
        body: JSON.stringify({
          ...newItem,
          current_stock: Number(newItem.current_stock),
          safety_stock: Number(newItem.safety_stock),
        }),
      });
      setNewItem({ category: '원두', name: '', unit: 'kg', current_stock: 0, safety_stock: 2 });
      setShowNewItemForm(false);
      showMessage('success', data.message);
      await loadData();
    } catch (err) {
      showMessage('error', err.message);
    }
  };

  const handleSaveEditItem = async (e) => {
    e.preventDefault();
    if (!editingItem) return;
    try {
      const data = await apiFetch(`/api/items/${editingItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          category: editingItem.category,
          name: editingItem.name,
          unit: editingItem.unit,
          current_stock: Number(editingItem.current_stock),
          safety_stock: Number(editingItem.safety_stock),
        }),
      });
      setEditingItem(null);
      showMessage('success', data.message);
      await loadData();
    } catch (err) {
      showMessage('error', err.message);
    }
  };

  const handleDeleteItem = async (item) => {
    try {
      const data = await apiFetch(`/api/items/${item.id}`, { method: 'DELETE' });
      removeFromBasket(item.id);
      showMessage('success', data.message);
      await loadData();
    } catch (err) {
      showMessage('error', err.message);
    }
  };

  const handleOrderAction = async (orderId, action) => {
    try {
      const data = await apiFetch(`/api/orders/${orderId}/${action}`, {
        method: 'PATCH',
      });
      showMessage('success', data.message);
      await loadData();
    } catch (err) {
      showMessage('error', err.message);
    }
  };

  // 로그인 화면 (사장님 / 알바 시연·테스트 계정 전용)
  if (!user) {
    return (
      <div className="auth-wrapper">
        <div className="auth-card">
          <h2>☕ 카페 재고·발주 관리</h2>
          <p>실시간 매장 재고 파악부터 발주 승인·입고 반영까지</p>

          {banner && (
            <div className={`banner ${banner.type}`}>
              <span>{banner.text}</span>
            </div>
          )}

          <form onSubmit={handleLogin}>
            <div className="form-group">
              <label>아이디</label>
              <input
                value={loginForm.login_id}
                onChange={(e) => setLoginForm({ ...loginForm, login_id: e.target.value })}
                placeholder="아이디 입력"
                required
              />
            </div>
            <div className="form-group">
              <label>비밀번호</label>
              <input
                type="password"
                value={loginForm.password}
                onChange={(e) => setLoginForm({ ...loginForm, password: e.target.value })}
                placeholder="비밀번호 입력"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary" style={{ width: '100%', padding: '10px' }}>
              로그인
            </button>
          </form>

          <div className="quick-accounts">
            <div className="title">시연/테스트 계정 빠른 입력 (비밀번호: 1234)</div>
            <div className="quick-btns">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setLoginForm({ login_id: 'manager1', password: '1234' })}
              >
                사장님 (manager1)
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setLoginForm({ login_id: 'staff1', password: '1234' })}
              >
                알바 (staff1)
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const lowStockCount = items.filter((i) => i.is_low_stock).length;
  const requestedCount = orders.filter((o) => o.status === 'REQUESTED').length;
  const approvedCount = orders.filter((o) => o.status === 'APPROVED').length;

  const visibleItems =
    selectedCategory === '전체'
      ? items
      : items.filter((i) => i.category === selectedCategory);

  const basketItems = items.filter((i) => basket[i.id] !== undefined);

  const visibleOrders =
    orderStatusFilter === 'ALL'
      ? orders
      : orders.filter((o) => o.status === orderStatusFilter);

  return (
    <div>
      <header className="topbar">
        <h1>☕ 카페 재고·발주 관리 시스템</h1>
        <div className="user-info">
          <span className={`role-badge ${user.role}`}>
            {user.role === 'MANAGER' ? '사장님 (MANAGER)' : '알바 (STAFF)'}
          </span>
          <span>
            <strong>{user.name}</strong> ({user.login_id})
          </span>
          <button type="button" className="btn btn-sm" onClick={handleLogout}>
            로그아웃
          </button>
        </div>
      </header>

      <main className="container">
        {banner && (
          <div className={`banner ${banner.type}`}>
            <span>{banner.text}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setBanner(null)}
            >
              닫기
            </button>
          </div>
        )}

        <section className="summary-grid">
          <div className="summary-card">
            <div className="label">전체 관리 품목</div>
            <div className="value">{items.length}종</div>
          </div>
          <div className="summary-card danger">
            <div className="label">안전재고 미달 (발주 필요)</div>
            <div className="value">{lowStockCount}건</div>
          </div>
          <div className="summary-card warn">
            <div className="label">사장님 승인 대기 발주</div>
            <div className="value">{requestedCount}건</div>
          </div>
          <div className="summary-card info">
            <div className="label">승인 완료 (입고 대기)</div>
            <div className="value">{approvedCount}건</div>
          </div>
        </section>

        <nav className="main-tabs">
          <button
            type="button"
            className={`tab-btn ${activeTab === 'inventory' ? 'active' : ''}`}
            onClick={() => setActiveTab('inventory')}
          >
            1. 카테고리별 재고 파악 & 발주 체크 ({basketItems.length}개 선택됨)
          </button>
          <button
            type="button"
            className={`tab-btn ${activeTab === 'orders' ? 'active' : ''}`}
            onClick={() => setActiveTab('orders')}
          >
            2. 발주 내역 & 승인·입고 관리 ({orders.length}건)
          </button>
        </nav>

        {activeTab === 'inventory' && (
          <>
            <section className="panel">
              <div className="toolbar">
                <div className="category-pills">
                  {CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`pill ${selectedCategory === cat ? 'active' : ''}`}
                      onClick={() => setSelectedCategory(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={handleSelectAllLowStock}
                  >
                    + 부족 품목 일괄 체크
                  </button>
                  {user.role === 'MANAGER' && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setShowNewItemForm((v) => !v)}
                    >
                      {showNewItemForm ? '등록 닫기' : '+ 신규 품목 등록'}
                    </button>
                  )}
                </div>
              </div>

              {user.role === 'MANAGER' && showNewItemForm && (
                <form className="inline-form" onSubmit={handleCreateItem}>
                  <select
                    value={newItem.category}
                    onChange={(e) => setNewItem({ ...newItem, category: e.target.value })}
                  >
                    {CATEGORIES.filter((c) => c !== '전체').map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="품목명 (예: 연유)"
                    value={newItem.name}
                    onChange={(e) => setNewItem({ ...newItem, name: e.target.value })}
                    required
                  />
                  <input
                    style={{ width: '70px' }}
                    placeholder="단위"
                    value={newItem.unit}
                    onChange={(e) => setNewItem({ ...newItem, unit: e.target.value })}
                    required
                  />
                  <label style={{ fontSize: '0.82rem' }}>
                    현재재고:{' '}
                    <input
                      type="number"
                      min="0"
                      style={{ width: '65px' }}
                      value={newItem.current_stock}
                      onChange={(e) => setNewItem({ ...newItem, current_stock: e.target.value })}
                    />
                  </label>
                  <label style={{ fontSize: '0.82rem' }}>
                    안전재고:{' '}
                    <input
                      type="number"
                      min="0"
                      style={{ width: '65px' }}
                      value={newItem.safety_stock}
                      onChange={(e) => setNewItem({ ...newItem, safety_stock: e.target.value })}
                    />
                  </label>
                  <button type="submit" className="btn btn-primary btn-sm">
                    저장
                  </button>
                </form>
              )}

              {user.role === 'MANAGER' && editingItem && (
                <form className="inline-form" onSubmit={handleSaveEditItem}>
                  <strong>[수정]</strong>
                  <select
                    value={editingItem.category}
                    onChange={(e) => setEditingItem({ ...editingItem, category: e.target.value })}
                  >
                    {CATEGORIES.filter((c) => c !== '전체').map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                  <input
                    value={editingItem.name}
                    onChange={(e) => setEditingItem({ ...editingItem, name: e.target.value })}
                    required
                  />
                  <input
                    style={{ width: '65px' }}
                    value={editingItem.unit}
                    onChange={(e) => setEditingItem({ ...editingItem, unit: e.target.value })}
                    required
                  />
                  <label style={{ fontSize: '0.82rem' }}>
                    현재:{' '}
                    <input
                      type="number"
                      min="0"
                      style={{ width: '60px' }}
                      value={editingItem.current_stock}
                      onChange={(e) =>
                        setEditingItem({ ...editingItem, current_stock: e.target.value })
                      }
                    />
                  </label>
                  <label style={{ fontSize: '0.82rem' }}>
                    안전:{' '}
                    <input
                      type="number"
                      min="0"
                      style={{ width: '60px' }}
                      value={editingItem.safety_stock}
                      onChange={(e) =>
                        setEditingItem({ ...editingItem, safety_stock: e.target.value })
                      }
                    />
                  </label>
                  <button type="submit" className="btn btn-primary btn-sm">
                    수정 완료
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setEditingItem(null)}
                  >
                    취소
                  </button>
                </form>
              )}

              <div style={{ overflowX: 'auto' }}>
                <table>
                  <thead>
                    <tr>
                      <th style={{ width: '54px' }}>발주선택</th>
                      <th>카테고리</th>
                      <th>품목명</th>
                      <th>현재 재고</th>
                      <th>안전 재고</th>
                      <th>상태</th>
                      <th>소모 기록</th>
                      {user.role === 'MANAGER' && <th>사장님 관리</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleItems.map((item) => {
                      const isChecked = basket[item.id] !== undefined;
                      const isOrdering = Boolean(item.active_order_id);
                      return (
                        <tr key={item.id} className={item.is_low_stock ? 'low-row' : ''}>
                          <td>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              disabled={isOrdering}
                              onChange={() => toggleItemInBasket(item)}
                              title={
                                isOrdering
                                  ? `발주 #${item.active_order_id} 진행 중`
                                  : '발주 바구니에 담기'
                              }
                            />
                          </td>
                          <td>
                            <strong>{item.category}</strong>
                          </td>
                          <td>{item.name}</td>
                          <td>
                            <strong>
                              {item.current_stock} {item.unit}
                            </strong>
                          </td>
                          <td>
                            {item.safety_stock} {item.unit}
                          </td>
                          <td>
                            {isOrdering ? (
                              <span className="badge badge-ordering">
                                발주 #{item.active_order_id} 진행중
                              </span>
                            ) : item.is_low_stock ? (
                              <span className="badge badge-low">재고 부족</span>
                            ) : (
                              <span className="badge badge-ok">정상</span>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="btn btn-sm"
                              disabled={item.current_stock <= 0}
                              onClick={() => handleConsume(item, 1)}
                            >
                              -1 {item.unit} 소모
                            </button>
                          </td>
                          {user.role === 'MANAGER' && (
                            <td>
                              <div style={{ display: 'flex', gap: '4px' }}>
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  onClick={() => setEditingItem({ ...item })}
                                >
                                  수정
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-danger btn-sm"
                                  onClick={() => handleDeleteItem(item)}
                                >
                                  삭제
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="panel basket-panel">
              <div className="basket-header">
                <h3>📦 선택된 발주 신청 목록 ({basketItems.length}종)</h3>
                {basketItems.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setBasket({})}
                  >
                    선택 비우기
                  </button>
                )}
              </div>

              {basketItems.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.9rem', color: '#6b6158' }}>
                  위 재고 목록에서 부족한 재료를 체크하면 이곳에 자동으로 모입니다.
                </p>
              ) : (
                <form onSubmit={handleSubmitOrder}>
                  <div className="basket-list">
                    {basketItems.map((item) => (
                      <div key={item.id} className="basket-item">
                        <div>
                          <span className="badge" style={{ background: '#e6dfd5', marginRight: '8px' }}>
                            {item.category}
                          </span>
                          <strong>{item.name}</strong>{' '}
                          <span style={{ fontSize: '0.84rem', color: '#6b6158' }}>
                            (현재 {item.current_stock}{item.unit} / 안전 {item.safety_stock}{item.unit})
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <label style={{ fontSize: '0.85rem' }}>발주 수량:</label>
                          <input
                            type="number"
                            min="1"
                            className="qty-input"
                            value={basket[item.id]}
                            onChange={(e) => updateBasketQty(item.id, e.target.value)}
                          />
                          <span style={{ fontSize: '0.85rem' }}>{item.unit}</span>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => removeFromBasket(item.id)}
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="basket-submit-row">
                    <input
                      className="note-input"
                      placeholder="사장님께 전달할 발주 메모 (예: 주말 손님이 많아 원두 넉넉히 신청합니다)"
                      value={orderNote}
                      onChange={(e) => setOrderNote(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary">
                      발주 일괄 신청하기 ({basketItems.length}건)
                    </button>
                  </div>
                </form>
              )}
            </section>
          </>
        )}

        {activeTab === 'orders' && (
          <section className="panel">
            <div className="toolbar">
              <div className="category-pills">
                {[
                  ['ALL', '전체 내역'],
                  ['REQUESTED', '승인 대기'],
                  ['APPROVED', '승인 완료(입고 대기)'],
                  ['COMPLETED', '입고 완료'],
                  ['CANCELED', '취소됨'],
                  ['REJECTED', '거절됨'],
                ].map(([code, label]) => (
                  <button
                    key={code}
                    type="button"
                    className={`pill ${orderStatusFilter === code ? 'active' : ''}`}
                    onClick={() => setOrderStatusFilter(code)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-sm" onClick={loadData}>
                새로고침
              </button>
            </div>

            {visibleOrders.length === 0 ? (
              <p style={{ color: '#6b6158', fontSize: '0.92rem' }}>해당 상태의 발주 내역이 없습니다.</p>
            ) : (
              visibleOrders.map((order) => (
                <div key={order.id} className="order-card">
                  <div className="order-card-head">
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <strong>발주서 #{order.id}</strong>
                        <span className={`badge status-${order.status}`}>
                          {STATUS_LABELS[order.status] || order.status}
                        </span>
                      </div>
                      <div className="order-meta">
                        신청자: <strong>{order.requester_name}</strong> ({order.requester_login_id}) · 신청일시: {order.created_at}
                        {order.approver_name && ` · 처리자: ${order.approver_name}`}
                      </div>
                      {order.note && (
                        <div style={{ marginTop: '6px', fontSize: '0.88rem', color: '#3b332b' }}>
                          메모: “{order.note}”
                        </div>
                      )}
                    </div>

                    <div className="order-actions">
                      {order.status === 'REQUESTED' && order.requester_id === user.id && (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleOrderAction(order.id, 'cancel')}
                        >
                          발주 취소
                        </button>
                      )}

                      {user.role === 'MANAGER' && order.status === 'REQUESTED' && (
                        <>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleOrderAction(order.id, 'approve')}
                          >
                            발주 승인
                          </button>
                          <button
                            type="button"
                            className="btn btn-danger btn-sm"
                            onClick={() => handleOrderAction(order.id, 'reject')}
                          >
                            거절
                          </button>
                        </>
                      )}

                      {user.role === 'MANAGER' && order.status === 'APPROVED' && (
                        <button
                          type="button"
                          className="btn btn-success btn-sm"
                          onClick={() => handleOrderAction(order.id, 'complete')}
                        >
                          ✓ 입고 완료 (재고 일괄 반영)
                        </button>
                      )}
                    </div>
                  </div>

                  <table>
                    <thead>
                      <tr>
                        <th>카테고리</th>
                        <th>품목명</th>
                        <th>발주 신청 수량</th>
                        <th>현재 매장 재고</th>
                      </tr>
                    </thead>
                    <tbody>
                      {order.items.map((line) => (
                        <tr key={line.id}>
                          <td>{line.category}</td>
                          <td>{line.item_name}</td>
                          <td>
                            <strong>
                              +{line.request_qty} {line.unit}
                            </strong>
                          </td>
                          <td>
                            {line.current_stock} {line.unit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))
            )}
          </section>
        )}
      </main>
    </div>
  );
}