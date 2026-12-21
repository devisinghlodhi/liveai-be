import { freshDataDir } from '../../test/helpers.js';

freshDataDir();
const { TtsService, ELEVENLABS_DEFAULT_VOICES } = await import('./tts.service.js');

const keys = { get: () => 'sk_test', refresh: async () => undefined } as never;
const files = { read: async () => null, write: async () => undefined };

describe('TtsService with ElevenLabs', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('offers the standard voices when the key may not list voices', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: { status: 'missing_permissions' } }), { status: 401 })));
    expect(await new TtsService(keys, files).voices('elevenlabs')).toEqual(ELEVENLABS_DEFAULT_VOICES);
  });

  it('speaks a Kokoro voice name (af_heart) with a real ElevenLabs voice instead of failing', async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const out = await new TtsService(keys, files).synth({ text: 'Hello there', provider: 'elevenlabs', voice: 'af_heart' });
    expect(out.audio.length).toBe(3);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain(`/text-to-speech/${ELEVENLABS_DEFAULT_VOICES[0].id}?`);
  });

  it('passes the ElevenLabs error message on', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: { status: 'quota_exceeded', message: 'You have run out of credits' } }), { status: 401 })));
    await expect(new TtsService(keys, files).synth({ text: 'Quota check', provider: 'elevenlabs', voice: 'JBFqnCBsd6RMkjVDRZzb' })).rejects.toThrow(/run out of credits/);
  });
});
