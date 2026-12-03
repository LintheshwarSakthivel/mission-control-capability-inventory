interface ModalProps {
  open: boolean;
  title: string;
  message: string;
  onClose: () => void;
}

export function Modal({ open, title, message, onClose }: ModalProps) {
  return (
    <div
      className={`modalbg ${open ? 'open' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-hidden={!open}
    >
      <div className="modal">
        <h2>{title}</h2>
        <p className="muted">{message}</p>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 20 }}>
          <button type="button" className="btn primary" onClick={onClose}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
