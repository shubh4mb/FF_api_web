import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveEmailTheme, renderBrandedEmail } from './mail.service.js';

test('resolveEmailTheme activates spruce theme during Dec 11 - Jan 1 IST and default otherwise', () => {
  assert.equal(resolveEmailTheme(new Date('2026-12-20T10:00:00Z')).name, 'spruce');
  assert.equal(resolveEmailTheme(new Date('2027-01-01T10:00:00Z')).name, 'spruce');
  assert.equal(resolveEmailTheme(new Date('2026-06-15T10:00:00Z')).name, 'default');
});

test('renderBrandedEmail keeps OTP neutral even in festival window and escapes HTML', () => {
  const otpHtml = renderBrandedEmail({
    title: 'Verify',
    bodyHtml: '<p>Code</p>',
    showFestival: false,
    now: new Date('2026-12-24T10:00:00Z'),
  });
  assert.ok(otpHtml.includes('#111418'));
  assert.ok(!otpHtml.includes('#0D3B2E'));

  const promoHtml = renderBrandedEmail({
    title: '<script>alert(1)</script>',
    bodyHtml: '<p>Order</p>',
    showFestival: true,
    now: new Date('2026-12-24T10:00:00Z'),
  });
  assert.ok(promoHtml.includes('#0D3B2E'));
  assert.ok(!promoHtml.includes('<script>'));
});
