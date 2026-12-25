import { z } from 'zod';

/**
 * Other devices (a tablet, a phone) of a running app. The app stays the authority: it makes and
 * checks the codes and stores the devices. Hangar signs in to it as this computer, through the
 * one-time address the app printed, and calls the path hangar.json names:
 *   GET                       → the view below
 *   PUT  {"on": true|false}   lets devices in, or not
 *   POST {"code": true}       makes a new code
 *   POST {"remove": "<id>"}   forgets a device ("all": every one)
 */
export const pairingViewSchema = z.object({
  on: z.boolean(),
  port: z.number().int().nullish(),
  error: z.string().nullish(),
  addresses: z.array(z.string()).default([]),
  /** `until` is in seconds since 1970. */
  code: z.object({ digits: z.string(), until: z.number() }).nullish(),
  devices: z
    .array(
      z.object({
        id: z.string(),
        name: z.string().nullish(),
        at: z.number().nullish(),
        seen: z.number().nullish(),
      }),
    )
    .default([]),
});
export type PairingView = z.infer<typeof pairingViewSchema>;

export type PairingChange =
  { action: 'on' | 'off' | 'code' } | { action: 'remove'; device: string };

export class PairingClient {
  private readonly address: URL;
  private readonly path: string;
  private readonly fetch: typeof fetch;
  private cookie: string | undefined;

  /** `address` is where the app opens on this computer, its one-time key included. */
  constructor(address: string, path: string, fetchFn: typeof fetch = globalThis.fetch) {
    this.address = new URL(address);
    this.path = path;
    this.fetch = fetchFn;
  }

  view(): Promise<PairingView> {
    return this.call('GET');
  }

  async change(change: PairingChange): Promise<PairingView> {
    switch (change.action) {
      case 'on':
      case 'off':
        await this.call('PUT', { on: change.action === 'on' });
        break;
      case 'code':
        await this.call('POST', { code: true });
        break;
      case 'remove':
        await this.call('POST', { remove: change.device });
    }
    return this.view();
  }

  private async signIn(): Promise<string> {
    const response = await this.fetch(this.address, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
    });
    return response.headers
      .getSetCookie()
      .map((cookie) => cookie.split(';')[0] ?? '')
      .join('; ');
  }

  private async call(method: string, body?: object): Promise<PairingView> {
    let response: Response;
    try {
      this.cookie ??= await this.signIn();
      response = await this.fetch(new URL(this.path, this.address), {
        method,
        headers: {
          Cookie: this.cookie,
          Origin: this.address.origin,
          'Content-Type': 'application/json',
        },
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new Error('The app does not answer about other devices.');
    }
    const answer: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const said = z.object({ error: z.string() }).safeParse(answer);
      throw new Error(
        said.success ? said.data.error : `The app answered ${String(response.status)}.`,
      );
    }
    const view = pairingViewSchema.safeParse(answer);
    if (!view.success) throw new Error('The app’s answer about other devices can’t be read.');
    return view.data;
  }
}
