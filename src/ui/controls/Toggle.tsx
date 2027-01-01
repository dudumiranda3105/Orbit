import { OrbitSwitch } from "./OrbitSwitch";

export function Toggle(props: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  hideLabel?: boolean;
}) {
  return <OrbitSwitch {...props} />;
}
