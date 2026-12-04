const gear =
  'M9.7 3h4.6l.6 2.3 2 .9 2.1-.7 2.3 4-1.7 1.6v2.2l1.7 1.6-2.3 4-2.1-.7-2 .9-.6 2.3H9.7l-.6-2.3-2-.9-2.1.7-2.3-4 1.7-1.6v-2.2L2.7 9.5l2.3-4 2.1.7 2-.9ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0';

// `selected` fills the gear, keeping its center as a hole.
export function SettingsIcon({ selected = false }: { selected?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      aria-hidden="true"
      fill={selected ? 'currentColor' : 'none'}
      fillRule="evenodd"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={gear} />
    </svg>
  );
}
