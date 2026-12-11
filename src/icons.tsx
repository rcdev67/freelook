// Eigene Liniensymbole. Sie sind bewusst selbst gezeichnet und nicht aus
// Outlook übernommen: Microsofts Symbole sind geschützt.

const PATHS = {
  mail: 'M3 6h18v12H3z M3 7l9 6 9-6',
  mailOpen: 'M3 10l9-6 9 6v9H3z M3 10l9 6 9-6',
  newMail: 'M16 6H3v12h18v-7 M3 7l9 6 5-3.3 M19 2v6 M16 5h6',
  trash: 'M5 7h14 M9 7V4h6v3 M7 7l1 13h8l1-13 M10 10v7 M14 10v7',
  archive: 'M3 5h18v4H3z M5 9v10h14V9 M10 13h4',
  reply: 'M10 6l-6 6 6 6 M4 12h9c4 0 7 2 7 6',
  replyAll: 'M8 6l-6 6 6 6 M13 6l-6 6 6 6 M7 12h8c4 0 6 2 6 6',
  forward: 'M14 6l6 6-6 6 M20 12h-9c-4 0-7 2-7 6',
  flag: 'M6 21V4 M6 4h12l-3 4 3 4H6',
  folder: 'M3 6h6l2 2h10v11H3z',
  folderPlus: 'M3 6h6l2 2h10v11H3z M12 11v5 M9.5 13.5h5',
  inbox: 'M3 13l3-8h12l3 8v6H3z M3 13h5l1 3h6l1-3h5',
  send: 'M3 4l18 8-18 8 3-8z M6 12h9',
  pencil: 'M4 20l1-4L16 5l3 3L8 19z M14 7l3 3',
  junk: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M5.6 5.6l12.8 12.8',
  calendar: 'M4 6h16v14H4z M4 10h16 M8 3v5 M16 3v5',
  people: 'M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7z M2 20c0-4 3-6 7-6s7 2 7 6 M16 4a3.5 3.5 0 0 1 0 7 M18 14c2.5.5 4 2.5 4 6',
  tasks: 'M5 4h14v17H5z M9 2.5h6v3H9z M8.5 13l2.5 2.5 4.5-5',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 0 0 0-13z M15.5 15.5L21 21',
  attach: 'M19 11l-7.5 7.5a4.2 4.2 0 0 1-6-6L13 5a3 3 0 0 1 4.2 4.2L10 16.5a1.5 1.5 0 0 1-2.1-2.1L14 8.2',
  chevronDown: 'M6 9l6 6 6-6',
  chevronRight: 'M9 6l6 6-6 6',
  chevronLeft: 'M15 6l-6 6 6 6',
  sync: 'M4 11a8 8 0 0 1 14-4l2 2 M20 4v5h-5 M20 13a8 8 0 0 1-14 4l-2-2 M4 20v-5h5',
  tag: 'M3 12V4h8l10 10-8 8z M7.5 8v.01',
  move: 'M3 6h6l2 2h10v11H3z M8 13.5h8 M13 10.5l3 3-3 3',
  rules: 'M4 6h9 M4 12h16 M4 18h6 M16 3.5l3 2.5-3 2.5 M13 15.5l3 2.5-3 2.5',
  settings: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M19 5l-2 2 M7 17l-2 2',
  more: 'M5 12v.01 M12 12v.01 M19 12v.01',
  close: 'M6 6l12 12 M18 6L6 18',
  plus: 'M12 5v14 M5 12h14',
  check: 'M5 12l5 5 9-10',
  print: 'M7 8V3h10v5 M7 17H5V8h14v9h-2 M7 14h10v7H7z',
  book: 'M5 4h13v16H5z M9 4v16 M12 9h3',
  filter: 'M3 5h18l-7 8v6l-4 2v-8z',
  undo: 'M8 5L3 10l5 5 M3 10h11a5.5 5.5 0 0 1 0 11h-3',
  info: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 11v6 M12 7.5v.01',
  important: 'M12 4v10 M12 18.5v.01',
  down: 'M12 4v15 M6 13l6 6 6-6',
  up: 'M12 20V5 M6 11l6-6 6 6',
  table: 'M3 5h18v14H3z M3 10h18 M3 14.5h18 M9 5v14 M15 5v14',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z M12 7v5l3 2',
  image: 'M3 5h18v14H3z M3 16l5-5 4 4 3-3 6 6 M15.5 9v.01',
  user: 'M12 12a4 4 0 1 0 0-8a4 4 0 0 0 0 8z M4 21c0-4 4-6 8-6s8 2 8 6',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 20h16',
  upload: 'M12 15V3 M7 8l5-5 5 5 M4 20h16',
  star: 'M12 3l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 16.9 6.6 19.8l1.1-6.1L3.2 9.4l6.1-.8z',
  file: 'M6 3h8l4 4v14H6z M14 3v4h4',
  today: 'M4 6h16v14H4z M4 10h16 M8 3v5 M16 3v5 M10 13h4v4h-4z',
  list: 'M8 6h12 M8 12h12 M8 18h12 M4 6v.01 M4 12v.01 M4 18v.01',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  exit: 'M10 4H4v16h6 M9 12h11 M16 8l4 4-4 4',
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 16, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={'icon' + (className ? ' ' + className : '')}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={size >= 28 ? 1.3 : 1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
