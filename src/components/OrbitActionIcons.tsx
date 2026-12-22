import type { SVGProps } from "react";
import "./OrbitActionIcons.css";

type IconProps = SVGProps<SVGSVGElement> & {
  size?: number | string;
  weight?: "regular" | "bold" | "fill" | "duotone";
};

function defineIcon(outline: string, detail?: string, fillable = false) {
  return function OrbitActionIcon({
    size = "1em",
    weight = "regular",
    className,
    ...props
  }: IconProps) {
    const label = props["aria-label"] ?? props["aria-labelledby"];
    return (
      <svg
        viewBox="0 0 24 24"
        width={size}
        height={size}
        className={className ? `orbit-action-icon ${className}` : "orbit-action-icon"}
        data-weight={weight}
        role={label ? "img" : undefined}
        aria-hidden={label ? undefined : true}
        {...props}
      >
        <path d={outline} className={fillable ? "orbit-action-icon__solid" : undefined} />
        {detail && <path d={detail} className="orbit-action-icon__detail" />}
      </svg>
    );
  };
}

export const MagnifyingGlass = defineIcon(
  "M16.8 15.2 21 19.4l-1.6 1.6-4.2-4.2M17.8 10.2a7.6 7.6 0 1 1-15.2 0 7.6 7.6 0 0 1 15.2 0Z",
  "M5.7 10.1a4.5 4.5 0 0 1 4.5-4.4m0 4.4 3.2-3.2m-3.2 3.2h.01",
);
export const ArrowRight = defineIcon(
  "M3 12h17l-6-6m6 6-6 6",
);
export const ArrowSquareOut = defineIcon(
  "M13 4h7v7m0-7-9 9m-2-8H4v15h15v-5",
);
export const Play = defineIcon(
  "M9.3 8.2c2.8-3.2 6.2-4.5 11.5-5-.4 5.3-1.8 8.7-5 11.5l-2.5 2.1-6.1-6.1Z",
  "M6.7 13.5 4 14l.6-4 3.9-1.5m2 8.8-.5 2.6 4-.6 1.5-3.9M6.9 17.1l-3.6 3.6m8.8-10.3a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0Z",
);
export const DownloadSimple = defineIcon(
  "M12 3v11m-3.4-3.3 3.4 3.4 3.4-3.4m-10.9 8c2.6-2 5.1-2.7 7.5-2.7s4.9.7 7.5 2.7",
  "M3 21h18m-4.4-6.6 2.6-2.6",
);
export const UploadSimple = defineIcon(
  "M12 15V4m-3.4 3.3L12 3.9l3.4 3.4M4.5 18.7C7.1 16.7 9.6 16 12 16s4.9.7 7.5 2.7",
  "M3 21h18m-14-8.5L4.5 10",
);
export const ArrowsClockwise = defineIcon(
  "M4.8 10a7.4 7.4 0 0 1 11.1-4.8m3.3 8.8a7.4 7.4 0 0 1-11.1 4.8M15.9 3.5l.3 3.1-3.1.3m-5 13.6-.3-3.1 3.1-.3",
  "M5.4 14.8c-1.8 1.4-2.9 2.7-2.6 3.3.5 1 5.2-.1 10.3-2.9s8.8-5.8 8.3-6.8c-.3-.5-1.6-.4-3.6.3M13.5 12a1.5 1.5 0 1 0-3 0 1.5 1.5 0 0 0 3 0Z",
);
export const Check = defineIcon(
  "m4.5 12.5 5 5L20 7",
);
export const CheckCircle = defineIcon(
  "M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Zm-12 0 2.2 2.4 4.7-5",
);
export const CaretDown = defineIcon(
  "m5 9 7 7 7-7",
);
export const DotsThree = defineIcon(
  "M7 15a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm6-3a1 1 0 1 1-2 0 1 1 0 0 1 2 0Zm6-3a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z",
  "M4 12.8c.8-1.8 3.2-3.8 6.3-5.3 3-1.4 5.9-1.9 7.4-1.3m2.3 5c-.8 1.8-3.2 3.8-6.3 5.3-3 1.4-5.9 1.9-7.4 1.3",
);
export const X = defineIcon(
  "m6 6 12 12M18 6 6 18",
);
export const Plus = defineIcon(
  "M12 4v16M4 12h16",
);
export const Eye = defineIcon(
  "M2.5 12s3.6-6 9.5-6 9.5 6 9.5 6-3.6 6-9.5 6-9.5-6-9.5-6Z",
  "M14.6 12a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0Z",
);
export const EyeSlash = defineIcon(
  "M3.5 4 21 20M9 6.4a10 10 0 0 1 3-.4c5.9 0 9.5 6 9.5 6a17 17 0 0 1-3 3.3M15.2 17.5a10 10 0 0 1-3.2.5c-5.9 0-9.5-6-9.5-6a17 17 0 0 1 3.2-3.5",
);
export const LockSimple = defineIcon(
  "M7.5 10V7a4.5 4.5 0 0 1 9 0v3M6 10h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z",
  "M12 14v2.5",
);
export const Key = defineIcon(
  "M14 13.4 7.5 20H4v-3.5l6.6-6.5a5 5 0 1 1 3.4 3.4Z",
  "M16 7.5h.1",
);
export const WarningCircle = defineIcon(
  "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v6m0 3h.01",
);
export const Info = defineIcon(
  "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-4h.01M12 11v5",
);
export const Trophy = defineIcon(
  "m12 3.5 1.8 4.2 4.5.5-3.5 3 1 4.3-3.8-2.4-3.8 2.4 1-4.3-3.5-3 4.5-.5Z",
  "M4 8a8.5 8.5 0 1 0 16 0m-12 11-2 2m10-2 2 2",
);
export const Star = defineIcon(
  "m12 3 2.6 5.7 6.4.6-4.7 4.4 1.3 6.3-5.6-3.2-5.6 3.2 1.3-6.3L3 9.3l6.4-.6Z",
  undefined,
  true,
);
export const CrownSimple = defineIcon(
  "m4 7 4.3 4L12 5l3.7 6L20 7l-2 12H6Z",
  "M8 15.5h8",
  true,
);
export const Clock = defineIcon(
  "M20.5 12a8.5 8.5 0 1 1-17 0 8.5 8.5 0 0 1 17 0Zm-8.5-5v5l3 2",
  "M12 3.5v1.6m0 13.8v1.6M3.5 12h1.6m13.8 0h1.6",
);
export const ClockCounterClockwise = defineIcon(
  "M3 5.5v4h4m-3.4 0a8.8 8.8 0 1 1 1.8 8.9m6.6-11.2V12l3.1 1.8",
  "M18.3 4.5 20 3m-.2 7.5h.1",
);
export const SortAscending = defineIcon(
  "M6 19V5L3 8m3-3 3 3m4 0h4m-4 4h6m-6 4h8",
);
export const SortDescending = defineIcon(
  "M6 5v14l-3-3m3 3 3-3m4-8h8m-8 4h6m-6 4h4",
);
export const SplitHorizontal = defineIcon(
  "M4 5h16v14H4z",
  "M4 12h16",
);
export const SquaresFour = defineIcon(
  "M4 4h6v6H4Zm10 0h6v6h-6ZM4 14h6v6H4Zm10 0h6v6h-6Z",
  undefined,
  true,
);
export const GridNine = defineIcon(
  "M5 5h.01M12 5h.01M19 5h.01M5 12h.01m6.99 0h.01m6.99 0h.01M5 19h.01m6.99 0h.01m6.99 0h.01",
);
export const Folder = defineIcon(
  "M3.5 6h6l2 2h9v11h-17Z",
  "M7 15h3",
);
export const FolderOpen = defineIcon(
  "M3.5 18.5V6h6l2 2H20v3m-16.5 7.5L6 11h15l-2.5 7.5Z",
  "M9 14.5h3",
);
export const FolderPlus = defineIcon(
  "M3.5 6h6l2 2h9v11h-17Z",
  "M12 10.5v6m-3-3h6",
);
export const Folders = defineIcon(
  "M3 8h6l2 2h7v9H3Zm3-3h6l2 2h7v9",
);
export const ImageSquare = defineIcon(
  "M4 4h16v16H4zM4 17.4l4.6-4 3.1 2.4 3.8-3 4.5 4.1",
  "M13.7 7.4a2.2 2.2 0 1 0 2.9 2.9 2.7 2.7 0 0 1-2.9-2.9Z",
);
export const FileCode = defineIcon(
  "M6 3.5h8l4 4V21H6Zm8 0v4h4",
  "m10 11-2 2 2 2m4-4 2 2-2 2",
);
export const Code = defineIcon(
  "m8 6-6 6 6 6m8-12 6 6-6 6",
  "m13.5 5-3 14",
);
export const PencilSimple = defineIcon(
  "m4 20 1.2-5L16 4.2a1.5 1.5 0 0 1 2.2 0l1.6 1.6a1.5 1.5 0 0 1 0 2.2L9 18.8Z",
  "m13.7 6.5 3.8 3.8",
);
export const Trash = defineIcon(
  "M4.5 6.5h15m-11 0v-3h7v3M6 7l1 13h10l1-13",
  "M10 10v6m4-6v6",
);
export const GameController = defineIcon(
  "M7 7.1h10a4.1 4.1 0 0 1 3.9 3.2l.8 4a2.2 2.2 0 0 1-3.5 2.2l-2.5-1.8H8.3l-2.5 1.8a2.2 2.2 0 0 1-3.5-2.2l.8-4A4.1 4.1 0 0 1 7 7.1Z",
  "M8 9.3v3.8m-1.9-1.9h3.8m4.1.7 1.4-1.8 1.7 1.1 1.1-1.5m-6-2.6V4.5",
);
export const Joystick = defineIcon(
  "M4 16.5h16v3.4H4ZM7 16.5l2.3-3h5.4l2.3 3m-5-3V9.4",
  "M14.7 6.7a2.7 2.7 0 1 1-5.4 0 2.7 2.7 0 0 1 5.4 0Zm3.4-1.6 1-1m-.5 4.4 1.6.3",
);
export const Bell = defineIcon(
  "M12 6a2.3 2.3 0 0 1 2.3 2.3v5H9.7v-5A2.3 2.3 0 0 1 12 6Zm0 7.3v2.9m-3.6 2h7.2m-5.5-2h3.8",
  "M6.9 11.5a5.3 5.3 0 0 1 1.7-5.2m8.5 5.2a5.3 5.3 0 0 0-1.7-5.2M4.4 12.3a7.7 7.7 0 0 1 2.1-7.8m13.1 7.8a7.7 7.7 0 0 0-2.1-7.8",
);
export const Palette = defineIcon(
  "M19 10.4A7.2 7.2 0 0 0 6 7.8m-1 5.8a7.2 7.2 0 0 0 13 2.6",
  "M5.2 11C3 12.6 1.8 14 2.3 14.8c.7 1.2 5.7.5 11.1-1.7 5.5-2.2 9.3-5 8.6-6.1-.3-.6-1.6-.7-3.5-.4m-6.5 2h.01m2.8 6.3h.01",
);
export const PlugsConnected = defineIcon(
  "m5 8 5 5m4-2-5-5m-5 4 2-2m4-4-2 2m5 6 5 5m-7-3 5 5m5-4-2 2m-4 4 2-2",
  "M13.5 5a5.5 5.5 0 0 1 5.5 5.5m-8.5 8.5A5.5 5.5 0 0 1 5 13.5",
);
export const Cloud = defineIcon(
  "M5.4 17.6h12.8a3.6 3.6 0 1 0-.2-7.2 5.7 5.7 0 0 0-10.9-.3 3.8 3.8 0 0 0-1.7 7.5Z",
  "M4 7V3.3M2.2 5.2h3.6m13-2.2h.01m-9.9 11.6c2 1 4.5.1 6.3-1.2",
);
export const EnvelopeSimple = defineIcon(
  "M3.5 6h17v12h-17Z",
  "m4 6.5 8 6.2 8-6.2",
);
export const SignOut = defineIcon(
  "M11 4.5H4v15h7",
  "M9 12h12m-4-4 4 4-4 4",
);
export const User = defineIcon(
  "M4.5 12a7.5 7.5 0 0 1 15 0v3.8a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2V12Zm2.4 6v2h10.2v-2",
  "M7.2 10h9.6v4.4H7.2Zm2.2 2.2 1.6-1",
);
export const UsersThree = defineIcon(
  "M13.9 11.6a1.9 1.9 0 0 1-3.8 0 1.9 1.9 0 0 1 3.8 0ZM8.8 17.2a3.2 3.2 0 0 1 6.4 0M5 8.4h.01m14 7.2h.01",
  "M4.4 14.4a8.4 8.4 0 0 1 11.8-9.9m3.4 5.1a8.4 8.4 0 0 1-11.8 9.9",
);
export const Cpu = defineIcon(
  "M6 6h12v12H6Zm3-3v3m6-3v3m-6 12v3m6-3v3M3 9h3m-3 6h3m12-6h3m-3 6h3",
  "M9.5 9.5h5v5h-5Z",
);
export const DesktopTower = defineIcon(
  "M6.5 3h11v18h-11Z",
  "M9.8 7h4.4m-4.4 3h4.4M12 17h.01",
);
export const GraphicsCard = defineIcon(
  "M3 6h18v11H3Zm0-2v15m14-2v3h-6",
  "M15 11.5a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 0 1 6.6 0ZM18 9h.01m0 5h.01",
);
export const HardDrives = defineIcon(
  "M3.5 5h17v6h-17Zm0 8h17v6h-17Z",
  "M7 8h.01m3 0h.01M7 16h.01m3 0h.01m4-8h3m-3 8h3",
);
export const Memory = defineIcon(
  "M3 7h18v9H3Zm4 9v2m3-2v2m4-2v2m3-2v2",
  "M7 10v3m3.3-3v3m3.4-3v3m3.3-3v3",
);
export const Monitor = defineIcon(
  "M3 4.5h18v12H3Zm9 12V20m-4 0h8",
  "M9.5 13.5h5",
);
export const Keyboard = defineIcon(
  "M3 6h18v12H3Z",
  "M6 10h.01m3 0h.01m3 0h.01m3 0h.01m3 0h.01M6 14h1m3 0h7",
);
export const Mouse = defineIcon(
  "M18 10v5a6 6 0 0 1-12 0v-5a6 6 0 0 1 12 0Z",
  "M12 7.2V10",
);
export const Headphones = defineIcon(
  "M4 14v-2a8 8 0 0 1 16 0v2",
  "M4 13h3v6H6a2 2 0 0 1-2-2Zm16 0h-3v6h1a2 2 0 0 0 2-2Z",
);

export const Lock = LockSimple;
export const FolderSimple = Folder;
