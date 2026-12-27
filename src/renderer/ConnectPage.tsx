import { useEffect, useRef, useState } from 'react';
import { MANIFEST_TEMPLATE } from '../core/template.ts';
import type { Preview, RepoList } from '../shared/ipc.ts';
import { MANIFEST_HELP_URL } from '../shared/links.ts';
import { send } from './App.tsx';

export function ConnectPage({
  hasToken,
  onConnected,
  onSettings,
}: {
  hasToken: boolean;
  onConnected: () => void;
  onSettings: () => void;
}) {
  const [list, setList] = useState<RepoList>();
  const [typed, setTyped] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [looking, setLooking] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const result = useRef<HTMLDivElement>(null);
  useEffect(() => {
    void window.hangar.repos().then(setList);
  }, [hasToken]);

  // The list below may be long: what was found must be in sight, and next for the keyboard.
  useEffect(() => {
    if (preview?.ok) result.current?.focus({ preventScroll: true });
  }, [preview]);

  const look = (repo: string) => {
    form.current?.scrollIntoView({ block: 'nearest' });
    setLooking(true);
    setPreview(undefined);
    void window.hangar
      .look(repo)
      .then(setPreview)
      .finally(() => {
        setLooking(false);
      });
  };
  const free = list?.ok ? list.repos.filter(({ connected }) => !connected) : [];

  return (
    <div className="stack">
      <h1>Connect a repository</h1>
      <p>Hangar installs the app a repository publishes, private or public.</p>
      <form
        ref={form}
        className="row look"
        onSubmit={(event) => {
          event.preventDefault();
          look(typed);
        }}
      >
        <input
          className="grow"
          type="text"
          value={typed}
          placeholder="owner/name"
          aria-label="Repository, as owner/name or its GitHub address"
          spellCheck={false}
          onChange={(event) => {
            setTyped(event.target.value);
          }}
        />
        <button className="btn" disabled={looking || typed.trim() === ''}>
          {looking ? 'Looking' : 'Look at it'}
        </button>
      </form>
      <div ref={result} tabIndex={-1} aria-live="polite">
        {preview && (
          <PreviewNote preview={preview} onConnected={onConnected} onSettings={onSettings} />
        )}
      </div>

      <section className="part">
        <header>
          <h2>Yours</h2>
        </header>
        {!list && (
          <p className="quiet" role="status">
            Reading your repositories
          </p>
        )}
        {list && !list.ok && <p className="note wrong">{list.error}</p>}
        {list?.ok && free.length === 0 && (
          <p className="quiet">There is no other repository to show.</p>
        )}
        {!hasToken && list?.ok && (
          <p className="quiet">Only public repositories are listed. They need no token.</p>
        )}
        <ul className="items">
          {free.map(({ name, private: secret }) => (
            <li key={name}>
              <div>
                <b className="wrap">{name}</b>
                <small>{secret ? 'Private' : 'Public'}</small>
              </div>
              <button
                type="button"
                className="btn"
                aria-label={`Look at ${name}`}
                disabled={looking}
                onClick={() => {
                  setTyped(name);
                  look(name);
                }}
              >
                Look at it
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function PreviewNote({
  preview,
  onConnected,
  onSettings,
}: {
  preview: Preview;
  onConnected: () => void;
  onSettings: () => void;
}) {
  const [copied, setCopied] = useState(false);
  if (!preview.ok) {
    return (
      <div className="note wrong stack" role="alert">
        <p>{preview.error}</p>
        {preview.needsToken && (
          <div>
            <button type="button" className="btn" onClick={onSettings}>
              Go to settings
            </button>
          </div>
        )}
      </div>
    );
  }
  const { repo, app } = preview;
  if (preview.connected) return <p className="note">{repo} is already connected.</p>;
  if (!app) {
    return (
      <div className="note stack">
        <p>
          <b>{repo} has no hangar.json yet.</b> This file tells Hangar which release file to install
          and how to start the app. Add it to the repository, starting from this:
        </p>
        <pre tabIndex={0}>{MANIFEST_TEMPLATE}</pre>
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              void navigator.clipboard.writeText(MANIFEST_TEMPLATE).then(() => {
                setCopied(true);
              });
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <button
            type="button"
            className="link"
            onClick={() => {
              send({ do: 'open-web', url: MANIFEST_HELP_URL });
            }}
          >
            How to write it
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="note stack">
      <h2>{app.name}</h2>
      <p>{app.description}</p>
      <dl className="facts">
        <dt>From</dt>
        <dd>
          {repo}, {preview.private ? 'private' : 'public'}
        </dd>
        <dt>Runs</dt>
        <dd className="wrap">{app.runs}</dd>
        {app.needs.length > 0 && (
          <>
            <dt>Uses</dt>
            <dd>{app.needs.join(', ')}</dd>
          </>
        )}
        <dt>Tablet and phone</dt>
        <dd>{app.pairing ? 'Can be paired' : 'No'}</dd>
      </dl>
      <p>
        Its programs run on this computer with your rights, now and after every update. Connect it
        only if you trust whoever can change this repository.
      </p>
      <div>
        <button
          type="button"
          className="btn main"
          onClick={() => {
            void window.hangar.send({ do: 'connect', repo }).then(onConnected);
          }}
        >
          Connect
        </button>
      </div>
    </div>
  );
}
