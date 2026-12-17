'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const configPath = require.resolve('../backend/config/supabase');
const fingerprintConfigPath = require.resolve('../backend/config/fingerprintSupabase');
const faceRecognitionPath = require.resolve('../backend/services/faceRecognitionService');
const servicePath = require.resolve('../backend/services/supabaseService');

const originalModules = new Map(
  [configPath, fingerprintConfigPath, faceRecognitionPath, servicePath].map((modulePath) => [
    modulePath,
    require.cache[modulePath],
  ])
);

const state = {
  events: [],
  storageError: null,
};

const client = {
  from(table) {
    const query = {
      delete() {
        return query;
      },
      eq() {
        return query;
      },
      then(resolve, reject) {
        state.events.push(`database:${table}`);
        return Promise.resolve({ error: null }).then(resolve, reject);
      },
    };
    return query;
  },
  storage: {
    from(bucket) {
      return {
        async remove(paths) {
          state.events.push(`storage:${bucket}:${paths.join(',')}`);
          return { error: state.storageError };
        },
      };
    },
  },
};

require.cache[configPath] = {
  id: configPath,
  filename: configPath,
  loaded: true,
  exports: { supabase: client },
};
require.cache[fingerprintConfigPath] = {
  id: fingerprintConfigPath,
  filename: fingerprintConfigPath,
  loaded: true,
  exports: { getFingerprintSupabase: () => client },
};
require.cache[faceRecognitionPath] = {
  id: faceRecognitionPath,
  filename: faceRecognitionPath,
  loaded: true,
  exports: {
    parseFaceTemplateRecord(value) {
      if (value && typeof value === 'object') return value;
      if (typeof value !== 'string') return null;
      try {
        return JSON.parse(value);
      } catch (_err) {
        return null;
      }
    },
    extractFaceImageUrl(student) {
      if (student.face_image_url) return student.face_image_url;
      if (student.photo_url) return student.photo_url;
      const parsed = this.parseFaceTemplateRecord(student.face_template_id);
      return parsed ? parsed.photo_url : null;
    },
  },
};

const supabaseService = require(servicePath);

function resetState() {
  state.events = [];
  state.storageError = null;
}

function archivedStudent(faceTemplate) {
  return {
    id: 44,
    face_template_id: faceTemplate,
  };
}

test('permanent deletion removes the stored face image before deleting database rows', async () => {
  resetState();
  const student = archivedStudent(JSON.stringify({
    photo_bucket: 'face-frames',
    photo_path: 'students/44/face_123.jpg',
  }));

  await supabaseService.permanentlyDeleteStudent(44, student);

  assert.equal(state.events[0], 'storage:face-frames:students/44/face_123.jpg');
  assert.deepEqual(state.events.slice(1), [
    'database:attendance',
    'database:archived_attendance',
    'database:archived_students',
    'database:students',
  ]);
});

test('permanent deletion does not delete database rows if Storage removal fails', async () => {
  resetState();
  state.storageError = new Error('Storage unavailable');
  const student = archivedStudent(JSON.stringify({
    photo_bucket: 'face-frames',
    photo_path: 'students/44/face_123.jpg',
  }));

  await assert.rejects(
    () => supabaseService.permanentlyDeleteStudent(44, student),
    /Storage unavailable/
  );
  assert.deepEqual(state.events, ['storage:face-frames:students/44/face_123.jpg']);
});

test('permanent deletion still works for a student without a stored face image', async () => {
  resetState();

  await supabaseService.permanentlyDeleteStudent(44, archivedStudent(null));

  assert.deepEqual(state.events, [
    'database:attendance',
    'database:archived_attendance',
    'database:archived_students',
    'database:students',
  ]);
});

test('permanent deletion removes a face image referenced by a legacy signed URL', async () => {
  resetState();
  const student = archivedStudent(JSON.stringify({
    photo_url: 'https://example.supabase.co/storage/v1/object/sign/face-frames/students/44/face_123.jpg?token=example',
  }));

  await supabaseService.permanentlyDeleteStudent(44, student);

  assert.equal(state.events[0], 'storage:face-frames:students/44/face_123.jpg');
});

test.after(() => {
  for (const [modulePath, originalModule] of originalModules) {
    if (originalModule) {
      require.cache[modulePath] = originalModule;
    } else {
      delete require.cache[modulePath];
    }
  }
});
