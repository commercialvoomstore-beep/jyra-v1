import createDOMPurify from 'dompurify';

// Email HTML is untrusted. No styles, links, images or active/remote content are
// allowed: text and table structure only. Plain text remains the fallback.
export function sanitizeEmailHtml(html, browserWindow = globalThis.window) {
  if (typeof html !== 'string' || !html || !browserWindow?.document) return '';
  const purifier = createDOMPurify(browserWindow);
  return purifier.sanitize(html, {
    ALLOWED_TAGS: ['p','br','div','span','table','thead','tbody','tfoot','tr','td','th','ul','ol','li','strong','em','b','i','u','s','blockquote','pre','code','h1','h2','h3','h4','h5','h6','hr','a'],
    ALLOWED_ATTR: ['colspan','rowspan'],
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    FORBID_TAGS: ['style','script','iframe','object','embed','form','input','button','img','svg','math','video','audio','link','meta','base'],
  });
}
