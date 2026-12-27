import { useId, useRef, type ReactNode } from 'react';

/** A button for something that can't be undone, behind one question. */
export function Confirm({
  label,
  title,
  verb,
  disabled = false,
  onAsk,
  onConfirm,
  children,
}: {
  label: string;
  title: string;
  verb: string;
  disabled?: boolean;
  onAsk?: () => void;
  onConfirm: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  return (
    <>
      <button
        type="button"
        className="btn danger"
        disabled={disabled}
        onClick={() => {
          onAsk?.();
          dialog.current?.showModal();
        }}
      >
        {label}
      </button>
      <dialog ref={dialog} aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        {children}
        <div className="row">
          <button
            type="button"
            className="btn danger"
            disabled={disabled}
            onClick={() => {
              dialog.current?.close();
              onConfirm();
            }}
          >
            {verb}
          </button>
          <button type="button" className="btn" autoFocus onClick={() => dialog.current?.close()}>
            Cancel
          </button>
        </div>
      </dialog>
    </>
  );
}
