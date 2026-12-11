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

// Icons for the review steps' visual language (Overview, Triage, Plan, Fix).
export const SparkleIcon = (p: P) => <Icon size={14} {...p}><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /></Icon>;
export const LightbulbIcon = (p: P) => (
  <Icon size={16} {...p}><path d="M9 18h6" /><path d="M10 21h4" /><path d="M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z" /></Icon>
);
export const CommentIcon = (p: P) => <Icon size={15} {...p}><path d="M4 5h16v11H9l-5 4z" /></Icon>;
export const ArrowRightIcon = (p: P) => <Icon size={12} {...p}><path d="M4 12h15" /><path d="m13 6 6 6-6 6" /></Icon>;
export const ArrowLeftIcon = (p: P) => <Icon size={16} {...p}><path d="M20 12H5" /><path d="m11 6-6 6 6 6" /></Icon>;
export const ChevronRightIcon = (p: P) => <Icon size={20} {...p}><path d="m9 5 7 7-7 7" /></Icon>;
export const ChevronDownIcon = (p: P) => <Icon size={20} {...p}><path d="m5 9 7 7 7-7" /></Icon>;
export const ChevronUpIcon = (p: P) => <Icon size={12} {...p}><path d="m6 15 6-6 6 6" /></Icon>;
export const PersonIcon = (p: P) => <Icon size={13} {...p}><path d="M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8z" /><path d="M4 20c1.5-4 4.5-5 8-5s6.5 1 8 5" /></Icon>;
export const PlayIcon = (p: P) => <Icon size={14} {...p}><path d="M7 5l12 7-12 7z" /></Icon>;
export const CommitIcon = (p: P) => <Icon size={13} {...p}><circle cx="12" cy="12" r="4" /><path d="M3 12h5" /><path d="M16 12h5" /></Icon>;
export const MergeIcon = (p: P) => <Icon size={14} {...p}><path d="M4 6c6 0 6 6 12 6" /><path d="M4 18c6 0 6-6 12-6" /><path d="M16 12h4" /></Icon>;
export const FileIcon = (p: P) => <Icon size={13} {...p}><path d="M6 3h8l4 4v14H6z" /></Icon>;
export const PaperclipIcon = (p: P) => (
  <Icon size={15} {...p}><path d="M20 11.5l-8.5 8.5a5 5 0 0 1-7-7L13 4.5a3.3 3.3 0 0 1 4.7 4.7L9.2 17.7a1.7 1.7 0 0 1-2.4-2.4L14.5 7.6" /></Icon>
);
export const ExternalIcon = (p: P) => <Icon size={14} {...p}><path d="M14 4h6v6" /><path d="M20 4l-9 9" /><path d="M18 14v6H4V6h6" /></Icon>;
export const CodeIcon = (p: P) => <Icon size={18} {...p}><path d="m8 8-4 4 4 4" /><path d="m16 8 4 4-4 4" /></Icon>;
export const FlaskIcon = (p: P) => <Icon size={20} strokeWidth={1.8} {...p}><path d="M9 3h6" /><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" /><path d="M7.5 14h9" /></Icon>;
export const CircleIcon = (p: P) => <Icon size={14} {...p}><circle cx="12" cy="12" r="8" /></Icon>;
export const InfoCircleIcon = (p: P) => <Icon size={20} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v5" /><path d="M12 16.5v.5" /></Icon>;
/** Six dots: a drag handle. */
export const GripIcon = ({ size = 16, className }: P) => (
  <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    {[5, 10.5, 16].flatMap((y) => [9, 15].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y + 1.5} r="1.5" />))}
  </svg>
);
/** Category glyphs: what happens to a group of threads. */
export const StaleGlyph = (p: P) => <Icon size={15} strokeWidth={1.8} {...p}><path d="M6 3h8l4 4v14H6z" /><path d="M9 12h6" /><path d="M12 9v6" /><path d="M9 17h6" /></Icon>;
export const ListGlyph = (p: P) => <Icon size={15} strokeWidth={1.8} {...p}><path d="M9 6h11" /><path d="M9 12h11" /><path d="M9 18h11" /><path d="M4 6h1" /><path d="M4 12h1" /><path d="M4 18h1" /></Icon>;
export const TicketGlyph = (p: P) => <Icon size={15} strokeWidth={1.8} {...p}><path d="M4 7h16v3a2 2 0 0 0 0 4v3H4v-3a2 2 0 0 0 0-4z" /><path d="M14 7v10" /></Icon>;
export const ReplyGlyph = (p: P) => <Icon size={15} strokeWidth={1.8} {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 6 6v4" /></Icon>;
export const ShieldGlyph = (p: P) => <Icon size={15} strokeWidth={1.8} {...p}><path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6z" /></Icon>;
export const CheckGlyph = (p: P) => <Icon size={15} strokeWidth={1.8} {...p}><path d="M5 12l4 4 10-10" /></Icon>;
export const DashGlyph = (p: P) => <Icon size={15} strokeWidth={1.8} {...p}><circle cx="12" cy="12" r="9" /><path d="M8 12h8" /></Icon>;
export const XIcon = (p: P) => <Icon size={14} strokeWidth={2.5} {...p}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>;
export const LockIcon = (p: P) => <Icon size={14} {...p}><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icon>;
export const SettingsFileIcon = (p: P) => <Icon size={16} {...p}><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4" /><path d="M9 13h6" /><path d="M9 17h4" /></Icon>;
export const PlusIcon = (p: P) => <Icon size={14} strokeWidth={2.5} {...p}><path d="M12 5v14" /><path d="M5 12h14" /></Icon>;
export const PanelLeftIcon = (p: P) => <Icon size={18} {...p}><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M9 3v18" /></Icon>;
