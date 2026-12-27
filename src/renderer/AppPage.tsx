import { useState } from 'react';
import type { Build } from '../core/releases.ts';
import type { AppProblem, AppStatus } from '../shared/ipc.ts';
import { hasUpdate, initials, send } from './App.tsx';
import { Changes } from './Changes.tsx';
import { Confirm } from './Confirm.tsx';
import { DevicesPart } from './DevicesPart.tsx';
import { Tabs, type Tab } from './Tabs.tsx';

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(0)} MB`;
const describe = (build: Build) =>
  `${build.version}, ${new Date(build.builtAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}`;

export function AppPage({
  app,
  hasToken,
  onSettings,
}: {
  app: AppStatus;
  hasToken: boolean;
  onSettings: () => void;
}) {
  return (
    <>
      <header className="head">
        <span className="location" aria-hidden>
          {initials(app.name)}
        </span>
        <div>
          <h1>{app.name}</h1>
          <p>{app.description || app.repo}</p>
        </div>
      </header>
      {!app.needsToken || hasToken || app.installed.current || app.task.kind !== 'idle' ? (
        <NextStep app={app} />
      ) : (
        <div className="go">
          <button type="button" className="btn main" onClick={onSettings}>
            Add your GitHub token
          </button>
          <p className="say quiet">GitHub shows {app.repo} only to a token that can read it.</p>
        </div>
      )}
      {app.run.error && (
        <p className="note wrong" role="alert">
          {app.run.error}
        </p>
      )}
      <Problem app={app} part="top" />
      <Tabs label={app.name} tabs={parts(app)} />
    </>
  );
}

const countMissing = ({ needs, folders }: AppStatus) =>
  folders.filter(({ path }) => !path).length +
  needs.items.filter(({ state }) => state === 'missing').length;

function parts(app: AppStatus): [Tab, ...Tab[]] {
  const missing = countMissing(app);
  const problem = (part: AppProblem['part']): Tab['mark'] =>
    app.error?.part === part ? { text: 'Problem', state: 'bad' } : undefined;
  const version: Tab = {
    id: 'version',
    title: 'Version',
    mark: problem('version') ?? (hasUpdate(app) ? { text: 'Update', state: 'good' } : undefined),
    panel: <VersionPart app={app} />,
  };
  const place: Tab = {
    id: 'place',
    title: 'On this computer',
    mark: problem('place'),
    panel: <PlacePart app={app} />,
  };
  const needs: Tab = {
    id: 'needs',
    title: 'What it needs',
    mark:
      problem('needs') ??
      (missing > 0 ? { text: `${String(missing)} missing`, state: 'bad' } : undefined),
    panel: <NeedsPart app={app} missing={missing} />,
  };
  const rest: [Tab, ...Tab[]] =
    app.needs.items.length > 0 || app.folders.length > 0
      ? [needs, version, place]
      : [version, place];
  if (!app.pairing || !app.installed.current) return rest;
  const devices: Tab = {
    id: 'devices',
    title: 'Other devices',
    panel: <DevicesPart app={app} pairing={app.pairing} />,
  };
  return [devices, ...rest];
}

/** What went wrong, shown where the person asked for it. */
function Problem({ app: { error }, part }: { app: AppStatus; part: AppProblem['part'] }) {
  if (error?.part !== part) return null;
  return (
    <p className="note wrong" role="alert">
      {error.text}
    </p>
  );
}

/** The one thing to do now, and what surrounds it. */
function NextStep({ app }: { app: AppStatus }) {
  const { key, task, run, installed, latest } = app;
  if (task.kind !== 'idle' && !(task.kind === 'checking' && installed.current)) {
    const words = {
      checking: 'Looking on GitHub',
      downloading:
        task.kind === 'downloading'
          ? `Downloading ${megabytes(task.receivedBytes)} of ${megabytes(task.totalBytes)}`
          : '',
      installing: 'Installing',
      uninstalling: 'Uninstalling',
      moving: 'Moving to the new folder',
    }[task.kind];
    return (
      <div className="go" role="status">
        <div className="say">
          <p>{words}</p>
          {task.kind === 'downloading' ? (
            <progress value={task.receivedBytes} max={task.totalBytes} aria-label={words} />
          ) : (
            <progress aria-label={words} />
          )}
        </div>
      </div>
    );
  }
  const update = hasUpdate(app) && latest && (
    <button
      type="button"
      className="btn"
      disabled={task.kind !== 'idle'}
      onClick={() => {
        send({ do: 'install', key });
      }}
    >
      Update to {latest.version}
    </button>
  );
  if (!installed.current) {
    return (
      <div className="go">
        {latest ? (
          <>
            <button
              type="button"
              className="btn main"
              onClick={() => {
                send({ do: 'install', key });
              }}
            >
              Install
            </button>
            <p className="say quiet">
              Version {latest.version}, {megabytes(latest.sizeBytes)}
            </p>
          </>
        ) : (
          <>
            <button
              type="button"
              className="btn main"
              onClick={() => {
                send({ do: 'check', key });
              }}
            >
              Look again
            </button>
            <p className="say quiet">
              {app.unpublished
                ? `${app.repo} has published nothing on this channel yet.`
                : app.known
                  ? 'There is nothing to install yet.'
                  : `Hangar has not read ${app.repo} yet.`}
            </p>
          </>
        )}
      </div>
    );
  }
  const words = {
    stopped: 'Stopped',
    starting: 'Starting',
    running: 'Running',
    stopping: 'Stopping',
  }[run.state];
  return (
    <div className="go">
      {run.state === 'running' ? (
        <button
          type="button"
          className="btn main"
          onClick={() => {
            send({ do: 'open', key });
          }}
        >
          Open
        </button>
      ) : (
        <button
          type="button"
          className="btn main"
          disabled={run.state !== 'stopped'}
          onClick={() => {
            send({ do: 'start', key });
          }}
        >
          Start
        </button>
      )}
      {(run.state === 'running' || run.state === 'starting') && (
        <button
          type="button"
          className="btn"
          onClick={() => {
            send({ do: 'stop', key });
          }}
        >
          Stop
        </button>
      )}
      {update}
      <p className={run.state === 'running' ? 'good' : 'quiet'} role="status">
        {words}
      </p>
      {update && run.state !== 'stopped' && <p className="quiet">Updating restarts {app.name}.</p>}
    </div>
  );
}

function NeedsPart({ app, missing }: { app: AppStatus; missing: number }) {
  const { key, needs, folders } = app;
  const STATES = {
    ok: <span className="good">Ready</span>,
    missing: <span className="bad">Missing</span>,
    optional: <span className="quiet">Optional</span>,
  };
  return (
    <>
      <div className="row">
        <p className="grow quiet" role="status">
          {missing === 0 && needs.items.length > 0 && 'Nothing is missing.'}
        </p>
        <button
          type="button"
          className="btn"
          disabled={needs.checking}
          onClick={() => {
            send({ do: 'check-needs', key });
          }}
        >
          {needs.checking ? 'Checking' : 'Check again'}
        </button>
      </div>
      <ul className="items">
        {folders.map(({ id, label, help, path }) => (
          <li key={id}>
            <div>
              <b>{label}</b>
              <small>{path ?? help ?? 'Choose where the app keeps this.'}</small>
            </div>
            <div className="row">
              {path ? STATES.ok : STATES.missing}
              <button
                type="button"
                className="btn"
                aria-label={`${path ? 'Change' : 'Choose'}: ${label}`}
                onClick={() => {
                  send({ do: 'choose-folder', key, folder: id });
                }}
              >
                {path ? 'Change' : 'Choose'}
              </button>
            </div>
          </li>
        ))}
        {needs.items.map((need) => (
          <li key={need.id}>
            <div>
              <b>{need.title}</b>
              <small>{need.detail}</small>
            </div>
            <div className="row">
              {STATES[need.state]}
              {need.fix && (
                <button
                  type="button"
                  className="btn"
                  disabled={needs.fixing !== undefined}
                  aria-label={`${need.fix.label}: ${need.title}`}
                  onClick={() => {
                    send({ do: 'fix-need', key, need: need.id });
                  }}
                >
                  {needs.fixing === need.id ? 'Working' : need.fix.label}
                </button>
              )}
            </div>
            {app.error?.need === need.id && <Problem app={app} part="needs" />}
          </li>
        ))}
      </ul>
    </>
  );
}

function VersionPart({ app }: { app: AppStatus }) {
  const { key, installed, latest, channel, task, changelog, run } = app;
  const canGoBack = installed.previous && installed.previous.sha256 !== latest?.sha256;
  const busy = task.kind !== 'idle';
  const newest = installed.current && latest && !hasUpdate(app) && app.error?.part !== 'version';
  return (
    <>
      <fieldset disabled={busy} aria-label="Channel">
        {(['stable', 'dev'] as const).map((value) => (
          <label key={value} className="pick">
            <input
              type="radio"
              name="channel"
              checked={channel === value}
              onChange={() => {
                send({ do: 'set-channel', key, channel: value });
              }}
            />
            {value === 'stable' ? 'Stable' : 'Development'}
          </label>
        ))}
      </fieldset>
      <dl className="facts">
        <dt>Installed</dt>
        <dd>{installed.current ? describe(installed.current) : 'Nothing'}</dd>
        {!newest && (
          <>
            <dt>Newest</dt>
            <dd>
              {latest ? describe(latest) : app.unpublished ? 'Nothing published' : 'Not known'}
            </dd>
          </>
        )}
      </dl>
      <p role="status" className={newest && !busy ? 'good' : 'quiet'}>
        {task.kind === 'checking'
          ? 'Looking on GitHub'
          : newest && `${latest.version} is the newest.`}
      </p>
      {channel === 'dev' && (
        <p className="quiet">Development is the newest work. It may be broken.</p>
      )}
      {changelog && <Changes changelog={changelog} />}
      <div className="row">
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            send({ do: 'check', key });
          }}
        >
          {task.kind === 'checking' ? 'Checking' : 'Check for updates'}
        </button>
        {canGoBack && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              send({ do: 'go-back', key });
            }}
          >
            Go back to {installed.previous?.version}
          </button>
        )}
        {canGoBack && run.state !== 'stopped' && (
          <span className="quiet">Going back restarts {app.name}.</span>
        )}
      </div>
      <Problem app={app} part="version" />
    </>
  );
}

function PlacePart({ app }: { app: AppStatus }) {
  const { key, place, port, defaultPort } = app;
  const busy = app.task.kind !== 'idle';
  return (
    <>
      <dl className="facts">
        <dt>Repository</dt>
        <dd>
          <button
            type="button"
            className="link"
            onClick={() => {
              send({ do: 'open-web', url: `https://github.com/${app.repo}` });
            }}
          >
            {app.repo}
          </button>
          {app.private === undefined ? '' : app.private ? ' (private)' : ' (public)'}
        </dd>
        <dt>Folder</dt>
        <dd className="path">{place.path}</dd>
      </dl>
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={() => {
            send({ do: 'show-files', key });
          }}
        >
          Show files
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            send({ do: 'show-log', key });
          }}
        >
          Show log
        </button>
      </div>
      <details>
        <summary>Change the folder or the port</summary>
        <div className="stack">
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => {
                send({ do: 'move', key });
              }}
            >
              Move to another folder
            </button>
            {!place.isDefault && (
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  send({ do: 'move-back', key });
                }}
              >
                Move back to Hangar’s folder
              </button>
            )}
          </div>
          {defaultPort !== undefined && (
            <PortForm key={port} appKey={key} port={port ?? defaultPort} usual={defaultPort} />
          )}
        </div>
      </details>
      <Leave app={app} disabled={busy} />
      <Problem app={app} part="place" />
    </>
  );
}

function PortForm({ appKey, port, usual }: { appKey: string; port: number; usual: number }) {
  const [typed, setTyped] = useState(String(port));
  const wanted = Number(typed);
  const valid = Number.isInteger(wanted) && wanted >= 1024 && wanted <= 65535;
  return (
    <form
      className="row"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) send({ do: 'set-port', key: appKey, port: wanted === usual ? null : wanted });
      }}
    >
      <label className="row">
        Port
        <input
          type="number"
          min={1024}
          max={65535}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
      </label>
      <button className="btn" disabled={!valid || wanted === port}>
        Use this port
      </button>
      <span className="quiet">Usually {usual}. A running app restarts.</span>
    </form>
  );
}

/** Uninstall or disconnect, each behind one question. */
function Leave({ app, disabled }: { app: AppStatus; disabled: boolean }) {
  const [deleteData, setDeleteData] = useState(false);
  const common = {
    disabled,
    onAsk: () => {
      setDeleteData(false);
    },
  };
  const data = app.keepsData ? (
    <label className="pick">
      <input
        type="checkbox"
        checked={deleteData}
        onChange={(event) => {
          setDeleteData(event.target.checked);
        }}
      />
      Also delete its settings and data
    </label>
  ) : (
    <p>The settings it keeps itself stay, for the next time.</p>
  );
  return (
    <div className="row">
      {app.installed.current && (
        <Confirm
          {...common}
          label="Uninstall"
          title={`Uninstall ${app.name}?`}
          verb="Uninstall"
          onConfirm={() => {
            send({ do: 'uninstall', key: app.key, keepData: !deleteData });
          }}
        >
          <p>
            Its program is removed from this computer. You can install it again. Files you keep in
            folders you chose stay.
          </p>
          {data}
        </Confirm>
      )}
      <Confirm
        {...common}
        label="Disconnect the repository"
        title={`Disconnect ${app.name}?`}
        verb="Disconnect"
        onConfirm={() => {
          send({ do: 'disconnect', key: app.key, keepData: !deleteData });
        }}
      >
        <p>
          Its program is removed, and Hangar forgets the repository. Nothing changes on GitHub.
          Files you keep in folders you chose stay.
        </p>
        {data}
      </Confirm>
    </div>
  );
}
