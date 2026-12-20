import { useId } from "react";

interface IconProps {
  size?: number;
  className?: string;
}

const baseProps = (size: number, className?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  className,
  "aria-hidden": true,
});

export const MicIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <rect x="9" y="2.5" width="6" height="11" rx="3" />
    <path d="M5 10.5a7 7 0 0 0 14 0" />
    <path d="M12 17.5v4" />
    <path d="M8.5 21.5h7" />
  </svg>
);

export const CommandIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z" />
  </svg>
);

export const PipIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <rect x="12" y="12" width="6.5" height="5" rx="1.2" fill="currentColor" fillOpacity="0.18" />
  </svg>
);

export const SettingsIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
  </svg>
);

export const StopSquareIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <rect x="6" y="6" width="12" height="12" rx="2.5" />
  </svg>
);

export const PowerIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 3v8" />
    <path d="M6.8 6.4a7.5 7.5 0 1 0 10.4 0" />
  </svg>
);

export const SparkleOrbIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="7.5" />
    <path d="M9.8 10.2v2.6" strokeWidth={2} />
    <path d="M14.2 10.2v2.6" strokeWidth={2} />
  </svg>
);

export const RouterGridIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
  </svg>
);

export const VoiceWaveIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 10v4" />
    <path d="M8 6v12" />
    <path d="M12 3v18" />
    <path d="M16 7v10" />
    <path d="M20 10v4" />
  </svg>
);

export const PuzzleSkillsIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M14.5 4.5a2 2 0 1 1 3 1.73V9h2a2 2 0 0 1 0 4h-2v5a1.5 1.5 0 0 1-1.5 1.5H13v-2a2 2 0 1 0-4 0v2H6A1.5 1.5 0 0 1 4.5 18v-3.5h2a2 2 0 1 0 0-4h-2V7A1.5 1.5 0 0 1 6 5.5h5V4.5a2 2 0 1 1 3.5 0Z" />
  </svg>
);

export const ShieldAuditIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 3 4.5 6.2v5.4c0 4.6 3.1 8.5 7.5 9.9 4.4-1.4 7.5-5.3 7.5-9.9V6.2L12 3Z" />
    <path d="m9 12 2 2 4-4" />
  </svg>
);

export const LockIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <rect x="5" y="11" width="14" height="9.5" rx="2" />
    <path d="M8 11V7.5a4 4 0 0 1 8 0V11" />
  </svg>
);

export const CopyIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <rect x="9" y="9" width="11" height="11" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const PinIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M15 4.5 19.5 9l-2 2-3-1-4 4 1 3-2 2-3.5-3.5L3 18.5 6 15.5 2.5 12l2-2 3 1 4-4-1-3 2-2Z" />
  </svg>
);

export const CloseIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </svg>
);

export const VolumeOffIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M11 5 6 9H3v6h3l5 4V5Z" />
    <path d="m22 9-6 6" />
    <path d="m16 9 6 6" />
  </svg>
);

export const VolumeOnIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M11 5 6 9H3v6h3l5 4V5Z" />
    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
    <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
  </svg>
);

export const MoonSleepIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" />
  </svg>
);

export const CheckIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);

export const ArrowUpIcon = ({ size = 15, className }: IconProps) => (
  <svg {...baseProps(size, className)} strokeWidth={2.1}>
    <path d="M12 19V5" />
    <path d="m6 11 6-6 6 6" />
  </svg>
);

export const SearchIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.8-3.8" />
  </svg>
);

export const PlusIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 5v14" />
    <path d="M5 12h14" />
  </svg>
);

export const EditIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5Z" />
  </svg>
);

export const TrashIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M3 6h18" />
    <path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </svg>
);

export const ChevronRightIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="m9 6 6 6-6 6" />
  </svg>
);

export const ChevronLeftIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="m15 6-6 6 6 6" />
  </svg>
);

export const CpuModelIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
    <path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
  </svg>
);

export const HistoryClockIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5v4.8l3.2 2" />
  </svg>
);

export const EyeOffIcon = ({ size = 14, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-6 0-9.5-5.5-10-8a15.3 15.3 0 0 1 4.06-5.94" />
    <path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c6 0 9.5 5.5 10 8a15.2 15.2 0 0 1-2.16 3.56" />
    <path d="M14.12 14.12a3 3 0 1 1-4.24-4.24" />
    <path d="m2 2 20 20" />
  </svg>
);

export const ActivityPulseIcon = ({ size = 13, className }: IconProps) => (
  <svg {...baseProps(size, className)}>
    <path d="M22 12h-4l-3 7-6-14-3 7H2" />
  </svg>
);

export const BrandWispMark = ({ size = 22 }: { size?: number }) => {
  const uid = useId().replace(/:/g, "");
  const bodyId = `heymoss-wisp-body-${uid}`;
  const eyesId = `heymoss-wisp-eyes-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" aria-hidden>
      <defs>
        <linearGradient id={bodyId} x1="256" y1="44" x2="256" y2="468" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1A242E" />
          <stop offset="55%" stopColor="#0E141A" />
          <stop offset="100%" stopColor="#090D11" />
        </linearGradient>
        <linearGradient id={eyesId} x1="152" y1="180" x2="360" y2="282" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#2FD19D" />
          <stop offset="48%" stopColor="#3CD4B1" />
          <stop offset="100%" stopColor="#61DDE6" />
        </linearGradient>
      </defs>
      <path
        d="M 256 44 C 360 44, 438 118, 438 220 L 438 424 C 438 446, 424 458, 406 458 C 383 458, 366 428, 338 428 C 310 428, 288 466, 256 466 C 224 466, 202 428, 174 428 C 146 428, 129 458, 106 458 C 88 458, 74 446, 74 424 L 74 220 C 74 118, 152 44, 256 44 Z"
        fill={`url(#${bodyId})`}
        stroke="#67E8F9"
        strokeOpacity="0.28"
        strokeWidth="12"
        strokeLinejoin="round"
      />
      <rect x="152" y="182" width="66" height="98" rx="33" fill={`url(#${eyesId})`} />
      <rect x="294" y="182" width="66" height="98" rx="33" fill={`url(#${eyesId})`} />
    </svg>
  );
};
