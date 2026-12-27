import { useState } from 'react';
import type { HangarStatus, TokenStatus } from '../shared/ipc.ts';
import { TOKEN_URL } from '../shared/links.ts';
import { send } from './App.tsx';
import { Changes } from './Changes.tsx';
import { Confirm } from './Confirm.tsx';
import { Tabs } from './Tabs.tsx';

export function SettingsPage({ status, first }: { status: HangarStatus; first?: 'token' }) {
  const { token, selfUpdate } = status;
  const refused = token.needed && token.saved && token.rejected;
  return (
    <>
      <h1>Settings</h1>
      <Tabs
        label="Settings"
        first={first}
        tabs={[
          {
            id: 'token',
            title: 'GitHub access',
            mark: refused
              ? { text: 'Refused', state: 'bad' }
              : token.needed && !token.saved
                ? { text: 'Token needed', state: 'bad' }
                : undefined,
            panel: <TokenPart token={token} />,
          },
          {
            id: 'hangar',
            title: 'Hangar',
            mark: selfUpdate.error
              ? { text: 'Problem', state: 'bad' }
              : isWaiting(status)
                ? { text: 'Update', state: 'good' }
                : undefined,
            panel: <HangarPart status={status} />,
          },
        ]}
      />
    </>
  );
}

const isWaiting = ({ selfUpdate: { state } }: HangarStatus) =>
  state === 'available' || state === 'ready';

function tokenState({ saved, needed, rejected, expires }: TokenStatus) {
  if (!needed) {
    return (
      <p>
        No token is needed: every repository you connected is public.
        {saved && ' One is saved, and you can remove it.'}
      </p>
    );
  }
  if (!saved) return <p>A repository you connected is private. Save a token that can read it.</p>;
  if (rejected) {
    return (
      <p className="bad">
        GitHub refuses this token: it has expired or was deleted. Save a new one.
      </p>
    );
  }
  if (!expires) return <p className="good">A token is saved.</p>;
  const days = Math.ceil((new Date(expires).getTime() - Date.now()) / 86_400_000);
  const date = new Date(expires).toLocaleDateString(undefined, { dateStyle: 'long' });
  return days <= 14 ? (
    <p className="bad">
      The token ends on {date}. Make a new one before then: your apps keep working, updates stop.
    </p>
  ) : (
    <p className="good">A token is saved. It ends on {date}.</p>
  );
}

function TokenPart({ token }: { token: TokenStatus }) {
  const [typed, setTyped] = useState('');
  const form = (
    <>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          send({ do: 'set-token', token: typed });
          setTyped('');
        }}
      >
        <input
          className="grow"
          type="password"
          value={typed}
          autoComplete="off"
          placeholder="github_pat_"
          aria-label="GitHub token"
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <button className="btn" disabled={typed.trim() === ''}>
          {token.saved ? 'Replace the token' : 'Save the token'}
        </button>
        {token.saved && (
          <Confirm
            label="Remove it"
            title="Remove the token?"
            verb="Remove"
            onConfirm={() => {
              send({ do: 'set-token', token: null });
            }}
          >
            <p>
              {token.needed
                ? 'Your apps keep working, but those from private repositories get no more updates. '
                : 'No repository you connected needs it. '}
              Hangar can’t show it to you again.
            </p>
          </Confirm>
        )}
      </form>
      <details open={!token.saved}>
        <summary>How to make the token</summary>
        <ol>
          <li>
            Open{' '}
            <button
              type="button"
              className="link"
              onClick={() => {
                send({ do: 'open-web', url: TOKEN_URL });
              }}
            >
              GitHub’s new fine-grained token page
            </button>
            . Name it Hangar and give it an end date.
          </li>
          <li>
            Under Repository access, choose <b>Only select repositories</b>: each private repository
            you connect.
          </li>
          <li>
            Under Permissions, add <b>Contents</b> and leave it on <b>Read-only</b>. Nothing else.
          </li>
          <li>Generate it, copy it, and paste it here.</li>
        </ol>
      </details>
      <p className="quiet">
        It is encrypted for your Windows account, never shown again, and sent only to GitHub.
      </p>
    </>
  );
  return (
    <>
      {tokenState(token)}
      {token.broad && (
        <p className="note">
          This is a classic token: it can change every repository you have. A fine-grained token can
          be limited to reading the ones Hangar needs.
        </p>
      )}
      {token.needed || token.saved ? (
        form
      ) : (
        <details>
          <summary>Add a token for a private repository</summary>
          <div className="stack">{form}</div>
        </details>
      )}
    </>
  );
}

function HangarPart({ status }: { status: HangarStatus }) {
  const { selfUpdate, version } = status;
  const words = {
    unsupported: `Version ${version}, run from its source code: it can’t update itself.`,
    idle: `Version ${version}.`,
    failed: `Version ${version}.`,
    checking: 'Looking for a new version',
    'up-to-date': `Version ${version} is the newest.`,
    available: `Version ${selfUpdate.version ?? ''} is out. You have ${version}.`,
    downloading: `Downloading version ${selfUpdate.version ?? ''}`,
    ready: status.autoUpdate
      ? `Version ${selfUpdate.version ?? ''} is ready. It installs when you close Hangar.`
      : `Version ${selfUpdate.version ?? ''} is ready to install.`,
  }[selfUpdate.state];
  return (
    <>
      <p role="status">{words}</p>
      {selfUpdate.state === 'downloading' && (
        <progress value={selfUpdate.progress ?? 0} max={1} aria-label={words} />
      )}
      {selfUpdate.error && <p className="note wrong">{selfUpdate.error}</p>}
      {selfUpdate.changelog && <Changes changelog={selfUpdate.changelog} />}
      <div className="row">
        {isWaiting(status) && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              send({ do: 'restart-hangar' });
            }}
          >
            Update and restart
          </button>
        )}
        <button
          type="button"
          className="btn"
          disabled={selfUpdate.state === 'checking' || selfUpdate.state === 'unsupported'}
          onClick={() => {
            send({ do: 'check-hangar' });
          }}
        >
          Check for updates
        </button>
      </div>
      <label className="pick">
        <input
          type="checkbox"
          checked={status.autoUpdate}
          onChange={(event) => {
            send({ do: 'set-auto-update', on: event.target.checked });
          }}
        />
        Update Hangar when I close it
      </label>
      <label className="pick">
        <input
          type="checkbox"
          checked={status.openAtLogin}
          onChange={(event) => {
            send({ do: 'set-open-at-login', on: event.target.checked });
          }}
        />
        Open Hangar when Windows starts
      </label>
    </>
  );
}
