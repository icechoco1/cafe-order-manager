# ☕ 카페 재고·발주 관리 웹서비스 (Cafe Order & Inventory Manager)

2026학년도 2학기 웹서비스설계 Term Project 결과물입니다.  
실제 카페 매장 운영에서 겪는 수기 재고 파악과 중복 발주 문제를 해결하기 위해, **카테고리별 재고 조회·소모 기록 → 부족 품목 체크 및 일괄 발주 신청 → 사장님 승인·거절 → 입고 확정 및 재고 자동 반영**까지 하나의 업무 흐름으로 연결한 웹서비스입니다.

---

## 1. 핵심 기능 및 업무 규칙

### 역할 기반 접근 권한
* **알바 (`STAFF`)**: 카테고리별 재고 조회, 영업 중 재고 소모 차감(`-1`), 부족 품목 체크 및 발주 신청, **본인이 신청한 승인 대기(`REQUESTED`) 발주 취소**
* **사장님 (`MANAGER`)**: 알바의 모든 기능 + 신규 품목 등록, 기준 재고·안전 재고 수정, 품목 삭제(발주 이력이 존재하면 비활성화 처리), **발주 승인(`APPROVED`)·거절(`REJECTED`) 및 입고 완료(`COMPLETED`) 처리**

### 핵심 상태 전이 및 무결성 규칙
* **발주 상태 흐름**: `REQUESTED (승인 대기)` → `APPROVED (승인 완료)` → `COMPLETED (입고 완료)` (또는 `CANCELED` / `REJECTED`)
* **종료 상태 잠금**: `COMPLETED`, `CANCELED`, `REJECTED` 상태가 된 발주서는 이후 어떠한 상태 변경도 서버에서 거절합니다.
* **중복 발주 방지**: 이미 `REQUESTED` 또는 `APPROVED` 상태로 진행 중인 품목은 재고 목록에서 선택이 제한되며, 서버 API에서도 `409 Conflict`로 중복 신청을 차단합니다.
* **트랜잭션 데이터 일관성**: `입고 완료` 처리 시 발주 상태 변경(`COMPLETED`)과 발주서에 포함된 다중 품목의 현재 재고(`current_stock`) 증가를 **단일 SQLite 트랜잭션**으로 묶어 부분 반영을 방지합니다.
* **이력 보존 비활성화**: 기존 발주 이력(`order_items`)이 존재하는 품목을 삭제할 경우 참조 무결성과 과거 내역 보존을 위해 영구 삭제 대신 `is_active = 0` 비활성화로 전환합니다.

---

## 2. 사용 기술 스택 및 프로젝트 구조

* **Frontend**: React 18, Vite
* **Backend**: Node.js, Express
* **Database**: SQLite (`better-sqlite3`, WAL 모드 및 외래키 제약 활성화)
* **Auth & Test**: `bcryptjs` (비밀번호 해시), `jsonwebtoken` (JWT 인증), `node:test` + `supertest` (통합 테스트)

```text
cafe-order-manager/
├── client/                     # React 프론트엔드
│   ├── src/
│   │   ├── App.jsx             # 재고 대시보드, 발주 바구니, 발주 승인/입고 화면
│   │   ├── styles.css
│   │   └── main.jsx
│   ├── vite.config.js
│   └── package.json
├── server/                     # Express + SQLite 백엔드
│   ├── src/
│   │   ├── db.js               # SQLite 스키마 및 CHECK/FK 제약조건 초기화
│   │   ├── seed.js             # 테스트 계정 및 10개 카테고리 37종 초기 데이터 적재
│   │   ├── middleware/auth.js  # JWT 인증 및 MANAGER 권한 검사 미들웨어
│   │   ├── routes/
│   │   │   ├── auth.js         # 회원가입, 로그인, 내 정보 조회 API
│   │   │   ├── items.js        # 재고 조회, 소모 차감, 품목 등록/수정/비활성화 API
│   │   │   └── orders.js       # 발주 신청, 취소, 승인/거절, 입고 트랜잭션 API
│   │   ├── app.js              # Express 앱 및 client/dist 정적 파일 통합 서빙
│   │   └── index.js            # 서버 실행 진입점
│   ├── tests/
│   │   └── order.test.js       # 정상 처리·권한·상태·중복·롤백 자동화 테스트
│   ├── .env.example            # 환경변수 항목 안내 파일
│   └── package.json
├── docs/                       # 설계 및 검증 보고서 PDF (docs/report.pdf)
├── .gitignore
└── README.md