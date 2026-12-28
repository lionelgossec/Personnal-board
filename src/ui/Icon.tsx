const paths = {
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  basket: <path d="M5 8h14l-1.5 11h-11zM9 8a3 3 0 0 1 6 0" />,
  tasks: <><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M8 12l3 3 5-6" /></>,
  check: <path d="M5 12l5 5 9-10" />,
  repeat: <path d="M4 11a8 8 0 0 1 14-4l2 2M20 5v4h-4M20 13a8 8 0 0 1-14 4l-2-2M4 19v-4h4" />,
  settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  edit: <path d="M5 19l1-4L16 5l3 3L9 18z" />,
  forward: <path d="M10 6l6 6-6 6" />,
  calendar: <><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M4 10h16M9 3v4M15 3v4" /></>,
  meal: <path d="M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 1-4 5-4 9h4" />,
  mic: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4" /></>,
  moon: <path d="M19 14.5A7.5 7.5 0 1 1 9.500 5a6 6 0 0 0 9.500 9.500z" />,
  partly: <path d="M8 4V3M3.500 8.500h-1M4.600 5.100l-.7-.7M11.500 5.100l.7-.7M5 10.500A3.500 3.500 0 0 1 11 7M9 19h8a3.500 3.500 0 0 0 .4-7A5 5 0 0 0 8 12.500 3.300 3.300 0 0 0 9 19z" />,
  cloud: <path d="M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 10.500 3.800 3.800 0 0 0 7 18z" />,
  fog: <path d="M7 13h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 5.500 3.800 3.800 0 0 0 7 13zM5 17h14M8 21h8" />,
  rain: <path d="M7 14h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.500 3.800 3.800 0 0 0 7 14zM8 17.500l-1 3M12.500 17.500l-1 3M17 17.500l-1 3" />,
  snow: <path d="M7 14h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.500 3.800 3.800 0 0 0 7 14zM8 18v.01M12 20v.01M16 18v.01" />,
  storm: <path d="M7 14h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 6.500 3.800 3.800 0 0 0 7 14zM13 15l-3 4h4l-3 3" />,
  back: <path d="M14 6l-6 6 6 6" />,
}

export type IconName = keyof typeof paths

export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  )
}
