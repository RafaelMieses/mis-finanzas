const test = require('node:test');
const assert = require('node:assert/strict');
const {
  invitationInputSchema,
  loginInputSchema,
  registrationInputSchema,
  invitationAcceptanceInputSchema,
} = require('./auth');

test('workspace invitation input only grants member and viewer roles', () => {
  assert.equal(invitationInputSchema.safeParse({ email: 'person@example.test', role: 'member' }).success, true);
  assert.equal(invitationInputSchema.safeParse({ email: 'person@example.test', role: 'viewer' }).success, true);
  assert.equal(invitationInputSchema.safeParse({ email: 'person@example.test', role: 'admin' }).success, false);
});

test('workspace invitation input normalizes email addresses', () => {
  const parsed = invitationInputSchema.parse({ email: '  Person@Example.Test ', role: 'viewer' });
  assert.equal(parsed.email, 'person@example.test');
});

test('new accounts require explicit privacy consent', () => {
  const registration = {
    email: 'person@example.test',
    password: 'a-secure-password',
    fullName: 'Persona de prueba',
    consentAccepted: true,
  };
  assert.equal(registrationInputSchema.safeParse(registration).success, true);
  assert.equal(registrationInputSchema.safeParse({ ...registration, consentAccepted: false }).success, false);
  const withoutConsent = { ...registration };
  delete withoutConsent.consentAccepted;
  assert.equal(registrationInputSchema.safeParse(withoutConsent).success, false);
});

test('login requires affirmative acceptance of the current privacy policy', () => {
  const credentials = { email: 'person@example.test', password: 'a-secure-password' };
  assert.equal(loginInputSchema.safeParse({ ...credentials, consentAccepted: true }).success, true);
  assert.equal(loginInputSchema.safeParse({ ...credentials, consentAccepted: false }).success, false);
  assert.equal(loginInputSchema.safeParse(credentials).success, false);
});

test('invitation acceptance requires explicit privacy consent', () => {
  const acceptance = {
    token: 'a'.repeat(43),
    fullName: 'Persona de prueba',
    password: 'a-secure-password',
    consentAccepted: true,
  };
  assert.equal(invitationAcceptanceInputSchema.safeParse(acceptance).success, true);
  assert.equal(invitationAcceptanceInputSchema.safeParse({ ...acceptance, consentAccepted: false }).success, false);
});
