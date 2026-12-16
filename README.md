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

~~~text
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
~~~

---

## 3. 환경변수 설정

`server/.env.example` 파일을 복사하여 `server/.env` 파일을 생성한 뒤 환경에 맞게 값을 설정합니다.

~~~bash
cp server/.env.example server/.env
~~~

| 변수명 | 기본값 예시 | 설명 |
| :--- | :--- | :--- |
| `PORT` | `4000` | Express 백엔드 API 및 통합 웹 서버가 수신할 포트 번호 |
| `JWT_SECRET` | `change-this-secret-key-in-production` | 사용자 로그인 JWT 발급 및 검증에 사용하는 서명 비밀키 |
| `DB_PATH` | `./data/cafe.sqlite` | SQLite 데이터베이스 파일 저장 경로 (상위 폴더가 없으면 자동 생성됨) |

---

## 4. 설치 및 실행 방법

### 1) 패키지 설치
~~~bash
# 백엔드 패키지 설치
cd server
npm install

# 프론트엔드 패키지 설치
cd ../client
npm install
~~~

### 2) DB 초기화 및 예시 데이터 적재
~~~bash
cd ../server
npm run seed
~~~
* 실행 시 10개 카테고리(`원두`, `시럽`, `파우더`, `컵`, `뚜껑`, `일회용품`, `유제품`, `냉장제품`, `냉동제품`, `디저트`)의 **37종 카페 재고 품목**, **샘플 대기 발주서 1건**, 그리고 **사장님(`MANAGER`) / 알바(`STAFF`) 테스트 계정**이 초기화됩니다.
* 채점용 테스트 계정의 아이디와 비밀번호는 LMS 제출란을 확인해 주세요.

### 3) 서비스 실행 (통합 프로덕션 실행 - JCloud 배포 기준)
프론트엔드를 빌드하면 Express 서버가 `client/dist` 정적 파일과 `/api/*` 엔드포인트를 단일 포트(`4000`)에서 함께 제공합니다.

~~~bash
# 1. React 프론트엔드 빌드
cd client
npm run build

# 2. 통합 서버 실행
cd ../server
npm start
~~~
* 실행 후 브라우저에서 `http://<서버주소>:4000` 으로 접속합니다.

### (선택) 로컬 개발 모드 실행
개발 중 프론트엔드 핫 리로드가 필요할 경우 터미널 두 개에서 각각 실행합니다.
* 터미널 1 (백엔드): `cd server && npm start` (`http://localhost:4000`)
* 터미널 2 (프론트엔드): `cd client && npm run dev` (`http://localhost:5173`, `/api` 자동 프록시)

---

## 5. 자동화 테스트 실행 방법

인메모리 SQLite(`:memory:`) 환경에서 동작하므로 기존 로컬 DB 데이터를 변경하지 않고 핵심 업무 규칙을 검증할 수 있습니다.

~~~bash
cd server
npm test
~~~

### 검증 시나리오 목록 (`server/tests/order.test.js`)
1. **정상 처리**: 재고 소모 차감 → 다중 품목 발주 신청 → 사장님 승인 → 입고 완료 시 전체 품목 재고 일괄 증가 검증
2. **인증·권한 위반**: 일반 알바(`STAFF`)의 발주 승인 시도(`403`) 및 타인 발주 취소 시도(`403`) 거절 검증
3. **입력·상태 오류**: 현재 재고 초과 차감(`400`) 및 승인 전(`REQUESTED`) 입고 완료 시도(`400`) 거절 검증
4. **중복 요청 방지**: 이미 발주 진행 중(`REQUESTED`/`APPROVED`)인 품목에 대한 중복 발주 신청(`409`) 거절 검증
5. **트랜잭션 일관성**: 다중 품목 입고 처리 도중 DB 오류 발생 시 첫 번째 품목 재고 증가까지 전부 롤백되는지 검증
6. **삭제 불가 규칙**: 발주 이력이 있는 품목 삭제 시 비활성화(`DEACTIVATED`), 이력이 없는 품목은 영구 삭제(`DELETED`) 처리 검증
