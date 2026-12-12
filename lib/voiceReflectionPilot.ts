const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function voiceReflectionEnabledFor(userId: string) {
  return process.env.VOICE_REFLECTION_PILOT === "1"
    && (process.env.VOICE_REFLECTION_PILOT_USERS ?? "").split(",")
      .some(entry => UUID.test(entry.trim()) && entry.trim().toLowerCase() === userId.toLowerCase());
}
