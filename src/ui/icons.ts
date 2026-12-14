/** Simple line icons for the tools (24×24 viewBox, drawn with currentColor). */
const P = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

export const ICONS: Record<string, string> = {
  hammer: P('<path d="M5 19 L14 10"/><rect x="11.5" y="3.5" width="9" height="5.5" rx="1" transform="rotate(45 16 6.25)"/>'),
  prybar: P('<path d="M5 20 L16 6"/><path d="M16 6 C17 4 19.5 4 20 6 C20.4 7.4 19.4 8.4 18.2 8.2"/><path d="M4 21 L6 19"/>'),
  saw: P('<circle cx="15" cy="10" r="6"/><circle cx="15" cy="10" r="1.3"/><path d="M9 10 A6 6 0 0 1 21 10"/><path d="M3 20 L10 13"/><rect x="2.5" y="17.5" width="5" height="4" rx="1"/>'),
  jackhammer: P('<path d="M6 4 H18"/><rect x="9" y="6" width="6" height="8" rx="1.5"/><path d="M12 14 V20"/><path d="M10.5 20 L12 22 L13.5 20"/><path d="M7 4 V6 M17 4 V6"/>'),
  torch: P('<path d="M4 18 L8 16 L18 8"/><path d="M8 16 L7 21"/><path d="M18 8 C20 6.5 21.5 7 21 9 C20.6 10.4 19.3 10.6 18.6 9.8"/><path d="M19.5 3 C20 4 19.2 4.6 19.8 5.6"/>'),
  charges: P('<rect x="4" y="9" width="16" height="9" rx="1"/><path d="M8 9 V18 M16 9 V18"/><path d="M12 9 C12 6 14 5 16 4"/><circle cx="17" cy="3.6" r="0.8" fill="currentColor"/>'),
};

export const icon = (id: string): string => ICONS[id] ?? '';
