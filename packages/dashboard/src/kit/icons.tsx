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

// SaaS navigation (M6b): page icons for a dashboard's sidebar, in the same 24px grid and stroke.
export const HomeIcon = icon('HomeIcon', (
  <>
    <path d="M15 21v-7a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v7" />
    <path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
  </>
));
export const LinkIcon = icon('LinkIcon', (
  <>
    <path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7" />
    <path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7" />
  </>
));
export const SearchIcon = icon('SearchIcon', (
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-4-4" />
  </>
));
/** A document with lines of text: contracts, reports, posts. */
export const DocumentIcon = icon('DocumentIcon', (
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 13h6M9 17h6M9 9h1" />
  </>
));
/** A document with a change marked in it: redlines, edited copy. */
export const FileDiffIcon = icon('FileDiffIcon', (
  <>
    <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
    <path d="M14 3v5h5M9 11h6M12 8v6M9 17h6" />
  </>
));
export const BookIcon = icon('BookIcon', (
  <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H19a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H6.5a2.5 2.5 0 0 1 0-5H20" />
));
export const ClipboardCheckIcon = icon('ClipboardCheckIcon', (
  <>
    <rect x="8" y="2" width="8" height="4" rx="1" />
    <path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2" />
    <path d="M9 14l2 2 4-4" />
  </>
));
export const UsersIcon = icon('UsersIcon', (
  <>
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
    <circle cx="9" cy="7" r="4" />
    <path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />
  </>
));
export const SettingsIcon = icon('SettingsIcon', (
  <>
    <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
    <circle cx="12" cy="12" r="3" />
  </>
));
/** A pulse line: activity, runs, what happened lately. */
export const ActivityIcon = icon('ActivityIcon', <path d="M22 12h-4l-3 9L9 3l-3 9H2" />);
export const GlobeIcon = icon('GlobeIcon', (
  <>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 3a13.5 13.5 0 0 0 0 18 13.5 13.5 0 0 0 0-18M3 12h18" />
  </>
));
export const TagIcon = icon('TagIcon', (
  <>
    <path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z" />
    <circle cx="7.5" cy="7.5" r="1" />
  </>
));
export const TrendingUpIcon = icon('TrendingUpIcon', <path d="M16 7h6v6M22 7l-8.5 8.5-5-5L2 17" />);
export const CalendarIcon = icon('CalendarIcon', (
  <>
    <rect x="3" y="4" width="18" height="18" rx="2" />
    <path d="M8 2v4M16 2v4M3 10h18" />
  </>
));
export const MailIcon = icon('MailIcon', (
  <>
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <path d="M22 7l-9 5.7a2 2 0 0 1-2 0L2 7" />
  </>
));
export const NewspaperIcon = icon('NewspaperIcon', (
  <>
    <path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-4 0v-9a2 2 0 0 1 2-2h2" />
    <path d="M18 14h-8M15 18h-5" />
    <rect x="10" y="6" width="8" height="4" rx="1" />
  </>
));
export const LightbulbIcon = icon('LightbulbIcon', (
  <>
    <path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" />
    <path d="M9 18h6M10 22h4" />
  </>
));
export const EyeIcon = icon('EyeIcon', (
  <>
    <path d="M2.1 12.3a1 1 0 0 1 0-.7 10.8 10.8 0 0 1 19.8 0 1 1 0 0 1 0 .7 10.8 10.8 0 0 1-19.8 0" />
    <circle cx="12" cy="12" r="3" />
  </>
));
export const BriefcaseIcon = icon('BriefcaseIcon', (
  <>
    <path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16" />
    <rect x="2" y="6" width="20" height="14" rx="2" />
  </>
));
export const LayersIcon = icon('LayersIcon', (
  <>
    <path d="M12.8 2.2a2 2 0 0 0-1.6 0L2.6 6.1a1 1 0 0 0 0 1.8l8.6 3.9a2 2 0 0 0 1.6 0l8.6-3.9a1 1 0 0 0 0-1.8z" />
    <path d="M22 12.7l-9.2 4.1a2 2 0 0 1-1.6 0L2 12.7M22 17.7l-9.2 4.1a2 2 0 0 1-1.6 0L2 17.7" />
  </>
));
export const FilterIcon = icon('FilterIcon', <path d="M22 3H2l8 9.5V19l4 2v-8.5z" />);
export const UploadIcon = icon('UploadIcon', <path d="M12 15V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />);
export const DownloadIcon = icon('DownloadIcon', <path d="M12 4v11M7 10l5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />);
