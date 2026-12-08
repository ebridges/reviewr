import type { ReactNode } from "react";

/** Small line icons (lucide's paths, 24px grid) for the workspace drawer. Decorative:
 *  the control or element around each one carries the accessible name. */
function Icon({ size = 16, strokeWidth = 2, dashed, className, children }: {
  size?: number; strokeWidth?: number; dashed?: boolean; className?: string; children: ReactNode;
}) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={dashed ? "3 3" : undefined} aria-hidden="true">
      {children}
    </svg>
  );
}

type P = { size?: number; className?: string };

export const PanelRightIcon = (p: P) => <Icon size={18} {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M15 3v18" /></Icon>;
export const GitBranchIcon = (p: P) => (
  <Icon {...p}><line x1="6" y1="3" x2="6" y2="15" /><circle cx="18" cy="6" r="3" /><circle cx="6" cy="18" r="3" /><path d="M18 9a9 9 0 0 1-9 9" /></Icon>
);
export const FolderIcon = (p: P) => <Icon size={15} {...p}><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></Icon>;
export const CopyIcon = (p: P) => <Icon size={14} {...p}><rect x="9" y="9" width="13" height="13" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></Icon>;
export const CheckIcon = (p: P) => <Icon size={14} strokeWidth={2.5} {...p}><path d="M20 6 9 17l-5-5" /></Icon>;
export const ArrowDownIcon = (p: P) => <Icon size={14} strokeWidth={2.5} {...p}><path d="M12 5v14" /><path d="m19 12-7 7-7-7" /></Icon>;
export const ArrowUpIcon = (p: P) => <Icon size={14} strokeWidth={2.5} {...p}><path d="M12 19V5" /><path d="m5 12 7-7 7 7" /></Icon>;
export const PencilIcon = (p: P) => <Icon size={14} strokeWidth={2.5} {...p}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></Icon>;
export const PackageIcon = (p: P) => (
  <Icon {...p}>
    <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
    <path d="m3.3 7 8.7 5 8.7-5" /><path d="M12 22V12" />
  </Icon>
);
export const LinkIcon = (p: P) => (
  <Icon size={14} {...p}>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </Icon>
);
export const DashedCircleIcon = (p: P) => <Icon size={18} dashed {...p}><circle cx="12" cy="12" r="9" /></Icon>;
export const CheckCircleIcon = (p: P) => <Icon size={18} {...p}><circle cx="12" cy="12" r="10" /><path d="m9 12 2 2 4-4" /></Icon>;
export const XCircleIcon = (p: P) => <Icon size={18} {...p}><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6" /><path d="m9 9 6 6" /></Icon>;
export const LogIcon = (p: P) => <Icon size={14} {...p}><path d="M4 6h16" /><path d="M4 12h16" /><path d="M4 18h10" /></Icon>;
export const RetryIcon = (p: P) => <Icon size={14} {...p}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></Icon>;
export const MinusIcon = (p: P) => <Icon size={18} {...p}><path d="M7 12h10" /></Icon>;
export const AlertCircleIcon = (p: P) => <Icon size={18} {...p}><circle cx="12" cy="12" r="10" /><path d="M12 8v4" /><path d="M12 16h.01" /></Icon>;
