/** Client-safe: no Node imports, so the Today page can use it. */
/**
 * Whether a briefing reply may be shown now. A reply is dropped when the founder has since opened another project
 * (a slow reply for the old project must not replace the new one), and when it was written for a different project.
 */
export function acceptBriefingReply(openProjectId: string | null | undefined, requestedProjectId: string, reply: { projectId?: string | null } | null | undefined): boolean {
  return Boolean(openProjectId) && openProjectId === requestedProjectId && reply?.projectId === requestedProjectId;
}
