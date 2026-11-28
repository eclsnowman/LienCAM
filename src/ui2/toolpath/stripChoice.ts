// M3 B7: which bottom strip Toolpath shows. the operator is choosing on a card between option A, the job
// timeline (OpStrip), and option B, no strip in Toolpath (the strip appears only while playing).
// Switching is this one value.
type ToolpathStripChoice = 'timeline' | 'none'
export const TOOLPATH_STRIP: ToolpathStripChoice = 'timeline'
