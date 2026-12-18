import React, { Suspense, lazy, useState } from "react";
import { isTauriRuntime } from "./bridge";

type WindowMode =
  | "orb"
  | "command-bar"
  | "pip-stage"
  | "settings"
  | "action-overlay"
  | "ambient-stage";

const OrbWindow = lazy(() =>
  import("./windows/OrbWindow").then((m) => ({ default: m.OrbWindow })),
);
const AmbientStageWindow = lazy(() =>
  import("./windows/AmbientStageWindow").then((m) => ({
    default: m.AmbientStageWindow,
  })),
);
const CommandBarWindow = lazy(() =>
  import("./windows/CommandBarWindow").then((m) => ({
    default: m.CommandBarWindow,
  })),
);
const PipStageWindow = lazy(() =>
  import("./windows/PipStageWindow").then((m) => ({
    default: m.PipStageWindow,
  })),
);
const SettingsWindow = lazy(() =>
  import("./windows/SettingsWindow").then((m) => ({
    default: m.SettingsWindow,
  })),
);
const ActionOverlayWindow = lazy(() =>
  import("./windows/ActionOverlayWindow").then((m) => ({
    default: m.ActionOverlayWindow,
  })),
);
const DevPreviewChrome = import.meta.env.DEV
  ? lazy(() =>
      import("./dev/DevPreviewChrome").then((m) => ({
        default: m.DevPreviewChrome,
      })),
    )
  : null;

function resolveInitialWindow(): WindowMode {
  const params = new URLSearchParams(window.location.search);
  const w = params.get("window");
  if (
    w === "command-bar" ||
    w === "settings" ||
    w === "pip-stage" ||
    w === "action-overlay" ||
    w === "ambient-stage" ||
    w === "orb"
  ) {
    return w;
  }
  return "orb";
}

export function App(): React.ReactElement {
  const [windowMode, setWindowMode] = useState<WindowMode>(resolveInitialWindow);
  const showDevChrome =
    import.meta.env.DEV && !isTauriRuntime() && DevPreviewChrome !== null;

  return (
    <Suspense fallback={null}>
      {showDevChrome && DevPreviewChrome && (
        <DevPreviewChrome
          windowMode={windowMode}
          onSelectWindowMode={setWindowMode}
        />
      )}

      {windowMode === "orb" && <OrbWindow />}
      {windowMode === "ambient-stage" && <AmbientStageWindow />}
      {windowMode === "command-bar" && <CommandBarWindow />}
      {windowMode === "pip-stage" && <PipStageWindow />}
      {windowMode === "settings" && <SettingsWindow />}
      {windowMode === "action-overlay" && <ActionOverlayWindow />}
    </Suspense>
  );
}
