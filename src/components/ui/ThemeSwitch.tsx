"use client";

import { useSyncExternalStore } from "react";
import { useColorScheme } from "@mui/material/styles";
import { Monitor, Moon, Sun } from "lucide-react";
import Segmented from "./Segmented";

type Mode = "system" | "light" | "dark";

const noSubscription = () => () => {};

/** Light, dark, or whatever the device uses (the default). Remembered on this device. */
export default function ThemeSwitch() {
  const { mode, setMode } = useColorScheme();
  // The stored choice is only known in the browser; nothing is marked until then.
  const mounted = useSyncExternalStore(noSubscription, () => true, () => false);
  return (
    <Segmented<Mode>
      fullWidth
      ariaLabel="Colour theme"
      value={mounted ? (mode ?? "system") : null}
      onChange={setMode}
      options={[
        { value: "system", label: "System", icon: <Monitor size={16} /> },
        { value: "light", label: "Light", icon: <Sun size={16} /> },
        { value: "dark", label: "Dark", icon: <Moon size={16} /> },
      ]}
    />
  );
}
