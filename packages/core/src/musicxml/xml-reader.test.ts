import { describe, expect, it } from 'vitest';
import {
  MAX_XML_DEPTH,
  childText,
  childrenNamed,
  firstChild,
  readXml,
  type XmlElement,
} from './xml-reader.js';

function root(text: string, limits?: Parameters<typeof readXml>[1]): XmlElement {
  const result = readXml(text, limits);
  if (!result.ok) throw new Error(result.error);
  return result.root;
}

function error(text: string, limits?: Parameters<typeof readXml>[1]): string {
  const result = readXml(text, limits);
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

describe('readXml: structure', () => {
  it('reads elements, attributes and text', () => {
    const tree = root('<a x="1" y=\'two\'><b>hello</b><c/><b> world </b></a>');
    expect(tree.name).toBe('a');
    expect(tree.attributes).toEqual({ x: '1', y: 'two' });
    expect(tree.children.map((c) => c.name)).toEqual(['b', 'c', 'b']);
    expect(tree.children[0]!.text).toBe('hello');
    expect(tree.children[2]!.text).toBe(' world ');
    expect(childrenNamed(tree, 'b')).toHaveLength(2);
    expect(firstChild(tree, 'c')?.children).toEqual([]);
    expect(childText(tree, 'b')).toBe('hello');
    expect(childText(tree, 'c')).toBeUndefined();
    expect(childText(tree, 'zzz')).toBeUndefined();
  });

  it('drops whitespace-only text between elements but keeps other text exactly', () => {
    const tree = root('<a>\n  <b/>\n  text \n  <c/>\n</a>');
    expect(tree.text).toBe('\n  text \n  ');
    expect(root('<a>  \n </a>').text).toBe('');
  });

  it('skips the XML declaration, comments, processing instructions and a BOM', () => {
    const tree = root(
      '﻿<?xml version="1.0" encoding="UTF-8"?>\n<!-- a > comment -->\n<?pi data?>\n<a><!-- inner --><b/><?x y?></a>\n<!-- after -->\n',
    );
    expect(tree.name).toBe('a');
    expect(tree.children.map((c) => c.name)).toEqual(['b']);
  });

  it('ignores namespaces: prefixes are removed and xmlns attributes dropped', () => {
    const tree = root(
      '<ns:a xmlns:ns="urn:x" xmlns="urn:y" xlink:href="h" id="1"><ns:b ns:k="v"/></ns:a>',
    );
    expect(tree.name).toBe('a');
    expect(tree.attributes).toEqual({ href: 'h', id: '1' });
    expect(tree.children[0]!.name).toBe('b');
    expect(tree.children[0]!.attributes).toEqual({ k: 'v' });
  });

  it('allows > inside attribute values and < inside comments and CDATA', () => {
    const tree = root('<a t="x>y"><!-- <b> --><![CDATA[<not>&amp;]]></a>');
    expect(tree.attributes.t).toBe('x>y');
    expect(tree.children).toEqual([]);
    expect(tree.text).toBe('<not>&amp;');
  });

  it('joins text around a CDATA section', () => {
    expect(root('<a>one <![CDATA[two]]> three</a>').text).toBe('one two three');
  });
});

describe('readXml: entities', () => {
  it('decodes the five predefined entities and numeric character references', () => {
    const tree = root('<a q="&quot;&apos;">&lt;&amp;&gt; &#65;&#x1F3BB;&#x42;</a>');
    expect(tree.text).toBe('<&> A\u{1F3BB}B');
    expect(tree.attributes.q).toBe('"\'');
  });

  it('leaves unknown entities and invalid character references as written (never expands a DTD entity)', () => {
    const tree = root('<a>&nbsp; &foo; &#0; &#xD800; &#1114112; & alone &amp</a>');
    expect(tree.text).toBe('&nbsp; &foo; &#0; &#xD800; &#1114112; & alone &amp');
  });

  it('skips a DOCTYPE with an internal subset, quotes and comments in it, and does not use its entities', () => {
    const tree = root(
      '<!DOCTYPE a [\n <!ENTITY e "boom">\n <!ENTITY f SYSTEM "file:///etc/passwd">\n <!-- ] > -->\n <!ELEMENT a (#PCDATA)>\n]>\n<a>&e;&f;</a>',
    );
    expect(tree.text).toBe('&e;&f;');
  });

  it('skips a DOCTYPE with public and system identifiers without fetching anything', () => {
    const tree = root(
      '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd"><score-partwise/>',
    );
    expect(tree.name).toBe('score-partwise');
  });

  it('cannot be made to blow up with nested entities ("billion laughs")', () => {
    let doctype = '<!DOCTYPE a [<!ENTITY l0 "lol">';
    for (let n = 1; n < 12; n += 1) {
      doctype += `<!ENTITY l${n} "${`&l${n - 1};`.repeat(10)}">`;
    }
    doctype += ']>';
    const tree = root(`${doctype}<a>&l11;</a>`);
    expect(tree.text).toBe('&l11;');
  });
});

describe('readXml: malformed input gives an error with a position, never an exception', () => {
  it.each([
    ['', /no root element/],
    ['   \n ', /no root element/],
    ['plain text', /before the root/],
    ['<a>', /never closed/],
    ['<a><b></a>', /Expected <\/b> but found <\/a>/],
    ['<a></b>', /Expected <\/a> but found <\/b>/],
    ['</a>', /Unexpected end tag/],
    ['<a/><b/>', /More than one root/],
    ['<a/>text', /after the root/],
    ['<a x=1/>', /not quoted/],
    ['<a x="1/>', /never closed/],
    ['<a x/>', /no value/],
    ['<a x="1" x="2"/>', /appears twice/],
    ['<a><!-- never closed </a>', /comment is never closed/],
    ['<a><![CDATA[ never closed </a>', /CDATA section is never closed/],
    ['<a><? never closed </a>', /processing instruction is never closed/],
    ['<a><!ELEMENT x></a>', /Unsupported/],
    ['<!DOCTYPE a [ <a/>', /DOCTYPE/],
    ['<a/><!DOCTYPE a>', /More than one root|DOCTYPE/],
    ['< a/>', /no element name/],
    ['<a/ >', /Expected ">"/],
    ['<a></a b>', /Malformed end tag/],
  ])('rejects %j', (text, pattern) => {
    expect(error(text)).toMatch(pattern);
  });

  it('reports the line and column of the problem', () => {
    expect(error('<a>\n  <b>\n  </a>')).toMatch(/line 3, column 3/);
  });

  it('puts a DOCTYPE only before the root', () => {
    expect(error('<a><!DOCTYPE a></a>')).toMatch(/only allowed before the root/);
  });

  it('rejects a CDATA section outside the root element', () => {
    expect(error('<![CDATA[x]]><a/>')).toMatch(/outside the root/);
  });
});

describe('readXml: limits', () => {
  it('refuses text over the size limit', () => {
    expect(error('<a>xxxxxxxxxx</a>', { maxLength: 10 })).toMatch(/too large/);
    expect(root('<a>xx</a>', { maxLength: 10 }).text).toBe('xx');
  });

  it('refuses nesting over the depth limit, however deep, without recursing', () => {
    expect(error('<a>'.repeat(10) + '</a>'.repeat(10), { maxDepth: 5 })).toMatch(
      /nested more than 5/,
    );
    const deep = '<a>'.repeat(200_000) + '</a>'.repeat(200_000);
    expect(error(deep)).toMatch(new RegExp(`nested more than ${MAX_XML_DEPTH}`));
    const ok = '<a>'.repeat(MAX_XML_DEPTH) + '</a>'.repeat(MAX_XML_DEPTH);
    expect(readXml(ok).ok).toBe(true);
  });

  it('refuses a document with too many elements, and an element with too many attributes', () => {
    expect(error(`<a>${'<b/>'.repeat(20)}</a>`, { maxElements: 10 })).toMatch(/too many elements/);
    expect(error('<a x="1" y="2" z="3"/>', { maxAttributes: 2 })).toMatch(/too many attributes/);
  });

  it('is fast on a large, flat document', () => {
    const big = `<a>${'<n k="1">some text &amp; more</n>'.repeat(100_000)}</a>`;
    const started = Date.now();
    const tree = root(big);
    expect(tree.children).toHaveLength(100_000);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('keeps __proto__ and similar attribute names as plain data', () => {
    const tree = root('<a __proto__="x" constructor="y"/>');
    expect(tree.attributes.__proto__).toBe('x');
    expect(tree.attributes.constructor).toBe('y');
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});
