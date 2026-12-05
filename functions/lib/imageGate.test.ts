import { describe, it, expect } from 'vitest';
import { checkLink, LINK_DAYS, signLink, sniffImageType } from './imageGate';

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p))).buffer;

describe('sniffImageType', () => {
  it('knows each stored format from its first bytes', () => {
    expect(sniffImageType(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a], 'rest'))).toBe('image/png');
    expect(sniffImageType(bytes([0xff, 0xd8, 0xff, 0xe0], 'rest'))).toBe('image/jpeg');
    expect(sniffImageType(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe('image/webp');
    expect(sniffImageType(bytes('GIF89a', 'rest'))).toBe('image/gif');
    expect(sniffImageType(bytes([0, 0, 0, 0x1c], 'ftypavif', 'rest'))).toBe('image/avif');
  });

  it('refuses anything else, whatever it claims to be', () => {
    expect(sniffImageType(bytes('<svg xmlns="http://www.w3.org/2000/svg">'))).toBeNull();
    expect(sniffImageType(bytes('<html><script>'))).toBeNull();
    expect(sniffImageType(bytes('RIFF', [1, 2, 3, 4], 'WAVE'))).toBeNull();
    expect(sniffImageType(bytes([0x89, 0x50]))).toBeNull();
    expect(sniffImageType(new ArrayBuffer(0))).toBeNull();
  });
});

describe('signed image links', () => {
  const SECRET = 'test-secret';
  const NOTE = 'note-1';
  const CS = 'a'.repeat(64);
  const NOW = 1_800_000_000_000;

  it('a link opens its own image until it expires', async () => {
    const { exp, sig } = await signLink(SECRET, NOTE, CS, NOW);
    expect(Number(exp)).toBe(NOW / 1000 + LINK_DAYS * 86400);
    expect(await checkLink(SECRET, NOTE, CS, exp, sig, NOW)).toBe('ok');
    expect(await checkLink(SECRET, NOTE, CS, exp, sig, Number(exp) * 1000)).toBe('expired');
  });

  it('changing any part of the link breaks it', async () => {
    const { exp, sig } = await signLink(SECRET, NOTE, CS, NOW);
    expect(await checkLink(SECRET, 'note-2', CS, exp, sig, NOW), 'another page').toBe('bad-signature');
    expect(await checkLink(SECRET, NOTE, 'b'.repeat(64), exp, sig, NOW), 'another image').toBe('bad-signature');
    expect(await checkLink(SECRET, NOTE, CS, String(Number(exp) + 86400), sig, NOW), 'a later expiry').toBe('bad-signature');
    expect(await checkLink(SECRET, NOTE, CS, `0${exp}`, sig, NOW), 'the same expiry, spelled differently').toBe('bad-signature');
    const flipped = (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1);
    expect(await checkLink(SECRET, NOTE, CS, exp, flipped, NOW), 'one character of the signature').toBe('bad-signature');
    expect(await checkLink('other-secret', NOTE, CS, exp, sig, NOW), 'another server secret').toBe('bad-signature');
  });

  it('a missing or malformed signature is refused', async () => {
    const { exp } = await signLink(SECRET, NOTE, CS, NOW);
    expect(await checkLink(SECRET, NOTE, CS, exp, null, NOW)).toBe('bad-signature');
    expect(await checkLink(SECRET, NOTE, CS, null, 'a'.repeat(64), NOW)).toBe('bad-signature');
    expect(await checkLink(SECRET, NOTE, CS, 'soon', 'a'.repeat(64), NOW)).toBe('bad-signature');
    expect(await checkLink(SECRET, NOTE, CS, exp, 'not-hex', NOW)).toBe('bad-signature');
  });
});
