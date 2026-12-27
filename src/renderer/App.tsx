import { useEffect, useState } from 'react';
import type { AppStatus, Command, HangarStatus } from '../shared/ipc.ts';
import { AppPage } from './AppPage.tsx';
import { ConnectPage } from './ConnectPage.tsx';
import { SettingsPage } from './SettingsPage.tsx';

export const send = (command: Command) => void window.hangar.send(command);

/** `token` is the settings, open on GitHub access. */
type View = 'app' | 'connect' | 'settings' | 'token';

export function App() {
  const [status, setStatus] = useState<HangarStatus>();
  const [view, setView] = useState<View>('app');
  useEffect(() => {
    const stop = window.hangar.onStatus(setStatus);
    void window.hangar.getStatus().then(setStatus);
    return stop;
  }, []);
  if (!status) return null;

  const current = status.apps.find(({ key }) => key === status.selected);
  // With nothing connected, connecting is the only thing to do.
  const shown = view === 'app' && !current ? 'connect' : view;
  const settingsNews =
    status.selfUpdate.state === 'ready' || status.selfUpdate.state === 'available'
      ? 'Settings: Hangar update'
      : status.token.rejected && status.token.needed
        ? 'Settings: token refused'
        : 'Settings';

  return (
    <div className="shell">
      <nav className="wall" aria-label="Apps">
        {status.apps.map((app) => (
          <button
            key={app.key}
            type="button"
            className="stand"
            title={app.name}
            aria-current={shown === 'app' && app.key === current?.key ? 'page' : undefined}
            onClick={() => {
              setView('app');
              send({ do: 'select', key: app.key });
            }}
          >
            <span className="plate" aria-hidden>
              {initials(app.name)}
            </span>
            <span>
              <b>{app.name}</b>
              <small className={app.run.state === 'running' ? 'good' : undefined}>
                {summary(app)}
              </small>
            </span>
          </button>
        ))}
        <div className="low">
          <NavButton view="connect" label="Connect a repository" shown={shown} onShow={setView} />
          <NavButton
            view="settings"
            label={settingsNews}
            shown={shown === 'token' ? 'settings' : shown}
            onShow={setView}
          />
        </div>
      </nav>
      <main className="bay" key={shown === 'app' ? current?.key : shown}>
        {status.error && (
          <p className="note wrong" role="alert">
            {status.error}
          </p>
        )}
        {shown === 'app' && current && (
          <AppPage
            app={current}
            hasToken={status.token.saved}
            onSettings={() => {
              setView('token');
            }}
          />
        )}
        {shown === 'connect' && (
          <ConnectPage
            hasToken={status.token.saved}
            onConnected={() => {
              setView('app');
            }}
            onSettings={() => {
              setView('token');
            }}
          />
        )}
        {shown === 'settings' && <SettingsPage status={status} />}
        {shown === 'token' && <SettingsPage status={status} first="token" />}
      </main>
    </div>
  );
}

function NavButton({
  view,
  label,
  shown,
  onShow,
}: {
  view: View;
  label: string;
  shown: View;
  onShow: (view: View) => void;
}) {
  return (
    <button
      type="button"
      className="nav"
      aria-current={shown === view ? 'page' : undefined}
      onClick={() => {
        onShow(view);
      }}
    >
      {label}
    </button>
  );
}

/** Two letters for the sign: `SP` for Sim Pilot. */
export function initials(name: string): string {
  const words = name.split(/[\s-]+/).filter(Boolean);
  const [first = '', second] = words;
  return (second ? first.slice(0, 1) + second.slice(0, 1) : first.slice(0, 2)).toUpperCase();
}

export const hasUpdate = ({ installed, latest }: AppStatus) =>
  installed.current !== undefined &&
  latest !== undefined &&
  latest.sha256 !== installed.current.sha256;

function summary(app: AppStatus): string {
  if (app.task.kind === 'downloading' || app.task.kind === 'installing') return 'Installing';
  if (app.run.state === 'running') return hasUpdate(app) ? 'Running, update ready' : 'Running';
  if (app.run.state === 'starting') return 'Starting';
  if (app.installed.current) return hasUpdate(app) ? 'Update ready' : app.installed.current.version;
  if (app.unpublished) return 'No release yet';
  return 'Not installed';
}
