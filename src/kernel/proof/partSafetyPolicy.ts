// Existing T1/T3 reader contract: distinguish radial tangency from penetration,
// and report only depths beyond the retained physical ruler. Publication's
// additional allowance check uses this same contract, not a stricter new bar.
export const PART_CONTACT_RADIAL_SLACK_MM = 0.02;
export const PART_SAFETY_DEPTH_MM = 0.05;
