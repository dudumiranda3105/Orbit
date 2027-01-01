import { Fragment } from "react";

/** Deixa o caminho quebrar só depois de uma barra, entre uma pasta e outra. */
export function PathText({ path }: { path: string }) {
  return path.split(/(?<=[\\/])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}
