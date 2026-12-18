const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

process.env.NODE_ENV = 'test';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://example.supabase.co';
process.env.SUPABASE_KEY = process.env.SUPABASE_KEY || 'sb_publishable_test_key';
process.env.JWT_SECRET = process.env.JWT_SECRET || '0123456789abcdef0123456789abcdef';

const supabaseModulePath = path.resolve(__dirname, '../backend/config/supabase.js');
const supabaseServiceModulePath = path.resolve(__dirname, '../backend/services/supabaseService.js');
const userControllerPath = path.resolve(__dirname, '../controllers/userController.js');

test('userController.delete archives teacher even when archived_users lacks password_changed_at', async () => {
  const teacherRow = {
    id: 97,
    username: 'asdasda',
    email: 'asdasda@gmail.com',
    password_hash: 'hashed-pw',
    role: 'Teacher',
    full_name: 'Teacher Test',
    is_active: true,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-02T00:00:00.000Z',
    password_changed_at: '2026-12-03T00:00:00.000Z',
  };

  const insertedArchivedUsers = [];
  const deletedUserIds = [];
  const loggedEvents = [];

  const mockDb = {
    rpc() {
      return Promise.resolve({ error: { code: 'PGRST202', message: 'Could not find the function' } });
    },
    from(table) {
      if (table === 'sessions') {
        return { delete: () => ({ eq: () => Promise.resolve({ error: null }) }) };
      }
      if (table === 'teacher_sections') {
        return {
          select: () => ({ eq: () => Promise.resolve({ data: [], error: null }) }),
          update: () => ({ in: () => Promise.resolve({ error: null }) }),
        };
      }
      if (table === 'users') {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: teacherRow, error: null }) }) }),
          delete: () => ({
            eq(_col, id) {
              deletedUserIds.push(id);
              return Promise.resolve({ error: null });
            },
          }),
        };
      }
      if (table === 'archived_users') {
        return {
          insert(rows) {
            const row = rows[0];
            if (Object.prototype.hasOwnProperty.call(row, 'password_changed_at')) {
              return Promise.resolve({
                error: {
                  code: 'PGRST204',
                  message: "Could not find the 'password_changed_at' column of 'archived_users' in the schema cache",
                },
              });
            }
            insertedArchivedUsers.push(row);
            return Promise.resolve({ error: null });
          },
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const supabaseMod = require(supabaseModulePath);
  const serviceMod = require(supabaseServiceModulePath);
  const origSupabase = supabaseMod.supabase;
  const origGetAdminClient = serviceMod.getAdminClient;
  const origCreateLog = serviceMod.createLog;

  supabaseMod.supabase = mockDb;
  serviceMod.getAdminClient = () => mockDb;
  serviceMod.createLog = async (entry) => { loggedEvents.push(entry); };

  delete require.cache[userControllerPath];
  const userController = require(userControllerPath);

  try {
    let statusCode = 200;
    let jsonBody = null;
    let nextErr = null;

    await userController.delete(
      {
        params: { id: '97' },
        query: {},
        user: { id: 1, full_name: 'System Administrator', role: 'Administrator' },
        ip: '127.0.0.1',
      },
      {
        status(code) { statusCode = code; return this; },
        json(body) { jsonBody = body; return this; },
      },
      (err) => { nextErr = err; }
    );

    assert.equal(nextErr, null);
    assert.equal(statusCode, 200);
    assert.deepEqual(jsonBody, {
      ok: true,
      archived: true,
      message: 'Teacher account moved to Archive.',
    });
    assert.equal(insertedArchivedUsers.length, 1);
    assert.equal(insertedArchivedUsers[0].id, 97);
    assert.equal(insertedArchivedUsers[0].email, 'asdasda@gmail.com');
    assert.equal(insertedArchivedUsers[0].is_archived, true);
    assert.equal(insertedArchivedUsers[0].is_active, false);
    assert.equal(Object.prototype.hasOwnProperty.call(insertedArchivedUsers[0], 'password_changed_at'), false);
    assert.deepEqual(deletedUserIds, ['97']);
    assert.equal(loggedEvents.length, 1);
    assert.equal(loggedEvents[0].action, 'ARCHIVE_TEACHER');
  } finally {
    supabaseMod.supabase = origSupabase;
    serviceMod.getAdminClient = origGetAdminClient;
    serviceMod.createLog = origCreateLog;
  }
});
