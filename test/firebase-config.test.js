const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const { test } = require('node:test');
const { useFirebasePersistence } = require('../src/services/persistenceConfig');

const projectRoot = path.join(__dirname, '..');

test('allows persistent local storage on Render when explicitly selected', () => {
  assert.equal(useFirebasePersistence({
    RENDER_SERVICE_ID: 'test-render-service',
    PILAR_PERSISTENCE: 'local',
  }), false);
});

test('selects Firebase on Render when persistence is unset and service-account credentials exist', () => {
  assert.equal(useFirebasePersistence({
    RENDER_SERVICE_ID: 'test-render-service',
    FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'pilar-test-project',
      client_email: 'firebase-admin@pilar-test-project.iam.gserviceaccount.com',
      private_key: 'test-private-key',
    }),
  }), true);
});

test('selects local persistent storage on Render without Firebase credentials', () => {
  assert.equal(useFirebasePersistence({
    RENDER_SERVICE_ID: 'test-render-service',
  }), false);
});

test('falls back to local storage immediately when Firebase is selected without service-account credentials', () => {
  assert.equal(useFirebasePersistence({
    PILAR_PERSISTENCE: 'firebase',
    FIREBASE_PROJECT_ID: '',
    FIREBASE_CLIENT_EMAIL: '',
    FIREBASE_PRIVATE_KEY: '',
    FIREBASE_SERVICE_ACCOUNT_JSON: '',
    FIREBASE_DATABASE_URL: '',
    FIREBASE_WEB_API_KEY: '',
  }), false);
});

test('falls back locally when individual Firebase service-account fields are incomplete', () => {
  assert.equal(useFirebasePersistence({
    PILAR_PERSISTENCE: 'firebase',
    FIREBASE_PROJECT_ID: 'pilar-test-project',
    FIREBASE_CLIENT_EMAIL: '',
    FIREBASE_PRIVATE_KEY: '',
  }), false);
});

test('accepts a Firebase service account JSON environment variable', () => {
  const result = spawnSync(process.execPath, [
    '-e',
    "require('./src/services/firebaseService').assertConfigured();",
  ], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      FIREBASE_PROJECT_ID: '',
      FIREBASE_CLIENT_EMAIL: '',
      FIREBASE_PRIVATE_KEY: '',
      FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: 'pilar-test-project',
        client_email: 'firebase-admin@pilar-test-project.iam.gserviceaccount.com',
        private_key: 'test-private-key',
      }),
      FIREBASE_DATABASE_URL: 'https://pilar-test-project-default-rtdb.firebaseio.com',
      FIREBASE_WEB_API_KEY: 'test-web-api-key',
    },
  });
  assert.equal(result.status, 0, result.stderr);
});

test('rejects malformed Firebase service account JSON without exposing its contents', () => {
  const result = spawnSync(process.execPath, [
    '-e',
    "require('./src/services/firebaseService').assertConfigured();",
  ], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: {
      ...process.env,
      FIREBASE_PROJECT_ID: '',
      FIREBASE_CLIENT_EMAIL: '',
      FIREBASE_PRIVATE_KEY: '',
      FIREBASE_SERVICE_ACCOUNT_JSON: '{"private_key":"do-not-print"',
      FIREBASE_DATABASE_URL: 'https://pilar-test-project-default-rtdb.firebaseio.com',
      FIREBASE_WEB_API_KEY: 'test-web-api-key',
    },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /FIREBASE_SERVICE_ACCOUNT_JSON debe contener una credencial JSON válida/);
  assert.doesNotMatch(result.stderr, /do-not-print/);
});
