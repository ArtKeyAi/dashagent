import { forwardRef, type ReactNode, type SVGProps } from 'react';

/**
 * The kit's icons, drawn for it in the app's icon style (DESIGN.md: a 24px grid, 1.75 stroke, round caps, shown at
 * 16px in the colour of the text beside them). They take Lucide's props, so they also fit `EmptyState` and `Notice`.
 */
export type IconProps = SVGProps<SVGSVGElement> & { size?: number | string; absoluteStrokeWidth?: boolean };

function icon(name: string, shape: ReactNode) {
  const Icon = forwardRef<SVGSVGElement, IconProps>(function Icon(
    { size = 24, strokeWidth = 1.75, absoluteStrokeWidth: _absolute, children, ...props },
    ref,
  ) {
    return (
      <svg
        ref={ref}
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        {...props}
      >
        {shape}
        {children}
      </svg>
    );
  });
  Icon.displayName = name;
  return Icon;
}

export const PlayIcon = icon('PlayIcon', <path d="M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.3-7.2a.8.8 0 0 0 0-1.4L8.2 4.1a.8.8 0 0 0-1.2.7z" />);
export const StopIcon = icon('StopIcon', <rect x="6" y="6" width="12" height="12" rx="1.5" />);
export const CheckIcon = icon('CheckIcon', <path d="M5 12.5l4.5 4.5L19 7.5" />);
export const XIcon = icon('XIcon', <path d="M6 6l12 12M18 6L6 18" />);
export const BanIcon = icon('BanIcon', (
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M5.6 5.6l12.8 12.8" />
  </>
));
export const MinusIcon = icon('MinusIcon', <path d="M5 12h14" />);
export const ChevronRightIcon = icon('ChevronRightIcon', <path d="M9 6l6 6-6 6" />);
export const ChevronLeftIcon = icon('ChevronLeftIcon', <path d="M15 6l-6 6 6 6" />);
export const ChevronDownIcon = icon('ChevronDownIcon', <path d="M6 9l6 6 6-6" />);
export const ChevronUpIcon = icon('ChevronUpIcon', <path d="M6 15l6-6 6 6" />);
export const FileIcon = icon('FileIcon', (
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5" />
  </>
));
export const FileTextIcon = icon('FileTextIcon', (
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13h6M9 17h4" />
  </>
));
export const ImageIcon = icon('ImageIcon', (
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <circle cx="9" cy="10" r="1.75" />
    <path d="M21 16l-5-5-9 9" />
  </>
));
export const VideoIcon = icon('VideoIcon', (
  <>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M10 9.5v5l4-2.5z" />
  </>
));
export const AudioIcon = icon('AudioIcon', (
  <>
    <path d="M9 18V5l11-2v13" />
    <circle cx="6" cy="18" r="3" />
    <circle cx="17" cy="16" r="3" />
  </>
));
export const FolderIcon = icon('FolderIcon', (
  <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
));
export const OpenIcon = icon('OpenIcon', <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />);
export const CopyIcon = icon('CopyIcon', (
  <>
    <rect x="8" y="8" width="12" height="12" rx="2" />
    <path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" />
  </>
));
export const UndoIcon = icon('UndoIcon', (
  <>
    <path d="M9 14L4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </>
));
export const MessageIcon = icon('MessageIcon', <path d="M20 15a2 2 0 0 1-2 2H8l-4 4V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z" />);
export const ClockIcon = icon('ClockIcon', (
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </>
));
export const AlertIcon = icon('AlertIcon', (
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7.5v5M12 16.25h.01" />
  </>
));
export const SendIcon = icon('SendIcon', <path d="M12 19V5M6 11l6-6 6 6" />);
export const TerminalIcon = icon('TerminalIcon', <path d="M5 7l5 5-5 5M12 18h7" />);
export const SlidersIcon = icon('SlidersIcon', (
  <path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1M15 4v4M9 10v4M17 16v4" />
));
export const InboxIcon = icon('InboxIcon', (
  <>
    <path d="M3 13h5l1.5 3h5l1.5-3h5" />
    <path d="M5.5 5h13L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" />
  </>
));
export const RetryIcon = icon('RetryIcon', (
  <>
    <path d="M3 12a9 9 0 1 0 2.6-6.4L3 8" />
    <path d="M3 3v5h5" />
  </>
));
export const PenIcon = icon('PenIcon', (
  <>
    <path d="M13 20h8" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" />
  </>
));
export const ChartIcon = icon('ChartIcon', <path d="M4 20V11M10 20V5M16 20v-6M3 20h18" />);
export const TableIcon = icon('TableIcon', (
  <>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18M3 15h18M9 10v10" />
  </>
));
export const ListIcon = icon('ListIcon', <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />);
