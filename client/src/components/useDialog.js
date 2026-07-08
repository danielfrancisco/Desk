import { useEffect, useRef } from "react";

const FOCUSABLE =
  'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

// Accessibility behavior shared by every modal dialog: Escape closes, focus
// moves into the dialog on open, Tab cycles inside it (focus trap), and focus
// returns to whatever opened it on close. Attach the returned ref to the
// dialog card element.
export function useDialog(onClose) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const opener = document.activeElement;

    // Focus the first useful control (skip the × close button when possible).
    const focusables = () => [...dialog.querySelectorAll(FOCUSABLE)].filter((el) => !el.disabled);
    const first = focusables().find((el) => el.getAttribute("aria-label") == null) || focusables()[0];
    first?.focus();

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose?.();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    dialog.addEventListener("keydown", onKeyDown);
    return () => {
      dialog.removeEventListener("keydown", onKeyDown);
      opener?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return ref;
}
