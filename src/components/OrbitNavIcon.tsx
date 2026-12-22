import "./OrbitNavIcon.css";

const shapes = {
  home: (
    <>
      <path className="orbit-icon__trail" d="M5.4 9.1a7.3 7.3 0 0 1 13.4.3M18.6 15a7.2 7.2 0 0 1-13.3-.2"/>
      <path className="orbit-icon__accent" d="M15.8 12.1c.2 2.1-1.6 4-3.8 4a4.1 4.1 0 0 1-4.1-4.2 4.1 4.1 0 0 1 7.5-2.3"/>
      <path className="orbit-icon__motion orbit-icon__accretion" d="M5.1 11c-2.4 1.7-3.7 3.3-3.2 4.1.7 1.2 5.7.8 11.4-1.5 5.6-2.3 9.6-5.1 8.9-6.3-.4-.7-2.1-.7-4.3-.2"/>
    </>
  ),
  library: (
    <>
      <path d="M7.5 5.5a7.2 7.2 0 0 1 11 3.6M18.5 14a7.2 7.2 0 0 1-13.7.5M4.4 10.3l.3-1.1"/>
      <path className="orbit-icon__accent orbit-icon__motion orbit-icon__planet-ring" d="M4.7 11.7c-1.8 1-2.7 2-2.5 2.7.4 1.4 5.3 1.3 10.7-.2 5.5-1.5 9.6-3.8 9.2-5.1-.2-.7-1.4-.9-3.5-.8"/>
      <path className="orbit-icon__trail" d="M8 9.2a5.2 5.2 0 0 1 5.2-.7M11.2 17.1a5.1 5.1 0 0 0 4-1.7"/>
      <circle className="orbit-icon__accent orbit-icon__solid" cx="5.3" cy="6.1" r="1.1"/>
    </>
  ),
  achievements: (
    <>
      <path d="m12 3.4 2.1 5.5 5.9 2.2-5.9 2.2L12 19l-2.1-5.7L4 11.1l5.9-2.2L12 3.4Z"/>
      <path className="orbit-icon__accent orbit-icon__motion orbit-icon__starlight" d="M5.8 5.3 4.5 4m14.1 1.7L20 4.4m-.7 12.1 1.4 1.4"/>
      <path className="orbit-icon__trail" d="M3.8 16.4c1.3 2.9 5 4.9 8.5 4.9 2.1 0 4-.6 5.5-1.7"/>
    </>
  ),
  profile: (
    <>
      <path d="M4.5 12a7.5 7.5 0 0 1 15 0v3.8a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V12Z"/>
      <path d="M6.9 18v2.1h10.2V18M4.5 11H3v3.5h1.5m15-3.5H21v3.5h-1.5"/>
      <path className="orbit-icon__accent" d="M7 10.3c0-1 1-1.8 2.2-1.8h5.6c1.2 0 2.2.8 2.2 1.8V13c0 1-1 1.8-2.2 1.8H9.2C8 14.8 7 14 7 13v-2.7Z"/>
      <path className="orbit-icon__accent orbit-icon__motion orbit-icon__visor-light" d="m9.5 11.6 2-1.3"/>
    </>
  ),
  settings: (
    <>
      <path d="M18.6 16.2a7.7 7.7 0 0 1-10.7 2.4M5.4 7.8a7.7 7.7 0 0 1 10.7-2.4M4.4 10.4a7.7 7.7 0 0 0 0 3.1m15.2-3a7.7 7.7 0 0 1 0 3.1"/>
      <circle cx="12" cy="12" r="3.3"/>
      <circle className="orbit-icon__accent orbit-icon__motion orbit-icon__control-upper" cx="18.3" cy="7.1" r="1.5"/>
      <circle className="orbit-icon__accent orbit-icon__motion orbit-icon__control-lower" cx="5.7" cy="16.9" r="1.5"/>
      <path className="orbit-icon__trail" d="M12 10.4V12l1.3.8"/>
    </>
  ),
};

export function OrbitNavIcon({ name }: { name: keyof typeof shapes }) {
  return (
    <svg className="orbit-icon" viewBox="0 0 24 24" aria-hidden="true">
      {shapes[name]}
    </svg>
  );
}
