// verify-site page signature: anything that can run code or send visitors elsewhere changes it.
import { describe, test, expect } from 'vitest';
import { htmlSignature } from '../scripts/integrity.mjs';

const page = '<html><head><script type="module" src="/assets/a.js"></script></head><body><p>Hi</p></body></html>';
const sig = (h) => JSON.stringify(htmlSignature(h));
describe('htmlSignature', () => {
  test('a meta refresh redirect changes it', () => expect(sig(page.replace('<head>', '<head><meta http-equiv="refresh" content="0; url=https://example.invalid/">'))).not.toBe(sig(page)));
  test('a base tag changes it', () => expect(sig(page.replace('<head>', '<head><base href="https://example.invalid/">'))).not.toBe(sig(page)));
  test('an iframe changes it', () => expect(sig(page.replace('<p>', '<iframe src="https://example.invalid"></iframe><p>'))).not.toBe(sig(page)));
  test('a form target changes it', () => expect(sig(page.replace('<p>', '<form action="https://example.invalid"></form><p>'))).not.toBe(sig(page)));
  test('an added script changes it', () => expect(sig(page.replace('</head>', '<script src="/x.js"></script></head>'))).not.toBe(sig(page)));
});
