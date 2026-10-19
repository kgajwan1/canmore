import { resolveProviderConfig } from '@x/core/dist/models/defaults.js';

const OPENAI_AUDIO_URL = 'https://api.openai.com/v1/audio';
const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

type VoiceServiceDependencies = {
  resolveApiKey: () => Promise<string>;
  fetch: typeof fetch;
};

async function openAiApiKey(): Promise<string> {
  let provider;
  try {
    provider = await resolveProviderConfig('openai');
  } catch (error) {
    if (error instanceof Error && error.message.includes("Provider 'openai' is referenced but not configured")) {
      throw new Error('Configure an OpenAI provider in Rowboat settings to use FinGage voice support.');
    }
    throw error;
  }
  if (provider.flavor !== 'openai' || !provider.apiKey?.trim()) {
    throw new Error('Configure an OpenAI API key in Rowboat settings to use FinGage voice support.');
  }
  return provider.apiKey.trim();
}

const defaultDependencies: VoiceServiceDependencies = {
  resolveApiKey: openAiApiKey,
  fetch: (...args) => fetch(...args),
};

async function responseFailure(response: Response, operation: string): Promise<never> {
  const detail = (await response.text()).trim();
  throw new Error(
    detail
      ? `OpenAI ${operation} failed (${response.status}): ${detail.slice(0, 500)}`
      : `OpenAI ${operation} failed (${response.status}).`,
  );
}

function audioExtension(mimeType: string): string {
  if (mimeType.includes('webm')) return 'webm';
  if (mimeType.includes('mp4')) return 'm4a';
  if (mimeType.includes('mpeg') || mimeType.includes('mp3')) return 'mp3';
  if (mimeType.includes('wav')) return 'wav';
  return 'webm';
}

export async function transcribeFinGageAudio(
  audioBase64: string,
  mimeType: string,
  dependencies: VoiceServiceDependencies = defaultDependencies,
): Promise<{ text: string }> {
  const audio = Buffer.from(audioBase64, 'base64');
  if (audio.length === 0 || audio.length > MAX_AUDIO_BYTES) {
    throw new Error('The recording is empty or exceeds the 25 MB voice limit.');
  }
  const form = new FormData();
  form.append('model', 'gpt-4o-mini-transcribe');
  form.append('response_format', 'json');
  form.append(
    'file',
    new Blob([Uint8Array.from(audio)], { type: mimeType }),
    `fingage-question.${audioExtension(mimeType)}`,
  );
  const response = await dependencies.fetch(`${OPENAI_AUDIO_URL}/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await dependencies.resolveApiKey()}` },
    body: form,
  });
  if (!response.ok) await responseFailure(response, 'transcription');

  const result = await response.json() as { text?: unknown };
  if (typeof result.text !== 'string' || !result.text.trim()) {
    throw new Error('OpenAI did not return a usable transcription.');
  }
  return { text: result.text.trim() };
}

export async function synthesizeFinGageSpeech(
  text: string,
  dependencies: VoiceServiceDependencies = defaultDependencies,
): Promise<{ audioBase64: string; mimeType: 'audio/mpeg' }> {
  const response = await dependencies.fetch(`${OPENAI_AUDIO_URL}/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${await dependencies.resolveApiKey()}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-4o-mini-tts',
      voice: 'alloy',
      input: text,
      response_format: 'mp3',
    }),
  });
  if (!response.ok) await responseFailure(response, 'speech synthesis');
  return {
    audioBase64: Buffer.from(await response.arrayBuffer()).toString('base64'),
    mimeType: 'audio/mpeg',
  };
}
