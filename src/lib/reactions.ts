export const REACTIONS = [
  { value: "like", emoji: "👍", label: "Like" },
  { value: "love", emoji: "❤️", label: "Love" },
  { value: "laugh", emoji: "😂", label: "Laugh" },
  { value: "wow", emoji: "😮", label: "Wow" },
  { value: "sad", emoji: "😢", label: "Sad" },
  { value: "cheer", emoji: "🙌", label: "Cheer" },
  { value: "angry", emoji: "😡", label: "Angry" },
  { value: "skull", emoji: "💀", label: "Skull" },
] as const;

export type Reaction = (typeof REACTIONS)[number]["value"];
export type ReactionCounts = Partial<Record<Reaction, number>>;

export function isReaction(value: unknown): value is Reaction {
  return REACTIONS.some((option) => option.value === value);
}
