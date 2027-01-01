import { User } from "../../ui";
import type { AvatarShape } from "../../lib/services/api";
import { media } from "../../lib/utils/media";
import { arrowPick, Field } from "./fields";

const SHAPES: [AvatarShape, string][] = [["round", "Redonda"], ["square", "Quadrada"]];

export function PhotoStep({ avatar, shape, bio, onPick, onShape, onBio }: {
  avatar: string | null;
  shape: AvatarShape;
  bio: string;
  onPick: () => void;
  onShape: (shape: AvatarShape) => void;
  onBio: (bio: string) => void;
}) {
  return (
    <>
      <div className="auth-photo">
        <button type="button" autoFocus className={"auth-avatar " + shape} aria-label={avatar ? "Trocar foto" : "Escolher foto"} onClick={onPick}>
          {avatar ? <img src={media(avatar)} alt="" /> : <User size={48} />}
          <i>{avatar ? "Trocar" : "Escolher"}</i>
        </button>
        <div className="auth-shapes" role="radiogroup" aria-label="Formato da foto">
          {SHAPES.map(([value, label], i) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={shape === value}
              tabIndex={shape === value ? 0 : -1}
              onClick={() => onShape(value)}
              onKeyDown={(e) => arrowPick(e, SHAPES.length, i, (next) => onShape(SHAPES[next][0]))}
            >
              <i className={value} />
              {label}
            </button>
          ))}
        </div>
      </div>
      <Field label="Bio (opcional)" value={bio} onChange={(e) => onBio(e.target.value)} />
    </>
  );
}
