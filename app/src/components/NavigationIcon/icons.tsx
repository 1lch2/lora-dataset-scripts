export const NAVIGATION_ICONS = {
  help: (
    <>
      <circle cx='12' cy='12' r='9' />
      <path d='M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1-1.5 2.4M12 17h.01' />
    </>
  ),
  close: <path d='M6 6l12 12M18 6 6 18' />,
  reset: <path d='M3 12a9 9 0 1 1 2.6 6.4M3 5v7h7' />,
  squareCheck: (
    <>
      <rect x='3' y='3' width='18' height='18' rx='3' />
      <path d='m8 12 3 3 5-6' />
    </>
  ),
  squarePlus: (
    <>
      <rect x='3' y='3' width='18' height='18' rx='3' />
      <path d='M8 12h8m-4-4v8' />
    </>
  ),
  squareX: (
    <>
      <rect x='3' y='3' width='18' height='18' rx='3' />
      <path d='m9 9 6 6m0-6-6 6' />
    </>
  ),
  eye: (
    <>
      <path d='M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z' />
      <circle cx='12' cy='12' r='3' />
    </>
  ),
  plus: <path d='M5 12h14M12 5v14' />,
  filter: <path d='M3 4h18l-7 9v6l-4 2v-8Z' />,
  image: (
    <>
      <rect x='3' y='3' width='18' height='18' rx='2' />
      <circle cx='8.5' cy='8.5' r='1.5' />
      <path d='m3 17 5-5 4 4 5-6 4 4' />
    </>
  ),
  dedupe: (
    <>
      <rect x='7' y='7' width='14' height='14' rx='2' />
      <path d='M3 16V5a2 2 0 0 1 2-2h11m-5 11 2 2 4-4' />
    </>
  ),
  replace: <path d='M3 7h17l-4-4m4 4-4 4m5 6H4l4-4m-4 4 4 4' />,
  trash: <path d='M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15m-9 4v7m4-7v7' />,
  check: <path d='m4 12 5 5L20 6' />,
  back: <path d='M20 12H4m7-7-7 7 7 7' />,
  chevronLeft: <path d='m15 6-6 6 6 6' />,
  chevronRight: <path d='m9 6 6 6-6 6' />,
  search: (
    <>
      <circle cx='10.5' cy='10.5' r='7.5' />
      <path d='m16 16 5 5' />
    </>
  ),
  globe: (
    <>
      <circle cx='12' cy='12' r='9.5' />
      <ellipse cx='12' cy='12' rx='4' ry='9.5' />
      <path d='M2.5 12h19' />
    </>
  ),
  ban: (
    <>
      <circle cx='12' cy='12' r='9.5' />
      <path d='m5.3 5.3 13.4 13.4' />
    </>
  ),
  user: (
    <>
      <circle cx='12' cy='7.5' r='4' />
      <path d='M4.5 21v-1a6 6 0 0 1 6-6h3a6 6 0 0 1 6 6v1' />
    </>
  ),
  arrowUpRight: <path d='M5 19 19 5M6 5h13v13' />,
  export: <path d='M12 15V3m-5 5 5-5 5 5M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5' />,
  fileDownload: (
    <path d='M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm8 0v5a1 1 0 0 0 1 1h5m-8 4v6m-3-3 3 3 3-3' />
  ),
  folderOpen: (
    <path d='M3 19 2 6a2 2 0 0 1 2-2h5l3 3h6a2 2 0 0 1 2 2v2M3 19l3-8h16l-3 8a1.5 1.5 0 0 1-1.5 1H4.5A1.5 1.5 0 0 1 3 19Z' />
  ),
  refresh: <path d='M3 10a9 9 0 0 1 15-4l3 3m0-6v6h-6m6 5a9 9 0 0 1-15 4l-3-3m0 6v-6h6' />,
  expand: <path d='M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5' />,
  collapse: <path d='M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5' />,
  home: <path d='m3 10 9-7 9 7M5 9v11h5v-6h4v6h5V9' />,
  crop: <path d='M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13' />,
  tagging: (
    <>
      <path d='M4 4h7l9 9a2 2 0 0 1 0 2.8l-4.2 4.2a2 2 0 0 1-2.8 0l-9-9Z' />
      <circle cx='8' cy='8' r='0.75' fill='currentColor' stroke='none' />
    </>
  ),
  tag: (
    <path d='m4 20 .8-4.2L17 3.6a1.5 1.5 0 0 1 2.1 0l1.3 1.3a1.5 1.5 0 0 1 0 2.1L8.2 19.2 4 20ZM15 6l3 3M12 20h8' />
  ),
  audit: (
    <>
      <path d='M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2m-7 8 2 2 4-4' />
      <rect x='8' y='3' width='8' height='4' rx='1' />
    </>
  ),
  calculator: (
    <>
      <rect x='4' y='2' width='16' height='20' rx='2' />
      <path d='M8 7h8M8 12h.1M12 12h.1M16 12h.1M8 17h.1M12 17h.1M16 17h.1' />
    </>
  ),
  tools: (
    <>
      <rect x='3' y='7' width='18' height='13' rx='2' />
      <path d='M8 7V5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M3 12h18m-9 0v2' />
    </>
  ),
  lora: <path d='M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h4M8 12h6m-6 4h6' />,
  settings: (
    <>
      <path d='M10 3.5h4l.6 2.3 1.4.8 2.3-.6 2 3.5-1.7 1.7v1.6l1.7 1.7-2 3.5-2.3-.6-1.4.8-.6 2.3h-4l-.6-2.3-1.4-.8-2.3.6-2-3.5 1.7-1.7v-1.6L3.7 9.5l2-3.5 2.3.6 1.4-.8Z' />
      <circle cx='12' cy='12' r='3' />
    </>
  ),
  inspect: (
    <>
      <circle cx='10.5' cy='10.5' r='7.5' />
      <path d='m16 16 5 5M10.5 7v4m0 3h.01' />
    </>
  ),
  addTag: (
    <>
      <path d='M12 20 3 11V3h8l9 9M18 15v6m-3-3h6' />
      <circle cx='7.5' cy='7.5' r='0.75' fill='currentColor' stroke='none' />
    </>
  ),
  shirt: <path d='m8 3-6 3 2 6 3-1v10h10V11l3 1 2-6-6-3a4 4 0 0 1-8 0Z' />,
  jacket: <path d='M8 4l2-1h4l2 1 4 3 2 12-4 1-2-10v11H8V10L6 20l-4-1L4 7l4-3Zm0 0 4 7 4-7m-4 7v10' />,
  layers: <path d='m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5' />,
  chart: <path d='M4 3v17h17M9 15v-4m5 4V5m5 10V8' />,
  enhance: (
    <>
      <path d='M20 12v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h7M3 17l5-5 4 4 3-3 5 5M18 2l1.2 3.8L23 7l-3.8 1.2L18 12l-1.2-3.8L13 7l3.8-1.2Z' />
      <circle cx='8' cy='8' r='1' />
    </>
  ),
  eraser: (
    <path d='M7 20 2.8 15.8a2 2 0 0 1 0-2.8l10-10a2 2 0 0 1 2.8 0l5.4 5.4a2 2 0 0 1 0 2.8L12.2 20H7Zm0-11 8 8m-3 3h10' />
  ),
};
