import { describe, expect, it } from 'vitest';
import { isSafeBundlePath, safeFileName, safePath, uniquePaths, utf8Length } from './entries.ts';

// A bundle is unpacked by tools that trust its paths: no name may leave the target folder or trip a file system.
describe('safeFileName', () => {
  it.each(['../../etc/passwd', '..\\x', 'a/b', '/abs/path', '....', '\u0000..\u0001/', '', ' .env', 'C:\\Windows\\system32'])(
    'leaves %j as one segment with no traversal',
    (name) => {
      const safe = safeFileName(name);
      expect(safe).not.toMatch(/[/\\:]/);
      expect(safe).not.toContain('..');
      expect(safe).not.toMatch(/^[\s.]|[\s.]$/);
      expect(safe.length).toBeGreaterThan(0);
    },
  );

  it('falls back to file when nothing is left', () => {
    expect(safeFileName('...')).toBe('file');
    expect(safeFileName('')).toBe('file');
  });

  it('keeps the extension when it cuts a long name, by characters and by bytes', () => {
    const ascii = safeFileName(`${'a'.repeat(300)}.png`);
    expect(Array.from(ascii)).toHaveLength(120);
    expect(ascii.endsWith('.png')).toBe(true);

    const wide = safeFileName(`${'漢'.repeat(300)}.png`);
    expect(utf8Length(wide)).toBeLessThanOrEqual(240);
    expect(wide.endsWith('.png')).toBe(true);
  });

  it('normalizes to NFC', () => {
    expect(safeFileName('e\u0301.txt')).toBe('é.txt');
  });

  it('drops the bidi controls that disguise an extension', () => {
    expect(safeFileName('invoice\u202egnp.exe')).toBe('invoicegnp.exe');
  });

  it.each(['CON', 'con.txt', 'Aux.md', 'LPT1', 'com9.json'])('renames the Windows device name %s', (name) => {
    expect(safeFileName(name)).toBe(`_${name}`);
  });
});

describe('safePath', () => {
  it.each([
    ['../../etc/passwd', 'etc/passwd'],
    ['/abs/path.md', 'abs/path.md'],
    ['a\\..\\..\\b.md', 'a/b.md'],
    ['\\\\server\\share\\x', 'server/share/x'],
    ['C:\\Users\\me.txt', 'C_/Users/me.txt'],
    ['task/./ok.md', 'task/ok.md'],
    ['task/ .. /x', 'task/x'],
    ['', 'file'],
  ])('%j stays below the root as %j', (path, safe) => {
    expect(safePath(path)).toBe(safe);
  });

  // A writer refuses a path `safePath` would change: one it made itself must pass
  it.each([
    `files/${'é'.repeat(200)} name..pdf`,
    'e\u0000́.md',
    'e‮́.md',
    'x .́',
    'a\u0000.\u0000.b',
    `${'a'.repeat(119)}\u0000́`,
    'C\u0000ON',
    'C‮ON.txt',
    'CO\tN',
    `con${' '.repeat(200)}x`,
    `${'a'.repeat(115)}.${'b'.repeat(20)}`,
    'files/$${file.url}/$\u0000{assembly.id}.pdf',
  ])('changes nothing in a path it made from %j', (path) => {
    const once = safePath(path);
    expect(safePath(once)).toBe(once);
    expect(isSafeBundlePath(once)).toBe(true);
  });

  // biome-ignore lint/suspicious/noTemplateCurlyInString: a Transloadit variable in a path is one of the refusals
  it.each(['../a.md', '/a.md', 'a//b.md', 'a\\b.md', 'CON.md', 'a.md.', '', 'files/${file.url}.pdf', '${assembly.id}/a.md'])(
    'refuses %j as a bundle path',
    (path) => {
      expect(isSafeBundlePath(path)).toBe(false);
    },
  );

  // The packer evaluates template variables in a file's path and the zip's name: one would name another file or the job.
  it('leaves no template variable in a path or a name it made', () => {
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Transloadit variables are the input under test
    expect(safePath('files/${file.url}/$${assembly.id}.pdf')).toBe('files/_{file.url}/$_{assembly.id}.pdf');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Transloadit variables are the input under test
    expect(safeFileName('Export ${assembly.id}-1')).toBe('Export _{assembly.id}-1');
    expect(safeFileName('$5 and $ {x}')).toBe('$5 and $ {x}');
  });
});

describe('uniquePaths', () => {
  it('numbers a repeat before its extension, in any letter case, past a name already taken', () => {
    expect(uniquePaths(['files/a.png', 'files/A.png', 'files/a (2).png', 'files/a.png', 'notes'])).toEqual([
      'files/a.png',
      'files/A (2).png',
      'files/a (2) (2).png',
      'files/a (3).png',
      'notes',
    ]);
  });

  it('keeps a numbered name within the segment caps', () => {
    const long = safeFileName(`${'a'.repeat(300)}.png`);
    const [, second] = uniquePaths([long, long]);
    expect(Array.from(second)).toHaveLength(120);
    expect(second.endsWith(' (2).png')).toBe(true);
  });
});
