const paths = {
  home: <path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z" />,
  basket: <path d="M5 8h14l-1.5 11h-11zM9 8a3 3 0 0 1 6 0" />,
  tasks: <><rect x="4" y="4" width="16" height="16" rx="4" /><path d="M8 12l3 3 5-6" /></>,
  check: <path d="M5 12l5 5 9-10" />,
  repeat: <path d="M4 11a8 8 0 0 1 14-4l2 2M20 5v4h-4M20 13a8 8 0 0 1-14 4l-2-2M4 19v-4h4" />,
  settings: <><path d="M4 7h9M17 7h3M4 17h3M11 17h9" /><circle cx="15" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
  edit: <path d="M5 19l1-4L16 5l3 3L9 18z" />,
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
