import { useId, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface Tab {
  id: string;
  title: string;
  /** A word or two on the tab, for what waits behind it. */
  mark?: { text: string; state: 'good' | 'bad' } | undefined;
  panel: ReactNode;
}

/** The parts of a page, one at a time. Opens on `first`, or on the first tab with a mark. */
export function Tabs({
  label,
  tabs,
  first,
}: {
  label: string;
  tabs: [Tab, ...Tab[]];
  first?: string | undefined;
}) {
  const base = useId();
  // Kept from here on: a tab that comes or gets a mark later never takes the person's place.
  const [picked, setPicked] = useState(
    () => first ?? (tabs.find(({ mark }) => mark) ?? tabs[0]).id,
  );
  const shown = tabs.find(({ id }) => id === picked) ?? tabs[0];

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(shown);
    const to = {
      ArrowRight: (at + 1) % tabs.length,
      ArrowLeft: (at - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    const next = to === undefined ? undefined : tabs[to];
    if (to === undefined || !next) return;
    event.preventDefault();
    setPicked(next.id);
    event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  };

  return (
    <div className="tabs">
      <div role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {tabs.map(({ id, title, mark }) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`${base}-${id}`}
            aria-selected={id === shown.id}
            aria-controls={id === shown.id ? `${base}-panel` : undefined}
            tabIndex={id === shown.id ? 0 : -1}
            onClick={() => {
              setPicked(id);
            }}
          >
            {title}
            {mark && (
              <>
                {' '}
                <small className={mark.state}>{mark.text}</small>
              </>
            )}
          </button>
        ))}
      </div>
      <div
        key={shown.id}
        role="tabpanel"
        id={`${base}-panel`}
        aria-labelledby={`${base}-${shown.id}`}
        className="stack"
      >
        {shown.panel}
      </div>
    </div>
  );
}
