import { useId, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useDialog } from "../../lib/useDialog";
import { cn } from "../../lib/cn";
import { Button } from "./Button";

interface OverlayBase {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  /** Extra class on the overlay, e.g. "overlay--blur" for a frosted backdrop. */
  overlayClassName?: string;
  /** Extra class on the dialog panel, e.g. a wider chat window. */
  dialogClassName?: string;
}

function DialogShell({
  open, onClose, title, children, footer, variant, side, overlayClassName, dialogClassName,
}: OverlayBase & { variant: "modal" | "drawer"; side?: "left" | "right" }) {
  const ref = useDialog(open, onClose);
  const titleId = useId();
  if (!open) return null;

  return createPortal(
    <div
      className={cn("overlay", variant === "modal" ? "overlay--modal" : `overlay--drawer-${side}`, overlayClassName)}
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cn("dialog", `dialog--${variant}`, dialogClassName)}
      >
        <div className="dialog__header">
          <h2 className="dialog__title" id={titleId}>{title}</h2>
          <Button variant="ghost" size="sm" iconOnly aria-label="Close" onClick={onClose}>
            <X size={18} aria-hidden="true" />
          </Button>
        </div>
        <div className="dialog__body">{children}</div>
        {footer ? <div className="dialog__footer">{footer}</div> : null}
      </div>
    </div>,
    document.body,
  );
}

export function Modal(props: OverlayBase) {
  return <DialogShell {...props} variant="modal" />;
}

export function Drawer({ side = "left", ...props }: OverlayBase & { side?: "left" | "right" }) {
  return <DialogShell {...props} variant="drawer" side={side} />;
}
