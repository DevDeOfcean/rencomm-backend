const allowedAmenityIconIds = new Set([
  "wifi",
  "pool",
  "fitness",
  "parking",
  "security",
  "elevator",
  "air_conditioning",
  "bolt",
  "cleaning",
  "laundry",
  "balcony",
  "bathroom",
  "television",
  "wardrobe",
  "refrigerator",
  "desk",
  "water",
  "waste",
  "chair",
  "pets",
]);

export const parseAmenityIcons = (value) => {
  if (value === undefined) return undefined;
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

  const entries = Object.entries(parsed);
  if (
    entries.some(
      ([name, iconId]) =>
        !name.trim() ||
        name.length > 100 ||
        typeof iconId !== "string" ||
        !allowedAmenityIconIds.has(iconId),
    )
  ) {
    return null;
  }
  return Object.fromEntries(entries);
};
