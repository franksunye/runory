/** Public record CRUD must not bypass provider ingestion or human review. */
export function voiceIntakeWriteRestriction(objectKey: string): string | null {
  if (objectKey === "voice_follow_up") {
    return "Voice follow-ups are managed through the call's Human follow-up actions.";
  }
  if (objectKey === "voice_call" || objectKey === "voice_intake_session") {
    return "Voice calls and intake sessions are provider evidence and cannot be changed through generic record APIs.";
  }
  return null;
}
