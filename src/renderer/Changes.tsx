import type { Changelog } from '../shared/ipc.ts';
import { send } from './App.tsx';

/** `feat(ui): plan by voice` reads better as `Plan by voice`. */
function plain(title: string): string {
  const words = title.replace(/^[a-z]+(\([^)]*\))?!?:\s+/, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The pull requests an update brings or, folded once it is installed, those it brought. */
export function Changes({ changelog }: { changelog: Changelog }) {
  const { kind, state, pullRequests, truncated, compareUrl } = changelog;
  const open = (url: string) => () => {
    send({ do: 'open-web', url });
  };
  const all = (
    <button type="button" className="link" onClick={open(compareUrl)}>
      All changes on GitHub
    </button>
  );
  if (state === 'loading') return <p className="quiet">Reading what changes</p>;
  if (pullRequests.length === 0) {
    if (kind === 'installed') return null;
    return (
      <p>
        {state === 'failed'
          ? 'The list of changes can’t be read. '
          : 'No pull request in this one. '}
        {all}
      </p>
    );
  }
  return (
    <details open={kind === 'available'}>
      <summary>
        {kind === 'available' ? 'What the update brings' : 'What the last update brought'}
      </summary>
      <ul className="changes">
        {pullRequests.map(({ number, title, url }) => (
          <li key={number}>
            <button type="button" className="link" onClick={open(url)}>
              {plain(title)}
            </button>
          </li>
        ))}
        {truncated && <li className="quiet">Older changes are not listed.</li>}
        <li>{all}</li>
      </ul>
    </details>
  );
}
