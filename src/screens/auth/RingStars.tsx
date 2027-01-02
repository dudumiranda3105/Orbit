import type { AvatarShape } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { ringPoint, skyPlace } from "./sky";
import { QUESTIONS, type StepId } from "./steps";

export type Star = { step: StepId; index: number; degrees: number; text: string; disabled: boolean };

/** Os passos respondidos, como estrelas clicáveis em cima do anel desenhado. */
export function RingStars({ stars, size, avatar, shape, onPick }: {
  stars: Star[];
  size: { width: number; height: number };
  avatar: string | null;
  shape: AvatarShape;
  onPick: (index: number) => void;
}) {
  const place = skyPlace(size.width, size.height);
  return (
    <>
      {stars.map(({ step, index, degrees, text, disabled }) => {
        const [x, y] = ringPoint(degrees);
        return (
          <button
            key={step}
            type="button"
            className={"auth-star" + (degrees >= 0 ? " below" : "")}
            style={{ left: place.x + x * place.k, top: place.y + y * place.k }}
            disabled={disabled}
            aria-label={QUESTIONS[step].star}
            title={disabled ? undefined : "Mudar"}
            onClick={() => onPick(index)}
          >
            {step === "photo" && avatar ? <img className={shape} src={media(avatar)} alt="" /> : <span>{text}</span>}
          </button>
        );
      })}
    </>
  );
}
