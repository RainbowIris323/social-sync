import { describe, expect, it } from 'vitest';
import { linkHost, MAX_LINK_CHARS, parseMediaLink } from './links';

describe('parseMediaLink', () => {
  it.each([
    ['', 'Paste a link first.'],
    ['   ', 'Paste a link first.'],
    ['not a link', 'This is not a link the app can read.'],
    ['http://example.com/a.mp4', 'Only links that start with https:// can be fetched.'],
    ['file:///C:/a.mp4', 'Only links that start with https:// can be fetched.'],
    ['https://' + 'a'.repeat(2050), 'This is not a link the app can read.'],
  ])('refuses %j', (text, message) => {
    expect(parseMediaLink(text)).toEqual({ ok: false, message });
  });

  it('accepts and tidies an https link', () => {
    expect(parseMediaLink('  https://Example.com/a b.mp4 ')).toEqual({
      ok: true,
      url: 'https://example.com/a%20b.mp4',
    });
  });

  it('measures the trimmed text against the limit', () => {
    const exact =
      'https://example.com/' + 'a'.repeat(MAX_LINK_CHARS - 'https://example.com/'.length);
    expect(parseMediaLink(`  ${exact}  `)).toEqual({ ok: true, url: exact });
    expect(parseMediaLink(`${exact}a`)).toEqual({
      ok: false,
      message: 'This is not a link the app can read.',
    });
  });
});

describe('linkHost', () => {
  it('names the host without www', () => {
    expect(linkHost('https://www.example.com/x')).toBe('example.com');
    expect(linkHost('https://cdn.example.org:8443/x')).toBe('cdn.example.org');
  });
});
