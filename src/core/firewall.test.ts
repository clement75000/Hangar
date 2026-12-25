import { expect, it } from 'vitest';
import { encodePowerShell, firewallAdd, firewallQuery, parsePort, ruleName } from './firewall.ts';

it('opens the port on private networks only, and quotes the rule’s name', () => {
  const script = firewallAdd(ruleName("o--it's"), 4392);
  expect(script).toContain("'Hangar o--it''s'");
  expect(script).toContain('-LocalPort 4392 -Profile Private,Domain');
  expect(firewallQuery('x')).toContain("'x'");
  expect(Buffer.from(encodePowerShell(script), 'base64').toString('utf16le')).toBe(script);
});

it('reads the port back', () => {
  expect(parsePort('\r\n4392\r\n')).toBe(4392);
  expect(parsePort('')).toBeUndefined();
});
