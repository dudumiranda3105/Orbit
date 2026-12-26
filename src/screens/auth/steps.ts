export type Mode = "login" | "signup";
export type StepId = "name" | "email" | "password" | "photo" | "steam" | "games";

/** `marks` são os ângulos de cada passo no anel; um passo novo pega o ângulo seguinte. */
export const FLOWS: Record<Mode, { steps: StepId[]; marks: number[] }> = {
  login: { steps: ["email", "password"], marks: [152, 40] },
  signup: { steps: ["name", "email", "password", "photo", "steam", "games"], marks: [180, 128, 78, 30, -26, -152] },
};

export const QUESTIONS: Record<StepId, { title: string; hint: string; star: string }> = {
  name: { title: "Como você quer aparecer?", hint: "É o nome que fica no seu perfil.", star: "Mudar nome" },
  email: { title: "Qual é o seu e-mail?", hint: "Você entra com ele em qualquer PC.", star: "Mudar e-mail" },
  password: { title: "Escolha uma senha", hint: "Com 6 caracteres ou mais.", star: "Mudar senha" },
  photo: { title: "Qual é a sua foto?", hint: "Clique para escolher. JPG, PNG ou WEBP.", star: "Mudar foto" },
  steam: { title: "Qual é a sua Steam?", hint: "Ela traz seus jogos, horas e conquistas.", star: "Mudar Steam" },
  games: {
    title: "Tem jogos fora das lojas?",
    hint: "Coloque a pasta do jogo em OrbitGames e ele aparece na Biblioteca.",
    star: "Mudar pasta",
  },
};

/** Ao entrar, as perguntas são outras e não têm explicação. */
export function question(mode: Mode, step: StepId) {
  if (mode === "signup") return QUESTIONS[step];
  return { ...QUESTIONS[step], title: step === "email" ? "Qual é o seu e-mail?" : "E a sua senha?", hint: "" };
}
