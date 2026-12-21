import { KeysService } from './keys.service.js';

const keys = (value: string) => ({ get: () => value, refresh: async () => undefined }) as never;
const llm = {} as never;
const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('KeysService.check', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('accepts a restricted ElevenLabs key (it can speak) with a warning', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { detail: { status: 'missing_permissions', message: 'The API key you used is missing the permission voices_read to execute this operation.' } })));
    const r = await new KeysService(keys('sk_x'), llm).check('elevenlabs');
    expect(r).toMatchObject({ ok: true, warning: true });
  });

  it('refuses a wrong ElevenLabs key and says why', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } })));
    const r = await new KeysService(keys('sk_bad'), llm).check('elevenlabs');
    expect(r).toEqual({ ok: false, detail: 'The key was refused (401): Invalid API key' });
  });
});
