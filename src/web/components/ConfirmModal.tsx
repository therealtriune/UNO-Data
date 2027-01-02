import React from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useModalA11y } from '../utils/useModalA11y';

interface Props {
  title: string;
  description: string;
  confirmLabel?: string;
  busy?: boolean;
  onConfirm: () => Promise<void> | void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<Props> = ({
  title,
  description,
  confirmLabel = 'Delete',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const dialogRef = useModalA11y<HTMLDivElement>(true, onCancel, { busy });

  return (
    <div className="modal-backdrop" onClick={() => { if (!busy) onCancel(); }}>
      <div
        ref={dialogRef}
        className="modal-dialog"
        style={{ maxWidth: 440 }}
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        aria-describedby="confirm-modal-desc"
      >
        <div className="modal-header">
          <div className="flex-row" style={{ gap: 12, alignItems: 'center' }}>
            <span
              className="modal-icon-badge"
              style={{
                background: 'var(--status-err-bg)',
                borderColor: 'color-mix(in srgb, var(--status-err) 18%, transparent)',
                color: 'var(--status-err)',
              }}
            >
              <AlertTriangle size={16} />
            </span>
            <h2 id="confirm-modal-title">{title}</h2>
          </div>
          <button
            type="button"
            className="modal-close-btn"
            onClick={() => { if (!busy) onCancel(); }}
            disabled={busy}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="modal-body">
          <p id="confirm-modal-desc" style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 13.5, lineHeight: 1.55 }}>
            {description}
          </p>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void onConfirm()} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
