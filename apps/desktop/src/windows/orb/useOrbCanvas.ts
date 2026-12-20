import { useEffect, type MutableRefObject } from "react";
import type { getSharedOrbRegistry } from "@heymoss/orb-engine";
import type { HeyMossConfig, OrbState } from "@heymoss/shared";
import type { LiveVoiceAudioSample } from "../../components/LiveVoiceWaveform";
import type {
  RealtimeMicCapture,
  StreamingSpeechPlayer,
} from "../../voice/voiceEngine";

type OrbRegistry = ReturnType<typeof getSharedOrbRegistry>;
type OrbThemeInstance = ReturnType<OrbRegistry["create"]>;

export interface UseOrbCanvasParams {
  registry: OrbRegistry;
  orbThemeId: string;
  canvasSize: number;
  previewDemo: string | null;
  orbHostRef: MutableRefObject<HTMLDivElement | null>;
  themeInstanceRef: MutableRefObject<OrbThemeInstance | null>;
  canvasSizeRef: MutableRefObject<number>;
  orbStateRef: MutableRefObject<OrbState>;
  configRef: MutableRefObject<HeyMossConfig>;
  idleAsleepRef: MutableRefObject<boolean>;
  ambientQuietArmedRef: MutableRefObject<boolean>;
  activeAutoStopRef: MutableRefObject<boolean>;
  silentAckPulseUntilRef: MutableRefObject<number>;
  pointerOffsetRef: MutableRefObject<[number, number]>;
  dragOffsetRef: MutableRefObject<[number, number]>;
  moveInertiaRef: MutableRefObject<[number, number]>;
  liveAudioSampleRef: MutableRefObject<LiveVoiceAudioSample>;
  micRef: MutableRefObject<RealtimeMicCapture | null>;
  ttsRef: MutableRefObject<StreamingSpeechPlayer | null>;
}

/**
 * Manages the active Orb theme lifecycle, 60fps spring-inertia render loop,
 * live microphone/TTS amplitude coupling, canvas self-healing, and DPR resizing.
 */
export function useOrbCanvas({
  registry,
  orbThemeId,
  canvasSize,
  previewDemo,
  orbHostRef,
  themeInstanceRef,
  canvasSizeRef,
  orbStateRef,
  configRef,
  idleAsleepRef,
  ambientQuietArmedRef,
  activeAutoStopRef,
  silentAckPulseUntilRef,
  pointerOffsetRef,
  dragOffsetRef,
  moveInertiaRef,
  liveAudioSampleRef,
  micRef,
  ttsRef,
}: UseOrbCanvasParams): void {
  useEffect(() => {
    const host = orbHostRef.current;
    if (!host) return;

    const theme = registry.create(orbThemeId);
    themeInstanceRef.current = theme;
    const initCfg = configRef.current;
    theme.mount(host, {
      eyeTracking: initCfg.companionBehavior?.eyeTracking ?? true,
      audioResonance: initCfg.companionBehavior?.audioResonance ?? true,
    });
    const dpr = window.devicePixelRatio || 1;
    const initSize = canvasSizeRef.current;
    theme.resize(initSize, initSize, dpr);

    let rafId = 0;
    let lastRenderTs = 0;
    const render = (ts: number) => {
      const dt =
        lastRenderTs === 0
          ? 0.016
          : Math.max(0.004, Math.min(0.05, (ts - lastRenderTs) / 1000));
      lastRenderTs = ts;

      const decay = Math.exp(-dt * 8.5);
      moveInertiaRef.current = [
        Math.abs(moveInertiaRef.current[0]) < 0.004
          ? 0
          : moveInertiaRef.current[0] * decay,
        Math.abs(moveInertiaRef.current[1]) < 0.004
          ? 0
          : moveInertiaRef.current[1] * decay,
      ];

      const combinedDrag: [number, number] = [
        Math.max(
          -1,
          Math.min(1, dragOffsetRef.current[0] + moveInertiaRef.current[0]),
        ),
        Math.max(
          -1,
          Math.min(1, dragOffsetRef.current[1] + moveInertiaRef.current[1]),
        ),
      ];

      const state = orbStateRef.current;
      const cfg = configRef.current;
      const mic = micRef.current;
      const tts = ttsRef.current;

      let amp = 0.06;
      let bands: [number, number, number] = [0.06, 0.04, 0.03];

      if (mic?.isActive()) {
        const sample = mic.sampleFrame(
          ts,
          cfg.voiceEngine,
          Boolean(tts?.isSpeaking()),
          { autoStopOnSilence: activeAutoStopRef.current },
          { onBargeIn: () => tts?.stop() },
        );
        if (ambientQuietArmedRef.current) {
          amp = Math.max(0.06, Math.min(0.16, sample.amplitude * 0.45));
          bands = [amp, amp * 0.72, amp * 0.5];
        } else {
          amp = Math.max(0.14, sample.amplitude);
          bands = sample.bands;
        }
        liveAudioSampleRef.current.amplitude = Math.max(
          0.12,
          Math.min(1, sample.amplitude * 1.45),
        );
        liveAudioSampleRef.current.bands[0] = Math.max(
          0.1,
          Math.min(1, sample.bands[0] * 1.45),
        );
        liveAudioSampleRef.current.bands[1] = Math.max(
          0.1,
          Math.min(1, sample.bands[1] * 1.6),
        );
        liveAudioSampleRef.current.bands[2] = Math.max(
          0.1,
          Math.min(1, sample.bands[2] * 1.45),
        );
      } else if (previewDemo === "voice_idle" || previewDemo === "voice_live") {
        const base = previewDemo === "voice_live" ? 0.42 : 0.22;
        const swing = previewDemo === "voice_live" ? 0.34 : 0.14;
        amp = base + swing * Math.abs(Math.sin(ts * 0.0042));
        bands = [
          Math.min(1, amp * 1.15),
          Math.min(1, amp * 0.92 + 0.08 * Math.abs(Math.cos(ts * 0.0065))),
          Math.min(1, amp * 0.72 + 0.1 * Math.abs(Math.sin(ts * 0.009))),
        ];
        liveAudioSampleRef.current.amplitude = amp;
        liveAudioSampleRef.current.bands[0] = bands[0];
        liveAudioSampleRef.current.bands[1] = bands[1];
        liveAudioSampleRef.current.bands[2] = bands[2];
      } else if (tts?.isSpeaking()) {
        amp = 0.34 + 0.24 * Math.abs(Math.sin(ts * 0.011));
        bands = [amp, amp * 0.85, amp * 0.6];
      } else if (state === "thinking" || state === "acting") {
        amp = 0.2 + 0.1 * Math.abs(Math.sin(ts * 0.005));
        bands = [amp, amp * 0.72, amp * 0.52];
      } else if (ts < silentAckPulseUntilRef.current) {
        const remain = Math.max(0, (silentAckPulseUntilRef.current - ts) / 650);
        amp = 0.12 + 0.26 * Math.sin(remain * Math.PI);
        bands = [amp * 0.7, amp, amp * 0.85];
      }

      if (host.childElementCount === 0) {
        const curSize = canvasSizeRef.current;
        theme.mount(host, {
          eyeTracking: cfg.companionBehavior?.eyeTracking ?? true,
          audioResonance: cfg.companionBehavior?.audioResonance ?? true,
        });
        theme.resize(curSize, curSize, window.devicePixelRatio || 1);
      }

      const visualState: OrbState =
        state === "listening" && ambientQuietArmedRef.current ? "idle" : state;

      theme.update({
        timestamp: ts,
        state: visualState,
        audioAmplitude: amp,
        bands,
        progress: state === "acting" ? (ts * 0.00028) % 1 : undefined,
        pointerOffset: pointerOffsetRef.current,
        dragOffset: combinedDrag,
        idleAsleep: idleAsleepRef.current,
        eyeTrackingEnabled: cfg.companionBehavior?.eyeTracking ?? true,
        audioResonanceEnabled: cfg.companionBehavior?.audioResonance ?? true,
        colorScheme: "dark",
      });
      rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      theme.unmount();
      themeInstanceRef.current = null;
    };
  }, [
    orbThemeId,
    registry,
    previewDemo,
    orbHostRef,
    themeInstanceRef,
    canvasSizeRef,
    orbStateRef,
    configRef,
    idleAsleepRef,
    ambientQuietArmedRef,
    activeAutoStopRef,
    silentAckPulseUntilRef,
    pointerOffsetRef,
    dragOffsetRef,
    moveInertiaRef,
    liveAudioSampleRef,
    micRef,
    ttsRef,
  ]);

  useEffect(() => {
    const theme = themeInstanceRef.current;
    if (!theme) return;
    const dpr = window.devicePixelRatio || 1;
    theme.resize(canvasSize, canvasSize, dpr);
  }, [canvasSize, themeInstanceRef]);
}
