/**
 * A small, strict, dependency-free XML reader, written for MusicXML.
 *
 * `packages/core` has no DOM and React Native has no `DOMParser`, so the
 * MusicXML importer cannot lean on the platform. This reader turns XML text
 * into a plain tree of `XmlElement`s and does nothing else.
 *
 * ## What it reads
 *
 * Elements, attributes (single or double quoted), character data, CDATA
 * sections, the five predefined entities and numeric character references.
 * Comments, processing instructions (`<?xml ... ?>` included) and the
 * `<!DOCTYPE ...>` declaration (with or without an internal subset) are
 * skipped. A byte-order mark is skipped. Namespaces are ignored on purpose:
 * `ns:name` is read as `name` and `xmlns` attributes are dropped.
 *
 * ## What it refuses to do (safety)
 *
 * - **No DTD, no external entities, no network.** A `DOCTYPE` is skipped as
 *   text; nothing in it is interpreted, and nothing is ever fetched. Entities
 *   declared in a DTD are therefore *not* expanded (an unknown `&name;` stays
 *   as the literal text), which also makes "billion laughs" style expansion
 *   impossible: no reference ever turns into more than one character.
 * - **Size limit** (`MAX_XML_TEXT_LENGTH`), **nesting limit**
 *   (`MAX_XML_DEPTH`) and **element-count limit** (`MAX_XML_ELEMENTS`). The
 *   parser keeps an explicit stack instead of recursing, so a deeply nested
 *   file cannot overflow the call stack either way.
 * - **Never throws.** Malformed input (a mismatched or missing end tag, a
 *   duplicate attribute, text outside the root, an unterminated comment, more
 *   than one root, ...) returns `{ ok: false, error }` with a line and column.
 *
 * Whitespace-only character data is dropped (MusicXML is element-structured;
 * indentation carries no meaning). All other character data is kept exactly as
 * written (entities decoded) in `XmlElement.text`, which holds the text that
 * sits *directly* inside the element, concatenated, not that of its children.
 *
 * Pure TypeScript, zero platform imports.
 */

export interface XmlElement {
  /** The element's local name (any `prefix:` removed). */
  readonly name: string;
  /** Attributes by local name (any `prefix:` removed); `xmlns` declarations are not included. */
  readonly attributes: Readonly<Record<string, string>>;
  readonly children: readonly XmlElement[];
  /** Character data directly inside this element (entities decoded, CDATA included, whitespace-only runs dropped). */
  readonly text: string;
}

export type XmlReadResult =
  { readonly ok: true; readonly root: XmlElement } | { readonly ok: false; readonly error: string };

export interface XmlLimits {
  readonly maxLength: number;
  readonly maxDepth: number;
  readonly maxElements: number;
  readonly maxAttributes: number;
}

/** Longest XML text accepted, in characters. A violin part is a few hundred KB; a full orchestral score a few MB. */
export const MAX_XML_TEXT_LENGTH = 16_000_000;
/** Deepest element nesting accepted. MusicXML nests about a dozen levels. */
export const MAX_XML_DEPTH = 64;
/** Most elements accepted (each costs a small object). */
export const MAX_XML_ELEMENTS = 1_000_000;
/** Most attributes accepted on one element. */
export const MAX_XML_ATTRIBUTES = 256;

export const DEFAULT_XML_LIMITS: XmlLimits = {
  maxLength: MAX_XML_TEXT_LENGTH,
  maxDepth: MAX_XML_DEPTH,
  maxElements: MAX_XML_ELEMENTS,
  maxAttributes: MAX_XML_ATTRIBUTES,
};

class XmlSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
  }
}

const PREDEFINED_ENTITIES: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
};

const ENTITY_REFERENCE = /&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9._-]{0,31});/g;

/** True for a code point XML 1.0 allows in a document. */
function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd && code !== 0xfffe) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

/** Replaces `&amp;`-style references. Anything that is not a predefined entity or a valid character reference stays as written. */
function decodeEntities(raw: string): string {
  if (!raw.includes('&')) return raw;
  return raw.replace(ENTITY_REFERENCE, (whole, body: string) => {
    if (body.startsWith('#')) {
      const code =
        body[1] === 'x' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      return isXmlChar(code) ? String.fromCodePoint(code) : whole;
    }
    return PREDEFINED_ENTITIES[body] ?? whole;
  });
}

function isWhitespace(ch: string | undefined): boolean {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function localName(qualified: string): string {
  const colon = qualified.lastIndexOf(':');
  return colon === -1 ? qualified : qualified.slice(colon + 1);
}

/** Characters that end a name inside a tag. */
function isNameEnd(ch: string | undefined): boolean {
  return ch === undefined || isWhitespace(ch) || ch === '>' || ch === '/' || ch === '=';
}

interface OpenElement {
  readonly qualifiedName: string;
  readonly name: string;
  readonly attributes: Record<string, string>;
  readonly children: XmlElement[];
  text: string;
}

function describePosition(source: string, offset: number): string {
  let line = 1;
  let lastLineStart = 0;
  const end = Math.min(offset, source.length);
  for (let n = source.indexOf('\n'); n !== -1 && n < end; n = source.indexOf('\n', n + 1)) {
    line += 1;
    lastLineStart = n + 1;
  }
  return `line ${line}, column ${end - lastLineStart + 1}`;
}

/** Skips a `<!DOCTYPE ...>` declaration starting at `from` (`source` has `<!DOCTYPE` there). Returns the index after its closing `>`. Nothing in it is interpreted. */
function skipDoctype(source: string, from: number): number {
  let i = from + '<!DOCTYPE'.length;
  let subsetDepth = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"' || ch === "'") {
      const close = source.indexOf(ch, i + 1);
      if (close === -1) break;
      i = close + 1;
      continue;
    }
    if (subsetDepth > 0 && source.startsWith('<!--', i)) {
      const close = source.indexOf('-->', i + 4);
      if (close === -1) break;
      i = close + 3;
      continue;
    }
    if (ch === '[') subsetDepth += 1;
    else if (ch === ']') subsetDepth = Math.max(0, subsetDepth - 1);
    else if (ch === '>' && subsetDepth === 0) return i + 1;
    i += 1;
  }
  throw new XmlSyntaxError('The DOCTYPE declaration is never closed.', from);
}

/**
 * Reads XML text into an element tree. Never throws: a malformed or
 * over-limit document gives `{ ok: false, error }`.
 */
export function readXml(text: string, limits: Partial<XmlLimits> = {}): XmlReadResult {
  const { maxLength, maxDepth, maxElements, maxAttributes } = { ...DEFAULT_XML_LIMITS, ...limits };
  if (text.length > maxLength) {
    return {
      ok: false,
      error: `This XML text is too large (over ${maxLength.toLocaleString('en-US')} characters).`,
    };
  }
  try {
    return { ok: true, root: readDocument(text, maxDepth, maxElements, maxAttributes) };
  } catch (error) {
    if (error instanceof XmlSyntaxError) {
      return {
        ok: false,
        error: `Malformed XML at ${describePosition(text, error.offset)}: ${error.message}`,
      };
    }
    return { ok: false, error: 'This text could not be read as XML.' };
  }
}

function readDocument(
  input: string,
  maxDepth: number,
  maxElements: number,
  maxAttributes: number,
): XmlElement {
  const source = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const length = source.length;
  const stack: OpenElement[] = [];
  let root: XmlElement | undefined;
  let elementCount = 0;
  let i = 0;

  const closeTop = (): void => {
    const open = stack.pop()!;
    const element: XmlElement = {
      name: open.name,
      attributes: open.attributes,
      children: open.children,
      text: open.text,
    };
    const parent = stack[stack.length - 1];
    if (parent) parent.children.push(element);
    else root = element;
  };

  /** Reads the attributes of a start tag from `i` (just after the tag name) up to its `>` or `/>`. */
  const readStartTag = (qualifiedName: string, tagStart: number): void => {
    const attributes: Record<string, string> = Object.create(null) as Record<string, string>;
    let attributeCount = 0;
    for (;;) {
      while (isWhitespace(source[i])) i += 1;
      const ch = source[i];
      if (ch === undefined)
        throw new XmlSyntaxError(`The tag <${qualifiedName}> is never closed.`, tagStart);
      if (ch === '>' || ch === '/') break;
      const nameStart = i;
      while (!isNameEnd(source[i])) i += 1;
      const attributeName = source.slice(nameStart, i);
      if (attributeName === '') throw new XmlSyntaxError('Unexpected character in a tag.', i);
      while (isWhitespace(source[i])) i += 1;
      if (source[i] !== '=') {
        throw new XmlSyntaxError(`The attribute "${attributeName}" has no value.`, nameStart);
      }
      i += 1;
      while (isWhitespace(source[i])) i += 1;
      const quote = source[i];
      if (quote !== '"' && quote !== "'") {
        throw new XmlSyntaxError(`The value of attribute "${attributeName}" is not quoted.`, i);
      }
      const close = source.indexOf(quote, i + 1);
      if (close === -1) {
        throw new XmlSyntaxError(`The value of attribute "${attributeName}" is never closed.`, i);
      }
      const value = decodeEntities(source.slice(i + 1, close));
      i = close + 1;
      if (attributeName === 'xmlns' || attributeName.startsWith('xmlns:')) continue;
      const key = localName(attributeName);
      if (key in attributes) {
        throw new XmlSyntaxError(`The attribute "${attributeName}" appears twice.`, nameStart);
      }
      attributeCount += 1;
      if (attributeCount > maxAttributes) {
        throw new XmlSyntaxError(`<${qualifiedName}> has too many attributes.`, tagStart);
      }
      attributes[key] = value;
    }

    elementCount += 1;
    if (elementCount > maxElements) {
      throw new XmlSyntaxError('The document has too many elements.', tagStart);
    }
    if (stack.length >= maxDepth) {
      throw new XmlSyntaxError(`Elements are nested more than ${maxDepth} levels deep.`, tagStart);
    }
    stack.push({
      qualifiedName,
      name: localName(qualifiedName),
      attributes,
      children: [],
      text: '',
    });
    if (source[i] === '/') {
      if (source[i + 1] !== '>') throw new XmlSyntaxError('Expected ">" after "/".', i);
      i += 2;
      closeTop();
    } else {
      i += 1; // '>'
    }
  };

  while (i < length) {
    const lt = source.indexOf('<', i);
    const textEnd = lt === -1 ? length : lt;
    if (textEnd > i) {
      const raw = source.slice(i, textEnd);
      const isBlank = raw.trim() === '';
      if (stack.length === 0) {
        if (!isBlank) {
          throw new XmlSyntaxError(
            root === undefined
              ? 'Text found before the root element.'
              : 'Text found after the root element.',
            i,
          );
        }
      } else if (!isBlank) {
        stack[stack.length - 1]!.text += decodeEntities(raw);
      }
      i = textEnd;
    }
    if (lt === -1) break;

    // source[i] === '<'
    if (source.startsWith('<!--', i)) {
      const close = source.indexOf('-->', i + 4);
      if (close === -1) throw new XmlSyntaxError('A comment is never closed.', i);
      i = close + 3;
    } else if (source.startsWith('<![CDATA[', i)) {
      if (stack.length === 0)
        throw new XmlSyntaxError('A CDATA section outside the root element.', i);
      const close = source.indexOf(']]>', i + 9);
      if (close === -1) throw new XmlSyntaxError('A CDATA section is never closed.', i);
      const raw = source.slice(i + 9, close);
      if (raw.trim() !== '') stack[stack.length - 1]!.text += raw;
      i = close + 3;
    } else if (source.startsWith('<?', i)) {
      const close = source.indexOf('?>', i + 2);
      if (close === -1) throw new XmlSyntaxError('A processing instruction is never closed.', i);
      i = close + 2;
    } else if (source.startsWith('<!DOCTYPE', i)) {
      if (stack.length > 0 || root !== undefined) {
        throw new XmlSyntaxError(
          'A DOCTYPE declaration is only allowed before the root element.',
          i,
        );
      }
      i = skipDoctype(source, i);
    } else if (source.startsWith('<!', i)) {
      throw new XmlSyntaxError('Unsupported "<!" declaration.', i);
    } else if (source[i + 1] === '/') {
      const tagStart = i;
      i += 2;
      const nameStart = i;
      while (!isNameEnd(source[i])) i += 1;
      const qualifiedName = source.slice(nameStart, i);
      while (isWhitespace(source[i])) i += 1;
      if (source[i] !== '>') throw new XmlSyntaxError('Malformed end tag.', tagStart);
      i += 1;
      const open = stack[stack.length - 1];
      if (open === undefined) {
        throw new XmlSyntaxError(`Unexpected end tag </${qualifiedName}>.`, tagStart);
      }
      if (open.qualifiedName !== qualifiedName) {
        throw new XmlSyntaxError(
          `Expected </${open.qualifiedName}> but found </${qualifiedName}>.`,
          tagStart,
        );
      }
      closeTop();
    } else {
      const tagStart = i;
      i += 1;
      const nameStart = i;
      while (!isNameEnd(source[i])) i += 1;
      const qualifiedName = source.slice(nameStart, i);
      if (qualifiedName === '') throw new XmlSyntaxError('A "<" with no element name.', tagStart);
      if (stack.length === 0 && root !== undefined) {
        throw new XmlSyntaxError('More than one root element.', tagStart);
      }
      readStartTag(qualifiedName, tagStart);
    }
  }

  if (stack.length > 0) {
    throw new XmlSyntaxError(
      `The element <${stack[stack.length - 1]!.qualifiedName}> is never closed.`,
      length,
    );
  }
  if (root === undefined) throw new XmlSyntaxError('There is no root element.', 0);
  return root;
}

// --- Tree helpers ------------------------------------------------------------------

/** The first child element called `name`. */
export function firstChild(element: XmlElement, name: string): XmlElement | undefined {
  for (const child of element.children) if (child.name === name) return child;
  return undefined;
}

/** Every child element called `name`, in order. */
export function childrenNamed(element: XmlElement, name: string): XmlElement[] {
  return element.children.filter((child) => child.name === name);
}

/** The trimmed text of the first child element called `name`, or `undefined` if there is none or it is empty. */
export function childText(element: XmlElement, name: string): string | undefined {
  const text = firstChild(element, name)?.text.trim();
  return text === undefined || text === '' ? undefined : text;
}
