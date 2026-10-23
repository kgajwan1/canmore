import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFinGageDatabasePool } from './fingage-database-config.js';

function createTestPool() {
  const previousUrl = process.env.FINGAGE_DATABASE_URL;
  process.env.FINGAGE_DATABASE_URL = 'postgresql://test:fixture-only@localhost/fingage';
  try {
    return createFinGageDatabasePool('fingage-pool-test');
  } finally {
    if (previousUrl === undefined) delete process.env.FINGAGE_DATABASE_URL;
    else process.env.FINGAGE_DATABASE_URL = previousUrl;
  }
}

test('database pools retain verified TLS and bounded query/connect timeouts', async () => {
  const pool = createTestPool();
  try {
    assert.deepEqual(pool.options.ssl, { rejectUnauthorized: true });
    assert.equal(new URL(pool.options.connectionString!).searchParams.get('sslmode'), 'verify-full');
    assert.equal(pool.options.connectionTimeoutMillis, 10_000);
    assert.equal(pool.options.query_timeout, 30_000);
  } finally {
    await pool.end();
  }
});

test('idle database connection errors are handled without an uncaught exception or client dump', async (t) => {
  const warn = t.mock.method(console, 'warn', () => undefined);
  const pool = createTestPool();
  try {
    for (const code of ['EADDRNOTAVAIL', 'ECONNRESET', '57P01']) {
      const error = Object.assign(new Error('Private connection details must not be logged'), {
        code,
        client: { connectionParameters: { password: 'fixture-only' } },
      });
      assert.doesNotThrow(() => pool.emit('error', error));
      const args = warn.mock.calls.at(-1)!.arguments;
      assert.equal(args.length, 1);
      assert.equal(typeof args[0], 'string');
      assert.match(String(args[0]), new RegExp(code));
      assert.match(String(args[0]), /next database request/);
      assert.doesNotMatch(String(args[0]), /fixture-only|Private connection details|connectionParameters/);
    }
    assert.equal(warn.mock.callCount(), 3);
  } finally {
    await pool.end();
  }
});

test('idle connection diagnostics omit missing or malformed error codes and private error messages', async (t) => {
  const warn = t.mock.method(console, 'warn', () => undefined);
  const pool = createTestPool();
  try {
    for (const code of [undefined, 'postgresql://private:fixture-only@localhost/fingage']) {
      const error = Object.assign(new Error('Private connection details'), { code });
      assert.doesNotThrow(() => pool.emit('error', error));
      const args = warn.mock.calls.at(-1)!.arguments;
      assert.equal(args.length, 1);
      assert.match(String(args[0]), /UNKNOWN/);
      assert.doesNotMatch(String(args[0]), /fixture-only|Private connection details|postgresql:/);
    }
  } finally {
    await pool.end();
  }
});
