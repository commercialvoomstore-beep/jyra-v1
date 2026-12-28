import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {sanitizeEmailHtml} from '../src/sanitize-email.mjs';

const window = new JSDOM('').window;
test('préserve le texte et la structure du tableau sans ressources ni code actifs',()=>{
 const input=`<p>Bonjour <b>client</b></p><table style="background:url(https://tracker.test/a)"><tr><th>Désignation</th><th>Quantité</th></tr><tr><td colspan="2">Filtre</td></tr></table><img src="https://tracker.test/a" onerror="alert(1)"><script>alert(1)</script><iframe src="https://tracker.test/b"></iframe><a href="javascript:alert(1)" onclick="alert(1)">Lien</a>`;
 const output=sanitizeEmailHtml(input,window);
 assert.match(output,/<table>/);assert.match(output,/Désignation/);assert.match(output,/colspan="2"/);
 assert.doesNotMatch(output,/<(?:script|img|iframe)|(?:src|href|style|onerror|onclick)=|tracker\.test|alert\(1\)/i);
 assert.match(output,/>Lien<\/a>/);
});
test('supprime SVG, formulaires, styles et liens distants',()=>{
 const output=sanitizeEmailHtml('<style>body{display:none}</style><svg onload="alert(1)"><a href="https://example.test">X</a></svg><form action="https://example.test"><input name="secret"><button>Envoyer</button></form><a href="https://example.test">Afficher</a>',window);
 assert.doesNotMatch(output,/<(?:style|svg|form|input|button)|href=|https:\/\//i);assert.match(output,/Afficher/);
 assert.equal(sanitizeEmailHtml(null,window),'');
});
