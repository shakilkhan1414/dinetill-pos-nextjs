"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import Alert from "@mui/material/Alert";
import Snackbar from "@mui/material/Snackbar";
import { ui } from "@/theme/tokens";

export type Toast = { severity: "success" | "error" | "info"; message: string };

const ToastContext = createContext<(toast: Toast) => void>(() => {});

/** Shows a short message at the bottom of the screen: `toast({ severity, message })`. */
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<(Toast & { id: number }) | null>(null);
  const [open, setOpen] = useState(false);
  const show = useCallback((toast: Toast) => {
    setCurrent({ ...toast, id: Date.now() });
    setOpen(true);
  }, []);
  return (
    <ToastContext value={show}>
      {children}
      <Snackbar
        key={current?.id}
        open={open}
        autoHideDuration={current?.severity === "error" ? 7000 : 4000}
        onClose={(_, reason) => reason !== "clickaway" && setOpen(false)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        // Above the phone tab bar.
        sx={{ bottom: { xs: "calc(76px + env(safe-area-inset-bottom, 0px))", sm: 24 } }}
      >
        <Alert
          severity={current?.severity ?? "info"}
          onClose={() => setOpen(false)}
          sx={{ width: "100%", minWidth: { sm: 320 }, border: `1px solid ${ui.line}`, bgcolor: ui.surface, color: ui.text, boxShadow: ui.shadowLg, fontWeight: 550 }}
        >
          {current?.message}
        </Alert>
      </Snackbar>
    </ToastContext>
  );
}
