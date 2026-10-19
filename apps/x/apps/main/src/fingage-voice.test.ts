import assert from 'node:assert/strict';
import { test } from 'node:test';
import { synthesizeFinGageSpeech, transcribeFinGageAudio } from './fingage-voice.js';

function dependencies(fetch: typeof globalThis.fetch) {
  return {
    fetch,
    resolveApiKey: async () => 'test-openai-key',
  };
}

test('transcribes audio using the configured OpenAI key in the main process', async () => {
  let requestUrl: string | URL | Request | undefined;
  let requestInit: RequestInit | undefined;
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    requestUrl = input;
    requestInit = init;
    return new Response(JSON.stringify({ text: '  Is the notebook available?  ' }));
  };

  const result = await transcribeFinGageAudio(
    Buffer.from('recording').toString('base64'),
    'audio/webm',
    dependencies(fetch),
  );

  assert.deepEqual(result, { text: 'Is the notebook available?' });
  assert.equal(requestUrl, 'https://api.openai.com/v1/audio/transcriptions');
  assert.deepEqual(requestInit?.headers, { Authorization: 'Bearer test-openai-key' });
  assert.ok(requestInit?.body instanceof FormData);
  assert.equal((requestInit.body as FormData).get('model'), 'gpt-4o-mini-transcribe');
});

test('generates speech audio without returning the OpenAI credential', async () => {
  let requestUrl: string | URL | Request | undefined;
  let requestInit: RequestInit | undefined;
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    requestUrl = input;
    requestInit = init;
    return new Response(Uint8Array.from([1, 2, 3]));
  };

  const result = await synthesizeFinGageSpeech('There are ten notebooks available.', dependencies(fetch));

  assert.deepEqual(result, {
    audioBase64: Buffer.from([1, 2, 3]).toString('base64'),
    mimeType: 'audio/mpeg',
  });
  assert.equal(requestUrl, 'https://api.openai.com/v1/audio/speech');
  assert.deepEqual(requestInit?.headers, {
    Authorization: 'Bearer test-openai-key',
    'Content-Type': 'application/json',
  });
});

test('rejects recordings larger than the supported OpenAI upload limit', async () => {
  const oversized = Buffer.alloc(25 * 1024 * 1024 + 1).toString('base64');
  await assert.rejects(
    transcribeFinGageAudio(oversized, 'audio/webm', dependencies(async () => {
      throw new Error('Fetch should not be called.');
    })),
    /exceeds the 25 MB voice limit/,
  );
});
