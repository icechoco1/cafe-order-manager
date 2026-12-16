require('dotenv').config();
const app = require('./app');

const PORT = process.env.PORT || 4000;

app.listen(PORT, () => {
  console.log(`카페 재고·발주 관리 서버 실행 중: http://localhost:${PORT}`);
});