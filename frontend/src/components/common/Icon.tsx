const PATHS = {
  account: "M12 11.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20.5c.6-3.6 3.6-5.5 7.5-5.5s6.9 1.9 7.5 5.5",
  alert: "M12 8v5m0 3.5v.01M10.3 4 2.8 17a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0Z",
  chart: "M4 4v16h16M8 15l3.5-4.5 3 2.5L20 6.5",
  check: "M20.5 10.5a9 9 0 1 1-4.6-6.1M8.5 11.5l3 3L20.5 5",
  chevron: "m6 9 6 6 6-6",
  close: "m6 6 12 12M18 6 6 18",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  dashboard: "M4 4h7v9H4zM14 4h6v5h-6zM14 12h6v8h-6zM4 16h7v4H4z",
  help: "M12 21.5s7.5-6 7.5-12a7.5 7.5 0 0 0-15 0c0 6 7.5 12 7.5 12ZM12 6.5v6M9 9.5h6",
  info: "M12 11v5.5M12 7.5v.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  map: "m3 6.5 6-2.5 6 2.5 6-2.5v13.5L15 20l-6-2.5L3 20zM9 4v13.5M15 6.5V20",
  moderation: "M9 4H5.5v16.5h13V4H15M9 2.5h6v3.5H9zM8.5 13.5l2.5 2.5 4.5-5",
  more: "M4 6.5h16M4 12h16M4 17.5h16",
  phone: "M8.3 3.5H5A1.5 1.5 0 0 0 3.5 5C3.5 13.6 10.4 20.5 19 20.5a1.5 1.5 0 0 0 1.5-1.5v-3.3l-4.7-1.9-2 2.2a12.6 12.6 0 0 1-5.6-5.6l2.2-2z",
  report: "M4 4.5h16v12h-9L6.5 20v-3.5H4zM8 8.5h8M8 12.5h5",
  route: "M8 18.5h7.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H16M3.5 18.5a2.2 2.2 0 1 0 4.4 0 2.2 2.2 0 0 0-4.4 0M16 4.5a2.2 2.2 0 1 0 4.4 0 2.2 2.2 0 0 0-4.4 0",
  send: "M4.5 5.5 20 12 4.5 18.5 7 12zM7 12h6",
  settings: "M4 7.5h7M16 7.5h4M4 16.5h4M13 16.5h7M11 7.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0M8 16.5a2.5 2.5 0 1 0 5 0 2.5 2.5 0 0 0-5 0",
  spinner: "M12 3a9 9 0 1 0 9 9",
  statistics: "M4 20.5h16M6.5 17v-5M12 17V4.5M17.5 17V9",
};

export type IconName = keyof typeof PATHS;

/** Decoration for text that is already there. Screen readers skip it. */
export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`size-5 shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
