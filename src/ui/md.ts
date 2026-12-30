// A very small Markdown renderer for the historical notes and picture credits shown in Settings: headings,
// paragraphs, bullet lists, tables, bold, italics, code and nothing else.
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const inline = (s: string) => esc(s)
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
  .replace(/\*([^*]+)\*/g, '<i>$1</i>');

export function markdown(src: string): string {
  let html = '', list = false, table = false, para: string[] = [];
  const flush = () => { if (para.length) { html += `<p>${inline(para.join(' '))}</p>`; para = []; } };
  const close = () => { flush(); if (list) { html += '</ul>'; list = false; } if (table) { html += '</table></div>'; table = false; } };
  for (const line of src.split('\n')) {
    const h = line.match(/^(#{1,4})\s+(.*)/);
    if (h) { close(); const n = Math.min(4, h[1].length + 1); html += `<h${n}>${inline(h[2])}</h${n}>`; }
    else if (line.startsWith('|')) {
      const cells = line.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      if (cells.every(c => /^:?-+:?$/.test(c))) continue;
      const tag = table ? 'td' : 'th';
      if (!table) { close(); html += '<div class="scroll"><table>'; table = true; }
      html += `<tr>${cells.map(c => `<${tag}>${inline(c)}</${tag}>`).join('')}</tr>`;
    } else if (/^\s*[-*]\s+/.test(line)) {
      if (!list) { close(); html += '<ul>'; list = true; }
      html += `<li>${inline(line.replace(/^\s*[-*]\s+/, ''))}</li>`;
    } else if (!line.trim()) close();
    else { if (list || table) close(); para.push(line.trim()); }
  }
  close();
  return html;
}
