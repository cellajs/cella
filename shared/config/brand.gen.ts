// Written by `pnpm cella brand` from the brand folder: never edit it by hand.

/** The brand, resolved from brand/tokens.app.json: every color in hex, as mail clients and the manifest read it. */
export const brand = {
  logoInk: {
    light: '#000000',
    dark: '#ffffff',
  },
  appIconGround: '#ffffff',
  lockupGap: 0.4,
  mail: {
    page: '#f5f5f5',
    panel: '#ffffff',
    text: '#3f3f46',
    muted: '#686871',
    link: '#067df7',
    button: '#17171a',
    buttonEdge: '#808080',
    buttonLabel: '#ffffff',
    border: '#e4e4e7',
  },
  themes: {},
  asciiArt: [
    '                         _ _',
    '   ▒▓█████▓▒     ___ ___| | | __ _',
    '   ▒▓█   █▓▒    / __/ _ \\ | |/ _` |',
    '   ▒▓█   █▓▒   | (_|  __/ | | (_| |',
    '   ▒▓█████▓▒    \\___\\___|_|_|\\__,_|',
  ],
  manifestIcons: [
    { src: '/static/common/icons/favicon-192x192.png', sizes: '192x192', type: 'image/png' },
    { src: '/static/common/icons/favicon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: '/static/common/icons/maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
} as const;
