import { useEffect, useState } from 'react';
import type { AppStatus, PairingStatus } from '../shared/ipc.ts';
import type { PairingChange } from '../core/pairing.ts';
import { send } from './App.tsx';
import { Confirm } from './Confirm.tsx';
import { QrCode } from './QrCode.tsx';

/** Pairing a tablet or a phone with the running app. */
export function DevicesPart({ app, pairing }: { app: AppStatus; pairing: PairingStatus }) {
  const { key, run } = app;
  const { view, busy } = pairing;
  const change = (what: PairingChange) => () => {
    send({ do: 'pairing', key, change: what });
  };
  const address = view?.addresses[0];

  return (
    <section className="part">
      <header>
        <h2>Other devices</h2>
        {view && (
          <label className="pick">
            <input
              type="checkbox"
              role="switch"
              checked={view.on}
              disabled={busy}
              onChange={change({ action: view.on ? 'off' : 'on' })}
            />
            Let paired devices in
          </label>
        )}
      </header>

      {!view && (
        <div className="row">
          <p className="grow">Use {app.name} from a tablet or a phone on your network.</p>
          {run.state === 'stopped' ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                send({ do: 'start', key });
              }}
            >
              Start to pair
            </button>
          ) : (
            <span className="quiet">Waiting for the app</span>
          )}
        </div>
      )}
      {(pairing.error ?? view?.error) && (
        <p className="note wrong" role="alert">
          {pairing.error ?? view?.error}
        </p>
      )}
      {view && !view.on && <p className="quiet">Off: only this computer can use {app.name}.</p>}

      {view?.on && pairing.reachable === false && (
        <div className="note row">
          <p className="grow">
            Windows Firewall may block your devices. Allowing them asks for your permission once.
          </p>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              send({ do: 'open-firewall', key });
            }}
          >
            Allow devices
          </button>
        </div>
      )}

      {view?.on && !address && <p>This computer is not on a network your devices can reach.</p>}
      {view?.on && address && (
        <div className="pair">
          <QrCode value={address} label={`QR code for ${address}`} />
          <div className="stack">
            <p>
              Scan this with the device, or open{' '}
              {view.addresses.map((each, index) => (
                <span key={each}>
                  {index > 0 && ' or '}
                  <b className="wrap">{each}</b>
                </span>
              ))}
            </p>
            {view.code ? (
              <Code key={view.code.until} digits={view.code.digits} until={view.code.until} />
            ) : (
              <p className="quiet">A new device needs a code. Paired ones don’t.</p>
            )}
            <div>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={change({ action: 'code' })}
              >
                {view.code ? 'Make another code' : 'Show a pairing code'}
              </button>
            </div>
          </div>
        </div>
      )}

      {view && view.devices.length > 0 && (
        <>
          <ul className="items" aria-label="Paired devices">
            {view.devices.map(({ id, name, seen }) => (
              <li key={id}>
                <div>
                  <b>{name ?? 'A device'}</b>
                  {seen && (
                    <small>
                      Last used{' '}
                      {new Date(seen * 1000).toLocaleString(undefined, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </small>
                  )}
                </div>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  aria-label={`Remove ${name ?? 'the device'}`}
                  onClick={change({ action: 'remove', device: id })}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
          {view.devices.length > 1 && (
            <div className="after">
              <Confirm
                label="Remove all devices"
                title="Remove all devices?"
                verb="Remove all"
                disabled={busy}
                onConfirm={change({ action: 'remove', device: 'all' })}
              >
                <p>Each one needs a new code before it can use {app.name} again.</p>
              </Confirm>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Code({ digits, until }: { digits: string; until: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const left = Math.max(0, Math.round(until - now / 1000));
  if (left === 0) return <p>That code has ended. Make another one.</p>;
  const time = `${String(Math.floor(left / 60))}:${String(left % 60).padStart(2, '0')}`;
  return (
    <div>
      <p className="digits" aria-label={`Pairing code ${digits.replaceAll(/\B/g, ' ')}`}>
        {digits.slice(0, 3)} {digits.slice(3)}
      </p>
      <p className="quiet">For one device, during the next {time}</p>
    </div>
  );
}
