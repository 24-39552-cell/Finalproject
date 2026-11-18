/**
 * server/tests/api.test.js
 * Automated test suite for verifying Node.js + Express.js backend endpoints
 * and Supabase cloud database integration.
 */
require('dotenv').config();
const http = require('http');

const BASE_URL = 'http://localhost:3000';

function makeRequest(path, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method: method,
      headers: {
        'Content-Type': 'application/json',
      },
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { json = data; }
        resolve({ status: res.statusCode, data: json, headers: res.headers });
      });
    });

    req.on('error', reject);

    if (body) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('--- Starting Express.js Backend Verification Tests ---\n');
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      console.log(`PASS: ${name}`);
      passed++;
    } catch (err) {
      console.error(`FAIL: ${name} ->`, err.message);
      failed++;
    }
  }

  // 1. Health check
  await test('GET /health returns healthy status', async () => {
    const res = await makeRequest('/health');
    if (res.status !== 200 || res.data.status !== 'healthy') {
      throw new Error(`Expected 200 and healthy, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  // 2. Page routing
  await test('GET /login serves login page (HTML)', async () => {
    const res = await makeRequest('/login');
    if (res.status !== 200 || typeof res.data !== 'string' || !res.data.includes('Attendance Portal')) {
      throw new Error(`Expected 200 with HTML, got ${res.status}`);
    }
  });

  await test('GET /admin serves administrator portal (HTML)', async () => {
    const res = await makeRequest('/admin');
    if (res.status !== 200 || typeof res.data !== 'string' || !res.data.includes('Administrator Portal')) {
      throw new Error(`Expected 200 with HTML, got ${res.status}`);
    }
  });

  await test('GET /teacher serves teacher portal (HTML)', async () => {
    const res = await makeRequest('/teacher');
    if (res.status !== 200 || typeof res.data !== 'string' || !res.data.includes('Teacher Portal')) {
      throw new Error(`Expected 200 with HTML, got ${res.status}`);
    }
  });

  // 3. API Dashboard
  await test('GET /api/dashboard returns summary stats', async () => {
    const res = await makeRequest('/api/dashboard');
    if (res.status !== 200 || typeof res.data.total_students === 'undefined') {
      throw new Error(`Expected 200 with total_students, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  await test('GET /api/dashboard?date=2026-11-14 returns date-filtered statistics', async () => {
    const res = await makeRequest('/api/dashboard?date=2026-11-14');
    if (res.status !== 200 || res.data.target_date !== '2026-11-14') {
      throw new Error(`Expected 200 with target_date '2026-11-14', got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  // 4. API Sections
  await test('GET /api/sections returns sections list', async () => {
    const res = await makeRequest('/api/sections');
    if (res.status !== 200 || !Array.isArray(res.data)) {
      throw new Error(`Expected 200 with array, got ${res.status}`);
    }
  });

  // 5. API Students
  await test('GET /api/students returns registered students', async () => {
    const res = await makeRequest('/api/students');
    if (res.status !== 200 || !Array.isArray(res.data)) {
      throw new Error(`Expected 200 with array, got ${res.status}`);
    }
  });

  // 6. API Activity Logs
  await test('GET /api/logs returns logs with category filtering', async () => {
    const res = await makeRequest('/api/logs?category=all');
    if (res.status !== 200 || !Array.isArray(res.data.rows)) {
      throw new Error(`Expected 200 with rows array, got ${res.status}`);
    }
  });

  // 7. IoT Attendance Endpoint (Simulated ESP32 Scan)
  await test('POST /api/attendance/scan handles IoT scan & duplicate detection', async () => {
    // First query an active student
    const stuRes = await makeRequest('/api/students');
    if (Array.isArray(stuRes.data) && stuRes.data.length > 0) {
      const activeStudent = stuRes.data[0];
      const scanRes = await makeRequest('/api/attendance/scan', 'POST', {
        student_id: activeStudent.student_id,
        method: 'Fingerprint',
        timestamp: new Date().toISOString(),
      });

      // Status should be 200 (first scan today) OR 409 (duplicate prevention)
      if (scanRes.status !== 200 && scanRes.status !== 409) {
        throw new Error(`Expected 200 or 409, got ${scanRes.status}: ${JSON.stringify(scanRes.data)}`);
      }
    }
  });

  // 8. Authentication Tests
  await test('POST /api/auth/login succeeds with admin username', async () => {
    const res = await makeRequest('/api/auth/login', 'POST', {
      username: 'admin',
      password: 'Admin#1234',
    });
    if (res.status !== 200 || !res.data.token || res.data.role !== 'Administrator') {
      throw new Error(`Expected 200 and Administrator role, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  await test('POST /api/auth/login succeeds with admin email', async () => {
    const res = await makeRequest('/api/auth/login', 'POST', {
      username: 'admin@school.edu.ph',
      password: 'Admin#1234',
    });
    if (res.status !== 200 || !res.data.token || res.data.role !== 'Administrator') {
      throw new Error(`Expected 200 and Administrator role, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  await test('POST /api/auth/login rejects wrong password with 401', async () => {
    const res = await makeRequest('/api/auth/login', 'POST', {
      username: 'admin',
      password: 'WrongPassword!',
    });
    if (res.status !== 401) {
      throw new Error(`Expected 401 Unauthorized, got ${res.status}`);
    }
  });

  // 9. Gender Field Check in Students
  await test('GET /api/students includes gender field in student records', async () => {
    const res = await makeRequest('/api/students');
    if (res.status !== 200 || !Array.isArray(res.data)) {
      throw new Error(`Expected 200, got ${res.status}`);
    }
    const hasGenderProperty = res.data.some((s) => typeof s.gender !== 'undefined');
    if (!hasGenderProperty && res.data.length > 0) {
      throw new Error('Gender property missing from students payload');
    }
  });

  // 10. Teacher Account Email Validation Tests
  await test('POST /api/users rejects email without @ symbol', async () => {
    const res = await makeRequest('/api/users', 'POST', {
      full_name: 'Test Teacher',
      email: 'juan.delacruzgmail.com',
      password: 'Teacher#1234'
    });
    if (res.status !== 400 || !res.data.error || !res.data.error.includes('@')) {
      throw new Error(`Expected 400 with @ error, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  await test('POST /api/users rejects email missing username before @', async () => {
    const res = await makeRequest('/api/users', 'POST', {
      full_name: 'Test Teacher',
      email: '@gmail.com',
      password: 'Teacher#1234'
    });
    if (res.status !== 400 || !res.data.error || !res.data.error.includes('username')) {
      throw new Error(`Expected 400 with missing username error, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  await test('POST /api/users rejects email missing domain extension', async () => {
    const res = await makeRequest('/api/users', 'POST', {
      full_name: 'Test Teacher',
      email: 'juan@gmail',
      password: 'Teacher#1234'
    });
    if (res.status !== 400 || !res.data.error || !res.data.error.includes('extension')) {
      throw new Error(`Expected 400 with extension error, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  await test('POST /api/users rejects email containing spaces', async () => {
    const res = await makeRequest('/api/users', 'POST', {
      full_name: 'Test Teacher',
      email: 'juan delacruz@gmail.com',
      password: 'Teacher#1234'
    });
    if (res.status !== 400 || !res.data.error || !res.data.error.includes('spaces')) {
      throw new Error(`Expected 400 with spaces error, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  await test('POST /api/users rejects duplicate email (e.g. admin@school.edu.ph)', async () => {
    const res = await makeRequest('/api/users', 'POST', {
      full_name: 'Duplicate Teacher',
      email: 'admin@school.edu.ph',
      password: 'Teacher#1234'
    });
    if (res.status !== 409 || !res.data.error || !res.data.error.includes('already exists')) {
      throw new Error(`Expected 409 duplicate email error, got ${res.status}: ${JSON.stringify(res.data)}`);
    }
  });

  console.log(`\n--- Verification Summary: ${passed} Passed, ${failed} Failed ---`);
  if (failed > 0) process.exit(1);
}

runTests().catch((e) => {
  console.error('Fatal test runner error:', e);
  process.exit(1);
});
