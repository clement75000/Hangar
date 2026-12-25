/**
 * The Windows Firewall rule that lets paired devices reach an app. It is for the app's port, not
 * its program: every update is a new program in a new folder, and the rule still holds.
 */
export const ruleName = (key: string) => `Hangar ${key}`;

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** PowerShell that prints the port the rule opens; needs no administrator rights. */
export const firewallQuery = (rule: string) =>
  `Get-NetFirewallRule -DisplayName ${quote(rule)} -ErrorAction SilentlyContinue | Get-NetFirewallPortFilter | Select-Object -ExpandProperty LocalPort`;

/** PowerShell (run elevated) that replaces the rule with one for `port`, on private networks. */
export const firewallAdd = (rule: string, port: number) =>
  `${firewallRemove(rule)}; New-NetFirewallRule -DisplayName ${quote(rule)} -Direction Inbound -Action Allow -Protocol TCP -LocalPort ${String(port)} -Profile Private,Domain`;

/** PowerShell (run elevated) that deletes the rule. */
export const firewallRemove = (rule: string) =>
  `Remove-NetFirewallRule -DisplayName ${quote(rule)} -ErrorAction SilentlyContinue`;

/** The first port firewallQuery printed. */
export function parsePort(output: string): number | undefined {
  const digits = /^\s*(\d+)\s*$/m.exec(output)?.[1];
  return digits === undefined ? undefined : Number(digits);
}

/** `-EncodedCommand` form: UTF-16LE base64, so nothing needs quoting. */
export const encodePowerShell = (script: string) =>
  Buffer.from(script, 'utf16le').toString('base64');
